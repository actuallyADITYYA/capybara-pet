// Capybara Pet friends relay (Cloudflare Worker + one Durable Object).
// Free for everyone: an account is a computer's own key, made on first use. (Versions before 2.1 were sold and sent a
// licence too: a valid one still moves that account to another computer and signs the old one out.) A device proves itself with an
// Ed25519 key; friends are mutual. Waves and messages are end-to-end encrypted by the apps (X25519 + AES-GCM):
// the relay only sees who sends to whom and an opaque box. Undelivered boxes wait up to 7 days (500 at most each).
// Each device also publishes a signed prekey, so a friend can start an encrypted conversation while it's offline.
//
//   POST /register  { pub, box, name, license?: { key, instance } }  -> { id, code, name, moved }
//   GET  /connect?id=<id>  (WebSocket)  server: challenge -> client: auth (signature) -> server: state
// Delivery: an app that says `acks` in its auth gets each box with a number and says { t: 'ack', n } once it has it;
// until then the box stays queued and is delivered again on the next connection (a laptop that slept can look online
// with a dead connection: nothing sent to it is lost). Older apps get each box once, as before.
//   GET  /card/<code>  -> { name, look }   (for invite links; the code is meant to be shared)
//
// ponytail: one Durable Object holds every device; fine for thousands of users, shard by friend graph if it grows.

const LS_VALIDATE = 'https://api.lemonsqueezy.com/v1/licenses/validate';
const DAY = 24 * 3600 * 1000, WEEK = 7 * DAY;
const QUEUE_MAX = 500, REQUESTS_MAX = 30, REQUEST_DAYS = 30;
const ADDS_PER_MIN = 10, ADDS_PER_DAY = 50;   // friend codes are short: guessing them has to be slow
const JOINS_PER_DAY = 20;                     // new accounts from one address in a day: they're free, so they can't be endless
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';   // no 0/O/1/I/L

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24);
const STATUSES = ['available', 'coding', 'focusing', 'away', 'invisible'];   // invisible: online, shown as offline
const hex = (s) => (/^#[0-9a-fA-F]{6}$/.test(String(s)) ? String(s).toLowerCase() : null);
const PATTERNS = ['classic', 'plain', 'freckles'];
const cleanAcc = (s) => (/^[a-z]{2,12}$/.test(String(s || '')) ? String(s) : 'carrot');   // the apps draw what they know, else the carrot
// everything that decides how a capybara is drawn, so friends see exactly yours (the apps draw it from this)
function cleanLook(l) {
  if (!l || typeof l !== 'object') return null;
  const fur = hex(l.fur), blush = hex(l.blush), pattern = PATTERNS.includes(l.pattern) ? l.pattern : null;
  return fur && blush && pattern ? { v: 1, fur, blush, pattern, acc: cleanAcc(l.acc) } : null;
}
const DEFAULT_LOOK = { v: 1, fur: '#a76c4c', blush: '#eca8a8', pattern: 'classic', acc: 'carrot' };
const cleanBox = (s) => (/^[A-Za-z0-9+/=]{40,64}$/.test(String(s || '')) ? String(s) : null);   // an X25519 public key, base64 DER
const cleanSealed = (s) => (/^[A-Za-z0-9+/=]{16,1200}$/.test(String(s || '')) ? String(s) : null);
const cleanSig = (s) => (/^[A-Za-z0-9+/=]{80,100}$/.test(String(s || '')) ? String(s) : null);   // an Ed25519 signature
const count = (n) => (Number.isInteger(n) && n >= 0 && n < 1e7 ? n : null);
// a ratchet header: who it's keyed to and which message of the chain it is (the content stays sealed)
function cleanHeader(h) {
  if (!h || typeof h !== 'object') return null;
  const out = { dh: cleanBox(h.dh), pn: count(h.pn), n: count(h.n) };
  if (!out.dh || out.pn === null || out.n === null) return null;
  if (h.ek !== undefined || h.spk !== undefined) { out.ek = cleanBox(h.ek); out.spk = cleanBox(h.spk); if (!out.ek || !out.spk) return null; }
  return out;
}
const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join('');

export default {
  async fetch(req, env) {
    const hub = env.HUB.get(env.HUB.idFromName('hub'));
    return hub.fetch(req);
  },
};

export class Hub {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.rate = new Map();   // sender id -> recent send times (in memory; resets if the object sleeps, which is fine)
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, pub TEXT NOT NULL, name TEXT NOT NULL, code TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, fur TEXT NOT NULL DEFAULT '#a76c4c');
      CREATE TABLE IF NOT EXISTS requests (from_id TEXT NOT NULL, to_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (from_id, to_id));
      CREATE TABLE IF NOT EXISTS friends (a TEXT NOT NULL, b TEXT NOT NULL, PRIMARY KEY (a, b));
      CREATE TABLE IF NOT EXISTS blocks (by_id TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (by_id, target));
      CREATE TABLE IF NOT EXISTS queue (n INTEGER PRIMARY KEY AUTOINCREMENT, to_id TEXT NOT NULL, payload TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS adds (by_id TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS joins (who TEXT NOT NULL, day INTEGER NOT NULL);
    `);
    // added in v2.0: the licence an account belongs to (hashed), its look, its encryption key, when it was last seen
    for (const col of ['lic TEXT', 'look TEXT', 'box TEXT', 'seen INTEGER', 'spk TEXT', 'spksig TEXT']) { try { this.sql.exec('ALTER TABLE devices ADD COLUMN ' + col); } catch (e) { /* already there */ } }
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS devices_lic ON devices (lic)');
    this.cardHits = new Map();   // ip -> recent /card lookups
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/register' && req.method === 'POST') return this.register(req);
    if (url.pathname === '/connect') return this.connect(req, url.searchParams.get('id') || '');
    if (url.pathname === '/health') return json({ ok: true });
    if (url.pathname.startsWith('/card/') && req.method === 'GET') return this.publicCard(req, decodeURIComponent(url.pathname.slice(6)));
    return json({ error: 'not found' }, 404);
  }

  /* ---------- registration ---------- */
  async licenceOk(license) {
    if (this.env.DEV_LICENSES === '1') return true;   // local `wrangler dev` only; never set in production
    const key = String(license?.key || ''), instance = String(license?.instance || '');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(key) || !instance) return false;
    try {
      const r = await fetch(LS_VALIDATE, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ license_key: key, instance_id: instance }).toString(),
      });
      const j = await r.json();
      return j?.valid === true && !j?.license_key?.test_mode
        && String(j?.meta?.store_id) === this.env.LS_STORE_ID && String(j?.meta?.product_id) === this.env.LS_PRODUCT_ID;
    } catch (e) { return false; }
  }

  async register(req) {
    let body;
    try { body = await req.json(); } catch (e) { return json({ error: 'bad request' }, 400); }
    const pub = String(body?.pub || '');
    let key;
    try { key = await crypto.subtle.importKey('spki', unb64(pub), { name: 'Ed25519' }, false, ['verify']); } catch (e) { return json({ error: 'bad key' }, 400); }
    if (!key) return json({ error: 'bad key' }, 400);
    const paid = !!body.license?.key && await this.licenceOk(body.license);   // (an unknown or refunded one is simply ignored)
    const box = cleanBox(body.box), spk = cleanBox(body.spk), spksig = cleanSig(body.spksig);
    const name = cleanName(body.name) || 'Capybara friend';
    const lkey = paid ? String(body.license.key) : '';
    const lic = lkey ? await sha256('capybara-pet/account/' + lkey) : null;
    const pubId = b64(await crypto.subtle.digest('SHA-256', unb64(pub))).replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
    // same key as before: just refresh
    const same = this.sql.exec('SELECT id, code FROM devices WHERE pub = ?', pub).toArray()[0];
    if (same) {
      const taken = lic && this.sql.exec('SELECT 1 FROM devices WHERE lic = ? AND id != ?', lic, same.id).toArray().length;
      this.sql.exec('UPDATE devices SET name = ?, box = COALESCE(?, box), spk = COALESCE(?, spk), spksig = COALESCE(?, spksig), lic = COALESCE(lic, ?) WHERE id = ?', name, box, spk, spk && spksig, taken ? null : lic, same.id);
      return json({ id: same.id, code: same.code, name, moved: false });
    }
    // the licence already has an account (a new computer, or this one after a reinstall): move it here.
    // Its old computer is signed out; anything waiting was sealed for the old computer's key, so it can't be opened here.
    const acct = lic && this.sql.exec('SELECT id, code FROM devices WHERE lic = ?', lic).toArray()[0];
    if (acct) {
      this.sql.exec('UPDATE devices SET pub = ?, box = ?, spk = ?, spksig = ?, name = ? WHERE id = ?', pub, box, spk, spksig, name, acct.id);
      this.sql.exec('DELETE FROM queue WHERE to_id = ?', acct.id);
      this.sockets(acct.id).forEach((w) => { try { w.close(4009, 'moved'); } catch (e) { /* gone */ } });
      this.refresh(...this.friendIds(acct.id));   // friends get the new encryption key
      return json({ id: acct.id, code: acct.code, name, moved: true });
    }
    if (!(await this.mayJoin(req))) return json({ error: 'too many new accounts' }, 429);
    const id = pubId;
    const code = this.newCode();
    this.sql.exec('INSERT INTO devices (id, pub, name, code, created, lic, box, spk, spksig) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, pub, name, code, Date.now(), lic, box, spk, spksig);
    return json({ id, code, name, moved: false });
  }

  // the address is kept only as a hash salted with the day, and dropped after it
  async mayJoin(req) {
    const ip = req.headers.get('CF-Connecting-IP');
    if (!ip || this.env.DEV_LICENSES === '1') return true;
    const day = Math.floor(Date.now() / DAY), who = await sha256(`join/${day}/${ip}`);
    this.sql.exec('DELETE FROM joins WHERE day < ?', day);
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM joins WHERE who = ?', who).toArray()[0].n;
    if (n >= JOINS_PER_DAY) return false;
    this.sql.exec('INSERT INTO joins (who, day) VALUES (?, ?)', who, day);
    return true;
  }

  newCode() {
    let code;
    do {
      const r = crypto.getRandomValues(new Uint8Array(6));
      code = 'CAPY-' + [...r].map((x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join('');
    } while (this.sql.exec('SELECT 1 FROM devices WHERE code = ?', code).toArray().length);
    return code;
  }

  // name and capybara behind a friend code, for the invite page. Rate limited per address
  publicCard(req, code) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=60' };
    const ip = req.headers.get('CF-Connecting-IP') || 'local', t = Date.now();
    const hits = (this.cardHits.get(ip) || []).filter((x) => t - x < 60000);
    if (hits.length >= 30) return new Response(JSON.stringify({ error: 'slow down' }), { status: 429, headers: cors });
    hits.push(t); this.cardHits.set(ip, hits);
    if (this.cardHits.size > 5000) this.cardHits.clear();
    const d = this.sql.exec('SELECT name, look, fur FROM devices WHERE code = ?', String(code).trim().toUpperCase()).toArray()[0];
    if (!d) return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: cors });
    return new Response(JSON.stringify({ name: d.name, look: this.lookOf(d) }), { headers: { ...cors, 'Content-Type': 'application/json' } });
  }

  /* ---------- sockets ---------- */
  connect(req, id) {
    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'websocket only' }, 426);
    const [client, server] = Object.values(new WebSocketPair());
    if (!this.device(id)) {   // say why over the socket: a browser-style client can't read an HTTP error on upgrade
      server.accept(); server.close(4004, 'unknown device');
      return new Response(null, { status: 101, webSocket: client });
    }
    const nonce = b64(crypto.getRandomValues(new Uint8Array(32)));
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id, nonce, authed: false });
    server.send(JSON.stringify({ t: 'challenge', nonce }));
    return new Response(null, { status: 101, webSocket: client });
  }

  device(id) { return this.sql.exec('SELECT id, pub, name, code, fur, look, box, spk, spksig, lic, seen FROM devices WHERE id = ?', id).toArray()[0]; }
  lookOf(d) { try { return cleanLook(JSON.parse(d.look)) || { ...DEFAULT_LOOK, fur: d.fur }; } catch (e) { return { ...DEFAULT_LOOK, fur: d.fur || DEFAULT_LOOK.fur }; } }
  sockets(id) { return this.ctx.getWebSockets().filter((w) => { const a = w.deserializeAttachment(); return a && a.authed && a.id === id; }); }
  // online: a connection that has pinged in the last 90 s (the apps ping every 25-30 s). One that hasn't is probably
  // dead without having closed (a laptop asleep): shown offline. Boxes still go to it, and are kept until confirmed
  online(id) {
    const t = Date.now();
    return this.sockets(id).some((w) => t - Math.max((this.ctx.getWebSocketAutoResponseTimestamp(w) || 0).valueOf(), w.deserializeAttachment().since || t) < 90000);
  }
  visible(id) { return this.online(id) && this.statusOf(id) !== 'invisible'; }   // what friends are told
  isFriend(a, b) { return this.sql.exec('SELECT 1 FROM friends WHERE a = ? AND b = ?', a, b).toArray().length > 0; }
  blocked(by, target) { return this.sql.exec('SELECT 1 FROM blocks WHERE by_id = ? AND target = ?', by, target).toArray().length > 0; }
  friendIds(id) { return this.sql.exec('SELECT b FROM friends WHERE a = ?', id).toArray().map((r) => r.b); }
  statusOf(id) { const w = this.sockets(id)[0]; return (w && w.deserializeAttachment().status) || 'available'; }
  card(id, self) {
    const d = this.device(id);
    if (!d) return null;
    const on = self ? this.online(id) : this.visible(id), look = this.lookOf(d);
    return { id: d.id, name: d.name, code: d.code, fur: look.fur, look, pub: d.pub, box: d.box || '', spk: d.spk || '', spksig: d.spksig || '', online: on, status: on ? this.statusOf(id) : '', seen: on ? 0 : d.seen || 0 };
  }
  tellFriends(id) {   // presence as friends should see it
    const on = this.visible(id), d = this.device(id);
    this.friendIds(id).forEach((f) => this.push(f, { t: 'presence', id, online: on, status: on ? this.statusOf(id) : '', seen: on ? 0 : (d && d.seen) || Date.now() }));
  }
  push(id, msg) { const s = JSON.stringify(msg); this.sockets(id).forEach((w) => { try { w.send(s); } catch (e) { /* closing */ } }); }

  state(id) {
    this.sql.exec('DELETE FROM requests WHERE at < ?', Date.now() - REQUEST_DAYS * DAY);   // unanswered requests lapse
    return {
      t: 'state',
      me: this.card(id, true),
      friends: this.friendIds(id).map((f) => this.card(f)).filter(Boolean),
      requests: this.sql.exec('SELECT from_id FROM requests WHERE to_id = ?', id).toArray().map((r) => this.card(r.from_id)).filter(Boolean),
      sent: this.sql.exec('SELECT to_id FROM requests WHERE from_id = ?', id).toArray().map((r) => this.card(r.to_id)).filter(Boolean),
    };
  }
  refresh(...ids) { ids.forEach((i) => this.push(i, this.state(i))); }

  async webSocketMessage(ws, raw) {
    const a = ws.deserializeAttachment() || {};
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!a.authed) {
      if (m.t !== 'auth') return ws.close(4001, 'auth first');
      const d = this.device(a.id);
      let ok = false;
      try {
        const key = await crypto.subtle.importKey('spki', unb64(d.pub), { name: 'Ed25519' }, false, ['verify']);
        ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, unb64(String(m.sig || '')), new TextEncoder().encode(a.nonce));
      } catch (e) { ok = false; }
      // a licence account whose key changed has moved to another computer: tell this one, don't let it re-register silently
      if (!ok) return ws.close(d && d.lic ? 4009 : 4003, d && d.lic ? 'moved' : 'bad signature');
      const wasOnline = this.online(a.id);
      const acks = m.acks === true;
      ws.serializeAttachment({ id: a.id, authed: true, status: m.status && STATUSES.includes(m.status) ? m.status : 'available', acks, since: Date.now() });
      ws.send(JSON.stringify(this.state(a.id)));
      // deliver anything that waited while this device was offline
      const cutoff = Date.now() - WEEK;
      this.sql.exec('DELETE FROM queue WHERE at < ?', cutoff);
      // marked late: it waited while this device was offline (apps show it in the chat, they don't animate it)
      for (const q of this.sql.exec('SELECT n, payload FROM queue WHERE to_id = ? ORDER BY n', a.id).toArray()) ws.send(q.payload.replace(/^\{/, acks ? `{"late":true,"n":${q.n},` : '{"late":true,'));
      if (!acks) this.sql.exec('DELETE FROM queue WHERE to_id = ?', a.id);   // older apps: handed over is delivered
      if (!wasOnline && this.visible(a.id)) this.tellFriends(a.id);
      return;
    }
    const me = a.id;
    switch (m.t) {
      case 'add': {
        const t = Date.now();
        this.sql.exec('DELETE FROM adds WHERE at < ?', t - DAY);
        const tries = this.sql.exec('SELECT at FROM adds WHERE by_id = ?', me).toArray().map((r) => r.at);
        if (tries.length >= ADDS_PER_DAY || tries.filter((x) => t - x < 60000).length >= ADDS_PER_MIN) return ws.send(JSON.stringify({ t: 'error', error: 'Too many tries. Wait a little before adding more friends.' }));
        this.sql.exec('INSERT INTO adds (by_id, at) VALUES (?, ?)', me, t);
        const target = this.sql.exec('SELECT id FROM devices WHERE code = ?', String(m.code || '').trim().toUpperCase()).toArray()[0];
        if (!target || target.id === me) return ws.send(JSON.stringify({ t: 'error', error: 'That friend code was not found.' }));
        if (this.isFriend(me, target.id)) return ws.send(JSON.stringify({ t: 'error', error: 'You are already friends.' }));
        if (this.blocked(target.id, me)) return ws.send(JSON.stringify({ t: 'info', info: 'Request sent.' }));   // don't reveal a block
        if (this.sql.exec('SELECT 1 FROM requests WHERE from_id = ? AND to_id = ?', target.id, me).toArray().length) return this.befriend(me, target.id);
        if (this.sql.exec('SELECT COUNT(*) AS c FROM requests WHERE from_id = ?', me).toArray()[0].c >= REQUESTS_MAX) return ws.send(JSON.stringify({ t: 'error', error: 'You have 30 requests waiting. Wait for some answers first.' }));
        this.sql.exec('INSERT OR IGNORE INTO requests (from_id, to_id, at) VALUES (?, ?, ?)', me, target.id, Date.now());
        ws.send(JSON.stringify({ t: 'info', info: 'Request sent.' }));
        return this.refresh(me, target.id);
      }
      case 'accept': {
        if (!this.sql.exec('SELECT 1 FROM requests WHERE from_id = ? AND to_id = ?', String(m.id), me).toArray().length) return;
        return this.befriend(me, String(m.id));
      }
      case 'decline': {
        this.sql.exec('DELETE FROM requests WHERE from_id = ? AND to_id = ?', String(m.id), me);
        return this.refresh(me, String(m.id));
      }
      case 'remove': case 'block': {
        const other = String(m.id);
        this.sql.exec('DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)', me, other, other, me);
        this.sql.exec('DELETE FROM requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', me, other, other, me);
        if (m.t === 'block') this.sql.exec('INSERT OR IGNORE INTO blocks (by_id, target) VALUES (?, ?)', me, other);
        return this.refresh(me, other);
      }
      case 'rename': case 'profile': {
        const name = cleanName(m.name), look = cleanLook(m.look), fur = look ? look.fur : hex(m.fur), box = cleanBox(m.box), spk = cleanBox(m.spk), spksig = cleanSig(m.spksig);
        if (name) this.sql.exec('UPDATE devices SET name = ? WHERE id = ?', name, me);
        if (look) this.sql.exec('UPDATE devices SET look = ?, fur = ? WHERE id = ?', JSON.stringify(look), look.fur, me);
        else if (fur) this.sql.exec('UPDATE devices SET fur = ?, look = NULL WHERE id = ?', fur, me);
        if (box) this.sql.exec('UPDATE devices SET box = ? WHERE id = ?', box, me);
        if (spk && spksig) this.sql.exec('UPDATE devices SET spk = ?, spksig = ? WHERE id = ?', spk, spksig, me);
        if (name || look || fur || box || (spk && spksig)) this.refresh(me, ...this.friendIds(me));
        return;
      }
      case 'status': {
        const status = STATUSES.includes(m.status) ? m.status : 'available';
        const was = this.visible(me);
        this.sockets(me).forEach((w) => w.serializeAttachment({ ...w.deserializeAttachment(), status }));
        if (was && !this.visible(me)) this.sql.exec('UPDATE devices SET seen = ? WHERE id = ?', Date.now(), me);   // "appear offline" looks like leaving
        this.tellFriends(me);
        return;
      }
      case 'send': {
        // an encrypted box: the relay can't read it, only checks it's between friends, small and not too frequent
        const to = String(m.to || ''), h = cleanHeader(m.h), c = cleanSealed(m.c), ref = /^[a-z0-9]{1,16}$/.test(String(m.ref || '')) ? String(m.ref) : '';
        if (!h || !c) return;
        if (!this.isFriend(me, to)) return a.acks && ws.send(JSON.stringify({ t: 'sent', to, ref, gone: true }));
        // limits: 90 a minute in all (chatting with several friends at once); to one friend 40 a minute and no more than 10
        // in 3 seconds (the apps keep
        // finer cooldowns per kind; this is what a modified app still can't get past)
        const t = Date.now(), recent = (this.rate.get(me) || []).filter((x) => t - x < 60000), pair = (this.rate.get(me + '>' + to) || []).filter((x) => t - x < 60000);
        if (recent.length >= 90 || pair.length >= 40 || pair.filter((x) => t - x < 3000).length >= 10) return ws.send(JSON.stringify(a.acks ? { t: 'slow', to, ref } : { t: 'error', error: 'Slow down a little.' }));   // apps that resend are told which one
        recent.push(t); this.rate.set(me, recent); pair.push(t); this.rate.set(me + '>' + to, pair);
        if (this.rate.size > 20000) this.rate.clear();
        const ev = { t: 'event', from: { id: me, name: this.device(me).name }, h, c, at: t };
        const live = this.sockets(to), keep = !live.length || live.some((w) => w.deserializeAttachment().acks);   // an app that confirms: kept until it does
        if (keep) {   // offline, or an app that confirms: queued until it says it has it
          if (this.sql.exec('SELECT COUNT(*) AS c FROM queue WHERE to_id = ?', to).toArray()[0].c >= QUEUE_MAX) return ws.send(JSON.stringify({ t: 'sent', to, ref, full: true }));
          ev.n = this.sql.exec('INSERT INTO queue (to_id, payload, at) VALUES (?, ?, ?) RETURNING n', to, JSON.stringify(ev), t).one().n;
        }
        if (live.length) this.push(to, ev);
        return ws.send(JSON.stringify({ t: 'sent', to, ref, queued: !this.online(to), at: t }));
      }
      case 'ack': {   // it arrived: let it go
        const ns = (Array.isArray(m.n) ? m.n : [m.n]).filter((x) => Number.isInteger(x)).slice(0, 100);
        for (const n of ns) this.sql.exec('DELETE FROM queue WHERE n = ? AND to_id = ?', n, me);
        return;
      }
      case 'newcode': {   // anyone holding the old code can't send a request any more
        this.sql.exec('UPDATE devices SET code = ? WHERE id = ?', this.newCode(), me);
        return this.refresh(me, ...this.friendIds(me));
      }
      case 'delete': {   // the account and everything about it, gone from the server
        const friends = this.friendIds(me);
        const pending = this.sql.exec('SELECT from_id AS o FROM requests WHERE to_id = ? UNION SELECT to_id FROM requests WHERE from_id = ?', me, me).toArray().map((r) => r.o);
        this.sql.exec('DELETE FROM friends WHERE a = ? OR b = ?', me, me);
        this.sql.exec('DELETE FROM requests WHERE from_id = ? OR to_id = ?', me, me);
        this.sql.exec('DELETE FROM blocks WHERE by_id = ? OR target = ?', me, me);
        this.sql.exec('DELETE FROM queue WHERE to_id = ?', me);
        this.sql.exec('DELETE FROM adds WHERE by_id = ?', me);
        this.sql.exec('DELETE FROM devices WHERE id = ?', me);
        this.refresh(...friends, ...pending);
        this.sockets(me).forEach((w) => { try { w.close(4010, 'deleted'); } catch (e) { /* gone */ } });
        return;
      }
    }
  }

  befriend(a, b) {
    this.sql.exec('DELETE FROM requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', a, b, b, a);
    this.sql.exec('INSERT OR IGNORE INTO friends (a, b) VALUES (?, ?), (?, ?)', a, b, b, a);
    this.refresh(a, b);
  }

  webSocketClose(ws) {
    const a = ws.deserializeAttachment();
    if (!a || !a.authed) return;
    const wasVisible = this.visible(a.id);
    ws.serializeAttachment({ ...a, authed: false });
    if (!this.online(a.id)) {
      if (wasVisible) this.sql.exec('UPDATE devices SET seen = ? WHERE id = ?', Date.now(), a.id);
      this.tellFriends(a.id);
    }
  }
  webSocketError(ws) { this.webSocketClose(ws); }
}
