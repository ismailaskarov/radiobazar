(async () => {
  const $ = id => document.getElementById(id);
  const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
  const hm = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const D = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let cfg = null;
  try { const r = await fetch('/api/config'); if (r.ok) cfg = await r.json(); } catch {}
  const standalone = !cfg || typeof io === 'undefined';
  if (standalone) cfg = { streamUrl: '', demo: true };
  $('banner').hidden = !cfg.demo;
  $('banner').textContent = standalone ? '[ DEMO MODE: standalone preview, no server connected ]' : '[ DEMO MODE: no real stream connected yet ]';

  // ---- player ----
  const audio = new Audio(); let want = false, tries = 0, timer;
  const setStat = t => $('stat').textContent = t;
  const load = () => { audio.src = cfg.streamUrl + (cfg.streamUrl.includes('?') ? '&' : '?') + 't=' + Date.now(); audio.play().catch(() => {}); };
  function retry() {
    if (!want) return; clearTimeout(timer);
    const d = Math.min(30000, 1000 * 2 ** tries++); setStat(`reconnecting in ${Math.round(d / 1000)}s`); timer = setTimeout(load, d);
  }
  audio.addEventListener('playing', () => { tries = 0; setStat(''); });
  ['error', 'ended', 'stalled'].forEach(e => audio.addEventListener(e, retry));
  audio.volume = +$('vol').value;
  $('vol').oninput = e => audio.volume = +e.target.value;
  $('play').onclick = () => {
    if (want) { want = false; clearTimeout(timer); audio.pause(); audio.removeAttribute('src'); audio.load(); $('play').textContent = '[ play ]'; setStat(''); return; }
    if (cfg.demo || !cfg.streamUrl) return setStat('demo: no stream connected');
    want = true; $('play').textContent = '[ pause ]'; load();
  };
  function render(s) {
    $('live').textContent = s.live ? 'LIVE' : 'OFFLINE'; $('live').className = s.live ? 'on' : '';
    $('now').textContent = (s.live && [s.artist, s.title].filter(Boolean).join(' - ')) || '-';
    $('show').textContent = s.show || '-'; $('lis').textContent = s.listeners ?? 0;
  }
  const poll = async () => { try { render(await (await fetch('/api/status')).json()); } catch { render({ live: false }); } };
  if (standalone) render({ live: true, artist: 'Demo Artist', title: 'Demo Track', show: 'Demo Show', listeners: 1 }); else { poll(); setInterval(poll, 10000); }

  // ---- programme / archive ----
  const row = (...cells) => { const tr = document.createElement('tr'); cells.forEach(c => { const td = document.createElement('td'); c instanceof Node ? td.append(c) : td.textContent = c; tr.append(td); }); return tr; };
  const getJSON = async (u, fb) => { try { return await (await fetch(u)).json(); } catch { return fb; } };
  const prog = await getJSON('/api/programme', [{ day: 1, start: '18:00', stop: '19:00', title: 'Kaunas Hour [placeholder]', host: 'TBA', lang: 'LT' }]);
  $('ptable').replaceChildren(...prog.map(p => row(D[p.day], `${p.start}-${p.stop}`, p.title, p.host, p.lang)));
  const arch = await getJSON('/api/archive', [{ date: '2026-01-01', title: 'Example recording [placeholder]', url: '#' }]);
  $('atable').replaceChildren(...arch.map(a => { const l = document.createElement('a'); l.textContent = a.title; if (/^(https?:\/\/|\/|#)/.test(a.url)) l.href = a.url; return row(a.date, l); }));

  // ---- chat ----
  const log = $('log'); let send;
  const add = m => {
    const d = document.createElement('div'); d.dataset.id = m.id; d.textContent = `${hm(m.ts)} <${m.name}> ${m.text}`;
    log.append(d); while (log.children.length > 200) log.firstChild.remove(); log.scrollTop = log.scrollHeight;
  };
  if (standalone) { send = (n, t) => add({ id: Date.now(), ts: Date.now(), name: n, text: t }); $('chaterr').textContent = 'demo chat: messages stay in your browser only'; }
  else {
    const sock = io();
    sock.on('msg', add); sock.on('err', t => $('chaterr').textContent = t); sock.on('online', n => $('online').textContent = n);
    sock.on('deleted', id => log.querySelector(`[data-id="${id}"]`)?.remove());
    (await getJSON('/api/messages', [])).forEach(add);
    send = (name, text) => sock.emit('msg', { name, text });
  }
  $('name').value = store.get('rb_name') || '';
  $('form').onsubmit = e => {
    e.preventDefault(); const n = $('name').value.trim(), t = $('msg').value.trim();
    if (!/^[\p{L}\p{N}_.\- ]{2,24}$/u.test(n)) return $('chaterr').textContent = 'Choose a username (2-24 letters, numbers, _ . -)';
    if (!t) return; $('chaterr').textContent = ''; store.set('rb_name', n); send(n, t); $('msg').value = '';
  };
})();
