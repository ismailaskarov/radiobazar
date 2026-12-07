import express from 'express';
import http from 'http';
import fs from 'fs';
import crypto from 'crypto';
import { Server } from 'socket.io';
import { DatabaseSync } from 'node:sqlite';

const env = (k, d = '') => process.env[k] ?? d;
const PORT = +env('PORT', 3000), DEMO = env('DEMO_MODE', 'true') === 'true';
const TZ = env('TIMEZONE', 'Europe/Vilnius'), SALT = env('IP_SALT', 'change-me');
const ADMIN = env('ADMIN_TOKEN'), TRUST = env('TRUST_PROXY') === 'true';
const DIR = env('DATA_DIR', './data');
const CFG = { station: env('STATION_NAME', 'Radio Bazar'), streamUrl: env('STREAM_URL', '/stream'), demo: DEMO };

fs.mkdirSync(DIR, { recursive: true });
const db = new DatabaseSync(DIR + '/radio.db');
db.exec(`
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, ts INTEGER, name TEXT, text TEXT, ip TEXT);
CREATE TABLE IF NOT EXISTS blocks(ip TEXT PRIMARY KEY, kind TEXT, until INTEGER);
CREATE TABLE IF NOT EXISTS programme(id INTEGER PRIMARY KEY, day INTEGER, start TEXT, stop TEXT, title TEXT, host TEXT, lang TEXT);
CREATE TABLE IF NOT EXISTS archive(id INTEGER PRIMARY KEY, date TEXT, title TEXT, url TEXT);`);
if (!db.prepare('SELECT COUNT(*) c FROM programme').get().c) {
  const s = db.prepare('INSERT INTO programme(day,start,stop,title,host,lang) VALUES (?,?,?,?,?,?)');
  [[1, '18:00', '19:00', 'Kaunas Hour [placeholder]', 'TBA', 'LT'],
   [3, '20:00', '21:00', 'Community Show [placeholder]', 'TBA', 'EN'],
   [5, '21:00', '23:00', 'Night Selects [placeholder]', 'TBA', 'LT/EN']].forEach(r => s.run(...r));
  db.prepare('INSERT INTO archive(date,title,url) VALUES (?,?,?)').run('2026-01-01', 'Example recording [placeholder]', '#');
}

const app = express();
if (TRUST) app.set('trust proxy', true);
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 2e3 });

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const cleanName = s => clean(s, 24).replace(/[^\p{L}\p{N}_.\- ]/gu, '').trim();
const hash = ip => crypto.createHash('sha256').update(SALT + ip).digest('hex').slice(0, 16);
const ipOf = h => (TRUST && h.headers['x-forwarded-for'] ? h.headers['x-forwarded-for'].split(',')[0] : h.address).trim();
function blocked(h) {
  const b = db.prepare('SELECT kind, until FROM blocks WHERE ip=?').get(h);
  if (!b) return null;
  if (b.until && b.until < Date.now()) { db.prepare('DELETE FROM blocks WHERE ip=?').run(h); return null; }
  return b;
}

// ---- stream status (AzuraCast / Icecast / demo) ----
let status = { live: false, artist: '', title: '', show: '', listeners: 0, demo: DEMO };
function vilnius() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) + 1, time: `${p.hour}:${p.minute}` };
}
function scheduled() {
  const n = vilnius();
  return db.prepare('SELECT title FROM programme WHERE day=? AND start<=? AND stop>?').get(n.day, n.time, n.time)?.title || '';
}
async function poll() {
  const get = async u => (await fetch(u, { signal: AbortSignal.timeout(5000) })).json();
  try {
    if (DEMO) status = { demo: true, live: true, artist: 'Demo Artist', title: 'Demo Track', show: scheduled() || 'Demo Show', listeners: io.engine.clientsCount };
    else if (env('NOWPLAYING_URL')) { // AzuraCast: https://HOST/api/nowplaying/STATION
      const j = await get(env('NOWPLAYING_URL')), song = j.now_playing?.song || {};
      status = { demo: false, live: j.is_online !== false, artist: song.artist || '', title: song.title || '',
        show: (j.live?.is_live && j.live.streamer_name) || scheduled(), listeners: j.listeners?.current ?? 0 };
    } else if (env('ICECAST_STATUS_URL')) { // Icecast: http://HOST:8000/status-json.xsl
      let src = (await get(env('ICECAST_STATUS_URL'))).icestats?.source; if (Array.isArray(src)) src = src[0];
      const [a, ...t] = (src?.title || '').split(' - ');
      status = { demo: false, live: !!src, artist: t.length ? a : '', title: t.length ? t.join(' - ') : a || '', show: scheduled(), listeners: src?.listeners ?? 0 };
    } else status = { ...status, demo: false, live: false };
  } catch { status = { ...status, live: false }; }
}
poll(); setInterval(poll, 10000);

// ---- public API ----
app.use(express.json({ limit: '10kb' }));
app.use(express.static('public'));
app.get('/api/health', (_, res) => res.json({ ok: true, demo: DEMO, time: new Date().toISOString() }));
app.get('/api/config', (_, res) => res.json(CFG));
app.get('/api/status', (_, res) => res.json(status));
app.get('/api/messages', (_, res) => res.json(db.prepare('SELECT id, ts, name, text FROM messages ORDER BY id DESC LIMIT 50').all().reverse()));
app.get('/api/programme', (_, res) => res.json(db.prepare('SELECT * FROM programme ORDER BY day, start').all()));
app.get('/api/archive', (_, res) => res.json(db.prepare('SELECT * FROM archive ORDER BY date DESC').all()));

// ---- admin API (Authorization: Bearer ADMIN_TOKEN) ----
const adm = express.Router();
adm.use((req, res, next) => {
  const d = s => crypto.createHash('sha256').update(s).digest();
  if (!ADMIN || !crypto.timingSafeEqual(d(req.get('authorization') || ''), d('Bearer ' + ADMIN))) return res.status(401).json({ error: 'unauthorized' });
  next();
});
function block(id, kind, mins) {
  const ip = db.prepare('SELECT ip FROM messages WHERE id=?').get(id)?.ip;
  if (!ip) return false;
  db.prepare('INSERT OR REPLACE INTO blocks(ip,kind,until) VALUES (?,?,?)').run(ip, kind, kind === 'ban' ? 0 : Date.now() + mins * 60000);
  if (kind === 'ban') for (const s of io.sockets.sockets.values()) if (hash(ipOf(s.handshake)) === ip) s.disconnect(true);
  return true;
}
adm.get('/messages', (_, res) => res.json(db.prepare('SELECT id, ts, name, text, ip FROM messages ORDER BY id DESC LIMIT 100').all()));
adm.get('/blocks', (_, res) => res.json(db.prepare('SELECT * FROM blocks').all()));
adm.post('/mute', (q, r) => r.json({ ok: block(+q.body.id, 'mute', Math.min(+q.body.minutes || 10, 10080)) }));
adm.post('/ban', (q, r) => r.json({ ok: block(+q.body.id, 'ban') }));
adm.post('/unblock', (q, r) => { db.prepare('DELETE FROM blocks WHERE ip=?').run(String(q.body.ip)); r.json({ ok: true }); });
adm.delete('/messages/:id', (q, r) => { db.prepare('DELETE FROM messages WHERE id=?').run(+q.params.id); io.emit('deleted', +q.params.id); r.json({ ok: true }); });
adm.post('/programme', (q, r) => { const b = q.body;
  db.prepare('INSERT INTO programme(day,start,stop,title,host,lang) VALUES (?,?,?,?,?,?)').run(+b.day, clean(b.start, 5), clean(b.stop, 5), clean(b.title, 80), clean(b.host, 60), clean(b.lang, 10)); r.json({ ok: true }); });
adm.post('/archive', (q, r) => { const b = q.body;
  db.prepare('INSERT INTO archive(date,title,url) VALUES (?,?,?)').run(clean(b.date, 10), clean(b.title, 80), clean(b.url, 300)); r.json({ ok: true }); });
adm.delete('/programme/:id', (q, r) => { db.prepare('DELETE FROM programme WHERE id=?').run(+q.params.id); r.json({ ok: true }); });
adm.delete('/archive/:id', (q, r) => { db.prepare('DELETE FROM archive WHERE id=?').run(+q.params.id); r.json({ ok: true }); });
app.use('/api/admin', adm);

// ---- chat ----
io.on('connection', s => {
  const h = hash(ipOf(s.handshake));
  if (blocked(h)?.kind === 'ban') return s.disconnect(true);
  io.emit('online', io.engine.clientsCount);
  let times = [], last = '';
  s.on('msg', p => {
    const b = blocked(h);
    if (b) return s.emit('err', b.kind === 'ban' ? 'You are banned.' : 'You are muted.');
    const name = cleanName(p?.name), text = clean(p?.text, 300);
    if (name.length < 2 || !text) return s.emit('err', 'Username (2-24 chars) and message required.');
    const now = Date.now(); times = times.filter(t => now - t < 10000);
    if (times.length >= 5 || (times.length && now - times.at(-1) < 800)) return s.emit('err', 'Slow down.');
    if (text === last) return s.emit('err', 'Duplicate message.');
    if ((text.match(/https?:\/\/|www\./gi) || []).length > 1) return s.emit('err', 'Too many links.');
    if (/(.)\1{9,}/.test(text)) return s.emit('err', 'Spam detected.');
    times.push(now); last = text;
    const r = db.prepare('INSERT INTO messages(ts,name,text,ip) VALUES (?,?,?,?)').run(now, name, text, h);
    io.emit('msg', { id: Number(r.lastInsertRowid), ts: now, name, text });
  });
  s.on('disconnect', () => io.emit('online', io.engine.clientsCount));
});

server.listen(PORT, () => console.log(`${CFG.station} on :${PORT} (${DEMO ? 'DEMO' : 'LIVE'} mode)`));
