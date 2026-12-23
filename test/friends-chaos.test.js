// The chat when things go wrong: a laptop that sleeps with its connection still "open", a delivery that comes twice,
// a burst that waited while offline, both sides starting at once, a restart with messages not yet sent, the keychain
// locked after an update, a disk that refuses writes (Windows virus scanners), and a long random soak. Every message
// must arrive exactly once, in both histories, and nothing may ever fail to open.
//   bash test/friends.sh test/friends-chaos.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../friends');

// connections we can kill without closing them (what sleep does): frames stop both ways, nobody is told
const socks = [];
const RealWS = globalThis.WebSocket;
globalThis.WebSocket = class extends RealWS {
  constructor(...a) { super(...a); this.dead = false; this.dropAcks = false; socks.push(this); }
  get onmessage() { return super.onmessage; }
  set onmessage(fn) { super.onmessage = fn && ((e) => { if (!this.dead) fn(e); }); }
  send(d) { if (this.dead) return; if (this.dropAcks && String(d).includes('"t":"ack"')) return; super.send(d); }
};
const sockOf = (d) => socks.filter((w) => w.url.includes(encodeURIComponent(d.state.me.id))).at(-1);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(50)) if (fn()) return;
  throw new Error('timed out waiting for: ' + what);
}
// a vault like the keychain's: what it seals can't be read without it
const V = { seal: (b) => Buffer.concat([Buffer.from('V1'), Buffer.from(b.toString('base64'))]), open: (b) => { if (b.subarray(0, 2).toString() !== 'V1') throw new Error('not sealed'); return Buffer.from(b.subarray(2).toString(), 'base64'); } };
function device(label, opts = {}) {
  const dir = opts.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'capy-chaos-' + label + '-'));
  const d = { label, dir, key: 'DEV-chaos-' + label + '-' + process.pid, state: null, events: [], infos: [] };
  d.make = (vault = opts.vault) => { d.api = create({
    dir, vault, name: () => label, noLimits: !opts.limits, license: () => ({ key: d.key, instanceId: 'dev' }),
    onState: (s) => { d.state = s; }, onEvent: (e) => d.events.push(e), onInfo: (m, kind) => d.infos.push(kind + ': ' + m),
  }); };
  d.make(opts.vault);
  return d;
}
async function pair(a, b) {
  a.api.start(); b.api.start();
  await until(() => a.state?.connected && b.state?.connected, a.label + ' and ' + b.label + ' connected');
  a.api.add(b.state.me.code);
  await until(() => b.state.requests.length === 1, 'request');
  b.api.accept(b.state.requests[0].id);
  await until(() => a.state.friends[0]?.ready && b.state.friends[0]?.ready, 'friends');
}
const msgs = (d, other) => (d.state.chats[other.state.me.id] || []).filter((l) => l.k === 'message');
const neverUnopened = (...ds) => ds.forEach((d) => assert(!d.infos.some((i) => /couldn't be opened/.test(i)), d.label + ': ' + d.infos.filter((i) => /opened/.test(i)).join(', ')));
// both histories hold the same messages, each exactly once, mine on one side = theirs on the other
function sameHistory(a, b) {
  const ida = (d, me) => msgs(d, d === a ? b : a).filter((l) => l.me === me).map((l) => l.id);
  for (const [x, y] of [[a, b], [b, a]]) {
    const sent = ida(x, true), got = ida(y, false);
    assert.equal(new Set(got).size, got.length, y.label + ' has a message twice');
    assert.deepEqual([...got].sort(), [...sent].sort(), `${x.label} -> ${y.label}: sent ${sent.length}, arrived ${got.length}`);
  }
}

(async () => {
  // 1. a burst that waited while offline: 12 messages, the receiver's cooldowns on. Before, all but the first were dropped
  const A = device('Ana'), B = device('Ben', { limits: true, vault: V });
  await pair(A, B);
  const aId = A.state.me.id, bId = B.state.me.id;
  B.api.stop();
  await until(() => !A.state.friends[0].online, 'Ben offline');
  for (let i = 0; i < 12; i++) { A.api.send(bId, 'message', 'offline ' + i); await wait(1050); }   // as fast as a person may
  await until(() => msgs(A, B).filter((l) => l.st === 'waiting').length === 12, 'all 12 queued on the relay');
  B.events.length = 0;
  B.api.start();
  await until(() => msgs(B, A).length === 12, 'all 12 in Ben\'s history');
  assert.deepEqual(msgs(B, A).map((l) => l.x), [...Array(12)].map((_, i) => 'offline ' + i), 'in the order they were sent');
  assert.equal(B.events.filter((e) => !e.quiet).length, 12, 'none taken for a flood: by the relay\'s clock they were a second apart, though they arrived together');
  console.log('ok burst while offline');

  // 2. a laptop asleep: its connection looks open to the relay, but nothing gets through either way
  sockOf(B).dead = true;
  for (let i = 0; i < 3; i++) { A.api.send(bId, 'message', 'asleep ' + i); await wait(150); }
  await until(() => msgs(A, B).filter((l) => /asleep/.test(l.x) && l.st === 'sent').length === 3, 'the relay took them (Ben still looks online)');
  B.api.send(aId, 'message', 'typed while asleep');
  await wait(1500);
  assert.equal(msgs(B, A).filter((l) => !l.me && /asleep/.test(l.x)).length, 0, 'nothing reached the sleeping laptop');
  B.api.wake();   // the lid opens
  await until(() => msgs(B, A).filter((l) => !l.me && /asleep/.test(l.x)).length === 3, 'all three arrive after waking');
  await until(() => msgs(A, B).some((l) => l.x === 'typed while asleep'), 'and what Ben typed asleep reaches Ana');
  console.log('ok asleep, then awake');

  // 3. it dies without anyone calling wake: the heartbeat notices (no answer to what was sent) and reconnects
  sockOf(A).dead = true;
  A.api.send(bId, 'message', 'into the void');
  await until(() => msgs(B, A).some((l) => l.x === 'into the void'), 'resent on a new connection by itself', 25000);
  await until(() => msgs(A, B).find((l) => l.x === 'into the void').st === 'sent', 'and marked sent');
  console.log('ok dead connection noticed');

  // 4. delivered twice: Ben's "got it" is lost, so the relay hands it over again on the next connection
  sockOf(B).dropAcks = true;
  A.api.send(bId, 'message', 'twice?');
  await until(() => msgs(B, A).some((l) => l.x === 'twice?'), 'arrives');
  B.api.wake();
  await until(() => B.state.connected, 'reconnected');
  await wait(1500);
  assert.equal(msgs(B, A).filter((l) => l.x === 'twice?').length, 1, 'once in the history');
  assert.equal(B.events.filter((e) => e.text === 'twice?').length, 1, 'one notification');
  neverUnopened(A, B);
  console.log('ok delivered twice, opened once');

  // 5. a restart with messages not sent yet (offline): they go when the app is back
  A.api.stop();
  A.api.send(bId, 'message', 'sent while offline, before a restart');
  assert.equal(msgs(A, B).at(-1).st, 'sending');
  A.make(); A.api.start();
  await until(() => msgs(B, A).some((l) => l.x === 'sent while offline, before a restart'), 'delivered after the restart');
  await until(() => msgs(A, B).at(-1).st === 'sent', 'marked sent after the restart');
  console.log('ok outbox survives a restart');

  // 6. the keychain hasn't let this copy in yet (after an update): nothing is replaced, it works once allowed
  B.api.stop();
  const files = ['friends-keys.bin', 'friends-chats.bin'].map((f) => path.join(B.dir, f)), before = files.map((f) => fs.readFileSync(f));
  B.make({ seal: () => { throw new Error('locked'); }, open: () => { throw new Error('locked'); } });
  B.api.start();
  await until(() => B.infos.some((i) => /couldn't be unlocked/.test(i)), 'says it\'s locked');
  assert(B.api.state().locked && !B.api.state().connected, 'shown as locked, not connected');
  await wait(500);
  assert(files.every((f, i) => fs.readFileSync(f).equals(before[i])), 'keys and chats untouched');
  B.api.stop(); B.make(); B.api.start();
  await until(() => B.state?.connected, 'unlocked: back');
  assert.equal(B.state.me.id, bId, 'same account');
  assert(msgs(B, A).some((l) => l.x === 'offline 0'), 'same history');
  A.api.send(bId, 'message', 'after the keychain');
  await until(() => msgs(B, A).some((l) => l.x === 'after the keychain'), 'same keys still open messages');
  console.log('ok keychain locked: nothing lost');

  // 7. both send their very first message at the same moment (two sessions start at once)
  const C = device('Cy'), D = device('Di');
  await pair(C, D);
  const cId = C.state.me.id, dId = D.state.me.id;
  C.api.send(dId, 'message', 'first from Cy'); D.api.send(cId, 'message', 'first from Di');
  await until(() => msgs(C, D).length === 2 && msgs(D, C).length === 2, 'both first messages open');
  for (let i = 0; i < 15; i++) { C.api.send(dId, 'message', 'c' + i); D.api.send(cId, 'message', 'd' + i); await wait(120); }
  await until(() => msgs(C, D).length === 32 && msgs(D, C).length === 32, 'thirty more, both ways at once');
  sameHistory(C, D);
  neverUnopened(C, D);
  console.log('ok both starting at once');

  // 8. a disk that refuses writes now and then (Windows: a virus scanner holding the file)
  const realRename = fs.renameSync;
  let refused = 0;
  fs.renameSync = (a, b) => { if (Math.random() < 0.4) { refused++; throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); } return realRename(a, b); };
  for (let i = 0; i < 20; i++) { C.api.send(dId, 'message', 'disk ' + i); D.api.send(cId, 'message', 'disk back ' + i); await wait(100); }
  await until(() => msgs(D, C).filter((l) => /^disk \d/.test(l.x)).length === 20 && msgs(C, D).filter((l) => /disk back/.test(l.x)).length === 20, 'all through');
  fs.renameSync = realRename;
  assert(refused > 5, 'the disk refused some writes (' + refused + ')');
  await wait(5500);   // the next tick writes what was held back
  C.api.stop(); D.api.stop(); C.make(); D.make(); C.api.start(); D.api.start();
  await until(() => C.state?.connected && D.state?.connected, 'both restarted');
  C.api.send(dId, 'message', 'after the restart'); D.api.send(cId, 'message', 'me too');
  await until(() => msgs(D, C).some((l) => l.x === 'after the restart') && msgs(C, D).some((l) => l.x === 'me too'), 'keys on disk are the latest');
  sameHistory(C, D);
  neverUnopened(C, D);
  console.log('ok disk refusing writes (' + refused + ' times)');

  // 9. a flood from a modified app is still kept quiet: in the chat, nothing pops up
  const E = device('Ed'), F = device('Fi', { limits: true });
  await pair(E, F);
  for (let i = 0; i < 5; i++) E.api.send(F.state.me.id, 'poke');
  await until(() => F.events.filter((e) => e.kind === 'poke').length === 5, 'five pokes arrive');
  assert.equal(F.events.filter((e) => e.kind === 'poke' && !e.quiet).length, 1, 'only the first pops up');
  console.log('ok floods stay quiet');

  // 10. soak: both talk at random while connections die, wake, restart and drop acknowledgements
  const P = device('Po'), Q = device('Qi');
  await pair(P, Q);
  const ids = { [P.label]: () => Q.state.me.id, [Q.label]: () => P.state.me.id };
  const t0 = Date.now(), SOAK = Number(process.env.SOAK || 60000);
  let sent = 0, chaos = 0;
  while (Date.now() - t0 < SOAK) {
    const who = Math.random() < 0.5 ? P : Q, r = Math.random();
    if (r < 0.04 && who.state?.connected) { const w = sockOf(who); if (w) { w.dead = true; chaos++; } }
    else if (r < 0.07) { who.api.wake(); chaos++; }
    else if (r < 0.09 && who.state?.connected) { const w = sockOf(who); if (w) w.dropAcks = true; chaos++; }
    else if (r < 0.10) { who.api.stop(); who.make(); who.api.start(); chaos++; }
    else if (who.state?.friends?.[0] && Date.now() - (who.last || 0) > 1500) { if (who.api.send(ids[who.label](), 'message', who.label + ' ' + sent)) { sent++; who.last = Date.now(); } }   // the relay's 40 a minute
    await wait(80 + Math.random() * 200);
  }
  for (const d of [P, Q]) { const w = sockOf(d); if (w && w.dead) d.api.wake(); }
  await until(() => { try { sameHistory(P, Q); return [P, Q].every((d) => msgs(d, d === P ? Q : P).every((l) => !l.me || ['sent', 'waiting'].includes(l.st))); } catch (e) { return false; } }, 'everything delivered after the soak', 40000).catch((e) => { try { sameHistory(P, Q); } catch (x) { console.log(x.message); } for (const d of [P, Q]) console.log(d.label, 'connected', d.state.connected, 'unsent', msgs(d, d === P ? Q : P).filter((l) => l.me && !['sent', 'waiting'].includes(l.st)).map((l) => l.x + ':' + l.st).join(' '), d.infos.slice(-5)); throw e; });
  sameHistory(P, Q);
  neverUnopened(P, Q);
  console.log(`ok soak: ${sent} messages, ${chaos} connection failures, all delivered once`);

  console.log('friends chaos tests OK');
  process.exit(0);
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
