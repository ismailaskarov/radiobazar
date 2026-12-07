# Radio Bazar

Black and white, monospace, single-page internet radio. Node + Express + Socket.IO + SQLite (Node 22 built-in `node:sqlite`, no native build). Two runtime dependencies.

## 1. Run it now (demo mode, no stream needed)
    cp .env.example .env     # edit ADMIN_TOKEN, IP_SALT, passwords
    docker compose up -d --build
Open http://localhost. A banner says DEMO MODE until `DEMO_MODE=false`.
Without Docker: `npm install && DEMO_MODE=true node server.js` then http://localhost:3000.

## 2. Team preview with Streamlit
    pip install -r requirements.txt
    streamlit run streamlit_app.py
Tabs: Preview (standalone demo of the page), Team notes (shared ideas board), Backend (health check and live embed once deployed).
To put it online for free: push this folder to a GitHub repo, then deploy on share.streamlit.io with `streamlit_app.py` as the entry file. Set the app to private and invite teammates by email if you do not want it public.

## 3. Connect the real stream
**Icecast (bundled):** in your encoder (BUTT, Mixxx, Liquidsoap) use server = your host, port 8000, mount `/stream`, password = `ICECAST_SOURCE_PASSWORD`. Set `DEMO_MODE=false`.
**AzuraCast instead:** install it separately, delete the `icecast` service, set `NOWPLAYING_URL=https://YOUR-AZURACAST/api/nowplaying/STATION` and `STREAM_URL=` to its public stream URL (must be https).

## 4. Moderation
Open `/admin.html`, paste `ADMIN_TOKEN`. Mute 10 min, ban (by hashed IP), delete messages, unblock. Bans and mutes survive restarts.

## 5. Programme and archive (admin token via curl)
    curl -X POST $URL/api/admin/programme -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
      -d '{"day":2,"start":"19:00","stop":"20:00","title":"Student Show","host":"KTU","lang":"EN"}'
    curl -X POST $URL/api/admin/archive -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
      -d '{"date":"2027-01-10","title":"Episode 1","url":"https://..."}'
Delete with `DELETE /api/admin/programme/ID` (same for archive). Day 1 = Monday. Times use `TIMEZONE`. The show title in the player is taken from the programme.

## 6. When the eu.org domain is confirmed
eu.org delegates the subdomain to nameservers you provide, so host DNS somewhere free (Cloudflare, FreeDNS, your registrar). Add an A record for radiobazar.eu.org pointing to your server IP, set `DOMAIN=radiobazar.eu.org` in `.env`, run `docker compose up -d`. Caddy gets the HTTPS certificate automatically. Ports 80 and 443 must be open.

## Protection built in
Messages stripped of `<>` and control characters and rendered as plain text; 5 messages per 10 s, 0.8 s minimum gap, duplicate/flood/multi-link blocking; length limits; admin API closed without token. Use a long random `ADMIN_TOKEN`.
