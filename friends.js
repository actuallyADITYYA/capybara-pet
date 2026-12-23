// Friends: this computer's identity, its chats and its connection to the relay (relay/src/index.js).
// Off until the user turns it on. Identity = an Ed25519 key (proves who we are to the relay and signs our prekey) and
// an X25519 identity key plus a signed prekey for end-to-end encryption (ratchet.js: the Double Ratchet, so every
// message has its own key). The relay sees public keys, the name, the capybara's look and who sends to whom; what
// friends send each other is sealed and padded so even its length doesn't show.
// Keys and chats live in the app's data folder, encrypted with a key the system keychain holds (the `vault`).
// Chats are kept 7 days. An account is this computer's key: free, made on first use.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const R = require('./ratchet');

const RELAY = process.env.CAPY_RELAY || 'https://capybara-pet-relay.capybara-pet-relay.workers.dev';
const KINDS = ['wave', 'poke', 'snack', 'hearts', 'visit', 'message', 'react', 'hello'];   // hello: unseen, starts fresh keys
const REACTS = ['+1', 'heart', 'haha', 'wow'];
const KEEP = 7 * 24 * 3600 * 1000, LINES = 300;
const SEEN = 1000;          // messages recently opened: one delivered twice (a reconnect, a resend) is never opened twice
const OUTBOX = 200;        // sent but not yet confirmed by the relay: sent again after a reconnect or a restart
// cooldowns, per friend: how soon the same thing may go again (gap) and how many in a minute. Checked when sending
// (the buttons show it), and again when receiving, so even a modified app can't flood anyone
const LIMITS = { message: { gap: 1000, perMin: 15 }, wave: { gap: 10000 }, poke: { gap: 10000 }, snack: { gap: 10000 }, hearts: { gap: 10000 }, visit: { gap: 600000 }, react: { perMin: 10 } };
function readyAt(log, kind, now, slack = 1) {   // when this kind may go again (<= now: it may go now)
  const L = LIMITS[kind], ts = (log && log[kind]) || [];
  if (!L || !ts.length) return 0;
  let at = L.gap ? ts[ts.length - 1] + L.gap * slack : 0;
  if (L.perMin) { const w = 60000 * slack, recent = ts.filter((t) => now - t < w); if (recent.length >= L.perMin) at = Math.max(at, recent[recent.length - L.perMin] + w); }
  return at;
}
function note(logs, id, kind, now) { const l = (logs[id] = logs[id] || {}), ts = (l[kind] = l[kind] || []); ts.push(now); if (ts.length > 20) ts.shift(); }
const cleanText = (s) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
const EMPTY = { me: null, friends: [], requests: [], sent: [] };
const SPK_LABEL = 'capybara-pet/spk|';
const der = (s) => Buffer.from(s, 'base64');
const pad = (s) => s + ' '.repeat((128 - (Buffer.byteLength(s) % 128)) % 128);   // every message the same size, in steps

// what two friends can read to each other to be sure nobody is in the middle: same on both computers
function safetyCode(pubA, pubB) {
  const h = crypto.createHash('sha256').update([pubA, pubB].sort().join('|')).digest();
  return [0, 2, 4, 6, 8].map((i) => String(h.readUInt16BE(i) % 10000).padStart(4, '0')).join(' ');
}
// a friend's prekey really is theirs: signed with the key they sign in with
function prekeyOk(f) {
  try { return crypto.verify(null, Buffer.from(SPK_LABEL + f.spk), crypto.createPublicKey({ key: der(f.pub), format: 'der', type: 'spki' }), der(f.spksig)); } catch (e) { return false; }
}

const PLAIN = { seal: (b) => b, open: (b) => b };
function create({ dir, license, name,   // license: only accounts from the paid versions had one (it moved them between computers)
   vault = PLAIN, onState, onEvent, onInfo, noLimits = false }) {   // noLimits: tests that send quickly
  const keysFile = path.join(dir, 'friends-keys.bin'), chatsFile = path.join(dir, 'friends-chats.bin'), oldFile = path.join(dir, 'friends-identity.json');
  let ident = null, chats = null, ws = null, state = { ...EMPTY }, stopped = true, backoff = 1000, tick = null, retry = null, status = 'available';
  let live = false, heard = 0, pinged = 0, flushing = null;   // live: signed in on this socket; heard: last anything from the relay
  const unsaved = new Set();   // files a write failed for (Windows: a virus scanner holding it): tried again every few seconds
  const hellos = {};   // friend id -> when we last restarted keys with them
  const sentLog = {}, gotLog = {};   // friend id -> kind -> recent times, for the cooldowns

  // null: no file yet. One that's there but won't open (the keychain hasn't let this copy of the app in yet, as after
  // an update) throws, and is never replaced: new keys over it would lose every chat and the keys with every friend
  function read(file) {
    let b;
    try { b = fs.readFileSync(file); } catch (e) { return null; }
    try { return JSON.parse(vault.open(b).toString('utf8')); } catch (e) { /* written before the keychain could be used? */ }
    try { return JSON.parse(b.toString('utf8')); } catch (e) { /* no */ }
    throw Object.assign(new Error('Your friends\' keys couldn\'t be unlocked. Quit and reopen Capybara Pet (on a Mac, click Always Allow if it asks about the keychain).'), { locked: true });
  }
  function write(file, obj) {   // whole file or nothing: a crash mid-write never leaves half a key
    fs.writeFileSync(file + '.tmp', vault.seal(Buffer.from(JSON.stringify(obj))), { mode: 0o600 });
    for (let i = 0; ; i++) {
      try { return fs.renameSync(file + '.tmp', file); } catch (e) {   // Windows: a virus scanner or backup can hold the file a moment
        if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
      }
    }
  }
  const keep = (file, obj) => { try { write(file, obj); unsaved.delete(file); } catch (e) { unsaved.add(file); } };   // never throws: kept in memory, written on the next tick
  const save = () => keep(keysFile, ident);
  const saveChats = () => keep(chatsFile, chats);

  function identity() {
    if (ident) return ident;
    const got = read(keysFile);   // throws if it's there but locked: nothing below may replace it
    ident = got;
    if (!ident && fs.existsSync(oldFile)) {   // from before the keychain: move it in, then remove the plain file
      try { ident = JSON.parse(fs.readFileSync(oldFile, 'utf8')); } catch (e) { ident = null; }
    }
    ident = ident || {};
    if (!ident.priv) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      Object.assign(ident, { pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
    }
    if (!ident.ik) {
      ident.ik = ident.bpriv   // the encryption key from before the ratchet keeps the same safety code
        ? { pub: ident.bpub, priv: crypto.createPrivateKey(ident.bpriv).export({ type: 'pkcs8', format: 'der' }).toString('base64') }
        : R.keypair();
      delete ident.bpub; delete ident.bpriv;
    }
    if (!ident.spk) {
      ident.spk = R.keypair();
      ident.spksig = crypto.sign(null, Buffer.from(SPK_LABEL + ident.spk.pub), crypto.createPrivateKey(ident.priv)).toString('base64');
    }
    for (const k of ['pins', 'books', 'verified', 'changed', 'muted', 'novisits']) ident[k] = ident[k] || {};
    for (const k of ['seen', 'outbox']) ident[k] = ident[k] || [];
    save();
    try { fs.unlinkSync(oldFile); } catch (e) { /* none */ }
    return ident;
  }
  const me = () => ({ ik: identity().ik, spk: ident.spk });

  function loadChats() {
    if (!chats) chats = read(chatsFile) || {};
    const cut = Date.now() - KEEP;
    for (const id of Object.keys(chats)) { chats[id] = chats[id].filter((l) => l.at > cut); if (!chats[id].length) delete chats[id]; }
    return chats;
  }
  function addLine(id, line) {
    const c = (loadChats()[id] = chats[id] || []);
    if (line.id && c.some((l) => l.id === line.id && l.me === line.me)) return false;
    // theirs go in the order they were sent (the relay's clock), so one that was held up lands where it belongs
    let i = c.length;
    if (!line.me) while (i > 0 && c[i - 1].at > line.at) i--;
    c.splice(i, 0, line);
    if (c.length > LINES) c.splice(0, c.length - LINES);
    saveChats();
    return true;
  }

  async function register() {
    const my = identity();
    const lic = license && license();
    const res = await fetch(RELAY + '/register', {
      signal: AbortSignal.timeout(20000), method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pub: my.pub, box: my.ik.pub, spk: my.spk.pub, spksig: my.spksig, name: name(), license: lic ? { key: lic.key, instance: lic.instanceId } : undefined }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.status === 403) throw new Error('The friends server is still opening up to everyone. He\'ll keep trying.');
    if (res.status === 429) throw new Error('Too many new accounts from this network today. He\'ll try again later.');
    if (!res.ok || !j.id) throw new Error('Couldn\'t reach the friends server.');
    Object.assign(ident, { id: j.id, code: j.code, moved: false });
    if (j.moved) ident.books = {};   // friends were writing to the other computer's keys: start fresh with everyone
    save();
    if (j.moved) onInfo('Your friends are on this computer now.', 'info');
    return j;
  }

  const connected = () => !!(ws && ws.readyState === 1 && live && state.me);
  function view() {
    if (!ident && !fs.existsSync(keysFile) && !fs.existsSync(oldFile)) return { ...EMPTY, moved: false, connected: false, chats: {} };   // nothing yet (or wiped): don't make keys just to look
    let my;
    try { my = identity(); loadChats(); } catch (e) { return { ...EMPTY, moved: false, connected: false, chats: {}, locked: e.message }; }
    const t = Date.now();
    return { ...state, moved: !!my.moved, connected: connected(), chats,
      friends: state.friends.map((f) => ({ ...f, ready: !!f.ok, safety: f.box ? safetyCode(my.ik.pub, f.box) : '', verified: !!f.box && my.verified[f.id] === f.box,
        changed: !!my.changed[f.id] && my.verified[f.id] !== f.box && t - my.changed[f.id] < KEEP, muted: !!my.muted[f.id], visits: !my.novisits[f.id], cool: cooling(f.id, t) })) };
  }
  function emit() { onState(view()); }
  // what's cooling down with this friend right now: kind -> when it may go again (the buttons draw a ring)
  function cooling(id, now) {
    const out = {};
    for (const k of Object.keys(LIMITS)) { const at = readyAt(sentLog[id], k, now); if (at > now) out[k] = { at, gap: LIMITS[k].gap || 60000 }; }
    return out;
  }

  // trust a friend's key the first time; if it changes later (they moved computer) say so, start fresh keys with them
  function pin(list) {
    let changed = false;
    for (const f of list) {
      f.ok = !!(f.box && f.spk && prekeyOk(f));
      if (!f.box) continue;
      const old = ident.pins[f.id];
      if (old && old !== f.box) { onInfo(`${f.name} moved to another computer, so their safety code changed.`, 'info'); ident.changed[f.id] = Date.now(); }
      if (old !== f.box) { ident.pins[f.id] = f.box; ident.books[f.id] = R.newBook(); changed = true; }
    }
    // people who aren't friends any more: their keys and chats go
    if (ident.outbox.some((o) => !list.some((f) => f.id === o.to))) { ident.outbox = ident.outbox.filter((o) => list.some((f) => f.id === o.to)); changed = true; }
    for (const id of Object.keys(ident.books)) if (!list.some((f) => f.id === id)) { delete ident.books[id]; delete ident.pins[id]; delete ident.verified[id]; delete ident.changed[id]; delete ident.muted[id]; delete ident.novisits[id]; changed = true; if (loadChats()[id]) { delete chats[id]; saveChats(); } }
    if (changed) save();
  }
  const peerOf = (f) => ({ ik: f.box, spk: f.spk });
  const book = (id) => (ident.books[id] = ident.books[id] || R.newBook());

  function receive(m) {
    const f = state.friends.find((x) => x.id === m.from.id);
    if (!f || !f.ok || !m.h || !m.c) return;
    const tag = crypto.createHash('sha256').update(String(m.c)).digest('base64').slice(0, 16);
    if (ident.seen.includes(tag)) return;   // delivered twice (after a reconnect, or sent again): opened already
    let o;
    try {
      o = JSON.parse(R.decrypt(book(f.id), me(), peerOf(f), m.h, m.c).toString('utf8'));
    } catch (e) {
      // out of step (their keys or ours were reset): fresh keys go first, at most every 10 minutes per friend
      if (!hellos[f.id] || Date.now() - hellos[f.id] > 600000) { hellos[f.id] = Date.now(); R.restart(book(f.id), me(), peerOf(f)); send(f.id, 'hello'); }
      return onInfo(`A message from ${f.name} couldn't be opened.`, 'error');
    }
    ident.seen.push(tag);
    if (ident.seen.length > SEEN) ident.seen.splice(0, ident.seen.length - SEEN);
    save();
    if (!o || !KINDS.includes(o.k) || o.k === 'hello') return;
    // too much, too fast from this friend (a modified app, or a flood): kept in the chat, but nothing pops up or plays.
    // Timed by the relay's clock (when it was sent), so messages that waited while we were offline aren't a flood
    const t = Number(m.at) || Date.now();
    const quiet = !noLimits && readyAt(gotLog[f.id], o.k, t, 0.8) > t;
    note(gotLog, f.id, o.k, t);
    if (o.k === 'react') {
      const line = (loadChats()[f.id] || []).find((l) => l.id === o.re && l.me);
      if (!line) return;
      line.rx = { ...line.rx, them: REACTS.includes(o.x) ? o.x : undefined };
      saveChats();
      return emit();
    }
    const text = o.k === 'message' ? cleanText(o.x) : '';
    if (o.k === 'message' && !text) return;
    if (!addLine(f.id, { id: String(o.id || '').slice(0, 16), me: false, k: o.k, x: text, at: t })) return;
    emit();
    onEvent({ id: String(o.id || ''), from: { id: f.id, name: f.name }, kind: o.k, text, at: t, late: !!m.late, quiet, muted: !!ident.muted[f.id], visits: !ident.novisits[f.id] });
  }

  function connect() {
    if (stopped || (ws && ws.readyState <= 1)) return;   // one connection at a time: two would open every message twice
    const url = RELAY.replace(/^http/, 'ws') + '/connect?id=' + encodeURIComponent(ident.id);
    const sock = new WebSocket(url);
    ws = sock; live = false; heard = pinged = Date.now();
    sock.onmessage = (e) => { try { handle(e); } catch (err) { console.error('friends:', err); } };   // never takes the app down
    const handle = (e) => {
      if (ws !== sock) return;
      heard = Date.now();
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }   // "pong"
      if (m.t === 'challenge') {
        const sig = crypto.sign(null, Buffer.from(m.nonce), crypto.createPrivateKey(identity().priv));
        // status first, so "appear offline" never flashes online; acks: the relay keeps each message until we say we have it
        sock.send(JSON.stringify({ t: 'auth', sig: sig.toString('base64'), status, acks: true }));
      } else if (m.t === 'state') {
        backoff = 1000;
        state = { me: m.me, friends: m.friends, requests: m.requests, sent: m.sent };
        pin(state.friends);
        // the relay has older keys for us
        if (m.me && (m.me.box !== ident.ik.pub || m.me.spk !== ident.spk.pub)) sendRaw({ t: 'profile', box: ident.ik.pub, spk: ident.spk.pub, spksig: ident.spksig });
        if (!live) { live = true; flush(); }
        emit();
      } else if (m.t === 'presence') { state.friends = state.friends.map((f) => (f.id === m.id ? { ...f, online: m.online, status: m.online ? (m.status || 'available') : '', seen: m.seen || 0 } : f)); emit(); }
      else if (m.t === 'event') {
        try { receive(m); } finally { if (m.n) sock.send(JSON.stringify({ t: 'ack', n: m.n })); }   // opened or not, it's been handled: the relay lets it go
      } else if (m.t === 'sent') {
        ident.outbox = ident.outbox.filter((o) => o.ref !== m.ref); save();
        const line = m.ref && (loadChats()[m.to] || []).find((l) => l.id === m.ref && l.me);
        if (m.full) onInfo('Their inbox is full until they come back online.', 'error');
        if (line) { line.st = m.full || m.gone ? 'failed' : m.queued ? 'waiting' : 'sent'; if (m.at) line.at = m.at; saveChats(); emit(); }   // the relay's clock, so both chats show the same times
      } else if (m.t === 'slow') {   // the relay's limit (a lot went at once after a reconnect): the same box again shortly
        const o = ident.outbox.find((x) => x.ref === m.ref);
        if (o) { o.tx = 0; o.after = Date.now() + 3000; }   // beat() sends it again
      } else if (m.t === 'error' || m.t === 'info') onInfo(m.error || m.info, m.t);
    };
    sock.onclose = (e) => {
      if (ws !== sock) return;
      ws = null; live = false;
      if (e.code === 4010) return wipe('Your friends account was deleted.');
      if (e.code === 4009) {   // the account moved to another computer: stay signed out until asked to bring it back
        stopped = true;
        Object.assign(ident, { id: null, moved: true }); save();
        state = { ...EMPTY };
        onInfo('Your friends moved to another computer.', 'info');
        return emit();
      }
      emit();
      if (stopped) return;
      if (e.code === 4003 || e.code === 4004) { ident.id = null; save(); }   // this server doesn't know us (new server, or its data was reset): register again
      clearTimeout(retry);
      retry = setTimeout(start, backoff);
      backoff = Math.min(backoff * 2, 60000);
    };
    sock.onerror = () => { /* onclose follows */ };
  }
  // a connection can die without closing (the laptop slept, the Wi-Fi changed): no answer to a ping, or to a message
  // we sent, means it's gone, so start a new one (what was sent but not confirmed goes again)
  function beat() {
    for (const f of [...unsaved]) keep(f, f === keysFile ? ident : chats);
    if (!ws || ws.readyState !== 1 || !ident) return;
    const t = Date.now(), waiting = ident.outbox.filter((o) => o.tx).map((o) => o.tx);
    if (t - pinged > 25000) { pinged = t; ws.send('ping'); }
    if (live && !flushing) ident.outbox.filter((o) => !o.tx && (o.after || 0) <= t).slice(0, 8).forEach(transmit);   // held back by the relay's limit
    if (t - heard > 70000 || (waiting.length && Math.min(...waiting) < t - 8000 && heard < Math.min(...waiting))) reconnect();
  }
  function reconnect() {
    const old = ws;
    ws = null; live = false;
    if (old) { old.onclose = old.onmessage = old.onerror = null; try { old.close(); } catch (e) { /* gone */ } }
    emit();
    if (stopped) return;
    clearTimeout(retry);
    retry = setTimeout(start, 300);
  }
  // everything not yet confirmed, a few a second (the relay allows 10 in 3 s), oldest first
  function flush() {
    clearTimeout(flushing);
    const t = Date.now();
    for (const o of ident.outbox.filter((x) => t - x.at > KEEP)) failed(o);
    const list = ident.outbox.slice();
    list.forEach((o) => { o.tx = 0; });
    (function next(i) {
      if (!live || i >= list.length) { flushing = null; return; }
      if (ident.outbox.includes(list[i])) transmit(list[i]);
      flushing = setTimeout(() => next(i + 1), 350);
    })(0);
  }
  function transmit(o) { if (ws && ws.readyState === 1 && live) { o.tx = Date.now(); ws.send(JSON.stringify({ t: 'send', to: o.to, h: o.h, c: o.c, ref: o.ref })); } }
  function failed(o) {
    ident.outbox = ident.outbox.filter((x) => x !== o); save();
    const line = (loadChats()[o.to] || []).find((l) => l.id === o.ref && l.me);
    if (line) { line.st = 'failed'; saveChats(); }
  }

  async function start() {
    clearTimeout(retry);
    try { identity(); loadChats(); } catch (e) {   // locked in the keychain: nothing is touched, it's tried again later
      onInfo(e.message, 'error'); emit();
      retry = setTimeout(start, backoff); backoff = Math.min(backoff * 2, 60000);
      return;
    }
    if (ident.moved) { stopped = true; return emit(); }   // signed out because the account is used elsewhere
    stopped = false;
    clearInterval(tick); tick = setInterval(beat, 5000);
    try {
      if (!ident.id) await register();
      connect();
    } catch (e) {
      onInfo(e.message, 'error');
      if (!stopped) { retry = setTimeout(start, backoff); backoff = Math.min(backoff * 2, 60000); }
    }
  }

  function stop() {
    stopped = true; live = false;
    clearTimeout(retry); clearInterval(tick); clearTimeout(flushing);
    for (const f of [...unsaved]) keep(f, f === keysFile ? ident : chats);
    const old = ws;
    ws = null;
    if (old) { old.onclose = old.onmessage = null; try { old.close(); } catch (e) { /* already closed */ } }
    emit();
  }
  // everything on this computer: keys and chats
  function wipe(msg) {
    stop();
    for (const f of [keysFile, chatsFile, oldFile]) { try { fs.unlinkSync(f); } catch (e) { /* none */ } }
    ident = null; chats = null; state = { ...EMPTY };
    if (msg) onInfo(msg, 'info');
    emit();
  }

  function sendRaw(m) { if (ws && ws.readyState === 1 && live) { ws.send(JSON.stringify(m)); return true; } onInfo('Not connected to the friends server yet.', 'error'); return false; }
  function send(to, kind, text, re) {
    if (!KINDS.includes(kind)) return false;
    const f = state.friends.find((x) => x.id === to);
    if (!f || !f.ok) { onInfo('That friend needs to update Capybara Pet first.', 'error'); return false; }
    const x = kind === 'message' ? cleanText(text) : kind === 'react' ? (REACTS.includes(text) ? text : '') : '';
    if (kind === 'message' && !x) return false;
    const now = Date.now();
    if (kind !== 'hello' && !noLimits && readyAt(sentLog[to], kind, now) > now) { onInfo(kind === 'visit' ? `You can visit ${f.name} again in ${Math.ceil((readyAt(sentLog[to], kind, now) - now) / 60000)} min.` : 'Wait a moment before sending that again.', 'error'); return false; }
    let target = null;
    if (kind === 'react') { target = (loadChats()[to] || []).find((l) => l.id === re && !l.me); if (!target) return false; }
    if (ident.outbox.length >= OUTBOX) { onInfo('Not connected to the friends server yet.', 'error'); return false; }
    const id = crypto.randomBytes(6).toString('hex');
    if (kind !== 'hello') note(sentLog, to, kind, now);
    const { h, c } = R.encrypt(book(to), me(), peerOf(f), Buffer.from(pad(JSON.stringify({ id, k: kind, x, re: target ? re : undefined }))));
    // kept until the relay confirms it: offline or on a connection that just died, it goes when we're back
    const o = { ref: id, to, h, c, at: now, tx: 0 };
    ident.outbox.push(o);
    save();
    transmit(o);
    if (target) { target.rx = { ...target.rx, me: x || undefined }; saveChats(); emit(); }
    else if (kind !== 'hello') { addLine(to, { id, me: true, k: kind, x, at: Date.now(), st: 'sending' }); emit(); }
    return id;
  }
  const local = (fn) => (id, ...a) => { try { identity(); } catch (e) { return onInfo(e.message, 'error'); } fn(String(id), ...a); save(); emit(); };

  return {
    start, stop, send,
    state: view,
    wake: () => { if (!stopped) reconnect(); },   // back from sleep: the old connection is probably dead
    // bring the account back to this computer (it moved elsewhere)
    takeOver() { identity(); ident.moved = false; ident.id = null; save(); start(); },
    add: (code) => sendRaw({ t: 'add', code: String(code || '').trim().toUpperCase().replace(/^.*[/?=]/, '').replace(/^(?!CAPY-)/, 'CAPY-') }),
    accept: (id) => sendRaw({ t: 'accept', id }),
    decline: (id) => sendRaw({ t: 'decline', id }),
    remove: (id) => sendRaw({ t: 'remove', id }),
    block: (id) => sendRaw({ t: 'block', id }),
    rename: (n) => sendRaw({ t: 'rename', name: n }),
    profile: (p) => sendRaw({ t: 'profile', name: p.name, look: p.look }),
    status: (st) => { status = st; if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'status', status: st })); },
    react: (to, re, x) => send(to, 'react', x, re),
    newCode: () => sendRaw({ t: 'newcode' }),
    // only on this computer: you compared safety codes; quiet a friend; clear a chat
    verify: local((id, yes) => { const f = state.friends.find((x) => x.id === id); if (yes && f && f.box) { ident.verified[id] = f.box; delete ident.changed[id]; } else delete ident.verified[id]; }),
    mute: local((id, on) => { if (on) ident.muted[id] = true; else delete ident.muted[id]; }),
    // their capybara may come over to yours (asked once, then remembered per friend)
    allowVisits: local((id, on) => { if (on) delete ident.novisits[id]; else ident.novisits[id] = true; }),   // allowed unless turned off
    clear: local((id) => { if (loadChats()[id]) { delete chats[id]; saveChats(); } }),
    deleteAccount: () => (connected() ? sendRaw({ t: 'delete' }) : false),
    forget: () => wipe(),
  };
}

module.exports = { create, RELAY, safetyCode, KINDS, REACTS, LIMITS, readyAt };
