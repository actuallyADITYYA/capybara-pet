// Two devices talking through a real relay.   bash test/friends.sh   (starts a local relay, then runs this)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../friends');

// every frame the relay sends, to prove it never carries what friends write to each other
const frames = [];
const RealWS = globalThis.WebSocket;
globalThis.WebSocket = class extends RealWS {
  constructor(...a) { super(...a); this.addEventListener('message', (e) => frames.push(String(e.data))); }
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(50)) if (fn()) return;
  throw new Error('timed out waiting for: ' + what);
}

function device(label, key = 'DEV-' + label, limits = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-friend-' + label + '-'));
  const d = { label, dir, key, state: null, events: [], infos: [] };
  d.make = () => { d.api = create({
    dir, name: () => label, noLimits: !limits, license: () => ({ key, instanceId: 'dev' }),
    onState: (s) => { d.state = s; }, onEvent: (e) => d.events.push(e), onInfo: (m, kind) => d.infos.push(kind + ': ' + m),
  }); };
  d.make();
  return d;
}

(async () => {
  const A = device('Ada'), B = device('Bo');
  A.api.start(); B.api.start();
  await until(() => A.state?.connected && B.state?.connected, 'both connected');
  assert(/^CAPY-[2-9A-Z]{6}$/.test(A.state.me.code), 'friend code format');
  assert.notEqual(A.state.me.code, B.state.me.code);

  // request + accept
  A.api.add(B.state.me.code.toLowerCase());
  await until(() => B.state.requests.length === 1, 'B sees the request');
  assert.equal(B.state.requests[0].name, 'Ada');
  assert.equal(A.state.sent.length, 1, 'A sees it as sent');
  A.api.add('CAPY-ZZZZZZ');
  await until(() => A.infos.some((i) => /not found/.test(i)), 'unknown code is refused');
  B.api.accept(B.state.requests[0].id);
  await until(() => A.state.friends.length === 1 && B.state.friends.length === 1, 'both are friends');
  assert(A.state.friends[0].online && B.state.friends[0].online, 'both shown online');
  const aId = A.state.me.id, bId = B.state.me.id;

  // live actions and a message
  A.api.send(bId, 'wave');
  await until(() => B.events.some((e) => e.kind === 'wave'), 'wave arrives');
  assert.equal(B.events[0].from.name, 'Ada');
  B.api.send(aId, 'message', '  hi from Bo <3 \u0007 ');
  await until(() => A.events.some((e) => e.kind === 'message'), 'message arrives');
  assert.equal(A.events.find((e) => e.kind === 'message').text, 'hi from Bo <3', 'text trimmed, control chars removed');
  assert.equal(A.api.send(bId, 'dance'), false, 'unknown actions are not sent');

  // chats are kept, both sides; sent ones are marked sent; reactions land on the right message
  await until(() => (B.state.chats[aId] || []).some((l) => l.me && l.k === 'message' && l.st === 'sent'), 'B\'s message marked sent');
  assert.deepEqual(A.state.chats[bId].map((l) => [l.me, l.k, l.x]), [[true, 'wave', ''], [false, 'message', 'hi from Bo <3']], 'A\'s chat with B, in order');
  const hiId = A.state.chats[bId][1].id;
  assert.ok(A.api.react(bId, hiId, 'heart'));
  await until(() => (B.state.chats[aId].find((l) => l.id === hiId).rx || {}).them === 'heart', 'B sees A\'s heart on that message');
  assert.equal(A.state.chats[bId][1].rx.me, 'heart');
  assert.ok(A.api.react(bId, hiId, 'skull'), 'an unknown reaction clears it');
  await until(() => !(B.state.chats[aId].find((l) => l.id === hiId).rx || {}).them, 'reaction cleared');
  assert.equal(A.api.react(bId, 'nosuchid', 'heart'), false, 'only messages that exist can be reacted to');
  // every sealed message is padded: a wave and an 80-character message look the same size on the wire
  const sizes = () => frames.filter((f) => f.includes('"t":"event"')).map((f) => JSON.parse(f).c.length);
  const before = sizes().length;
  A.api.send(bId, 'poke'); A.api.send(bId, 'message', 'x'.repeat(80));
  await until(() => sizes().length >= before + 0 && B.events.filter((e) => e.kind === 'poke' || (e.kind === 'message' && e.text.length === 80)).length === 2, 'both arrive');
  B.api.send(aId, 'poke'); B.api.send(aId, 'message', 'y'.repeat(80));
  await until(() => sizes().length >= before + 2, 'A got both');
  const [s1, s2] = sizes().slice(-2);
  assert.equal(s1, s2, 'same size on the wire');
  await wait(3100);
  // a message too long is cut to 80 characters
  B.api.send(aId, 'message', 'z'.repeat(200));
  await until(() => A.events.some((e) => e.text === 'z'.repeat(80)), 'long message cut to 80');

  await wait(3100);   // (a person can't send this fast; the server allows 10 in 3 s)
  // end to end: the relay never sees what was said, and both sides read the same safety code
  assert(frames.length > 10 && !frames.some((f) => f.includes('hi from Bo') || f.includes('"wave"')), 'no plaintext ever passes through the relay');
  assert(/^\d{4}( \d{4}){4}$/.test(A.state.friends[0].safety), 'safety code format');
  assert.equal(A.state.friends[0].safety, B.state.friends[0].safety, 'both see the same safety code');

  // status and the whole capybara reach the friend
  A.api.status('coding');
  await until(() => B.state.friends[0].status === 'coding', 'B sees A coding');
  A.api.status('nonsense');
  await until(() => B.state.friends[0].status === 'available', 'unknown status falls back to available');
  A.api.profile({ look: { v: 1, fur: '#C9A06B', blush: '#D9A0D0', pattern: 'freckles', acc: 'duckling' } });
  await until(() => B.state.friends[0].look.pattern === 'freckles', 'B sees A\'s capybara');
  assert.deepEqual(B.state.friends[0].look, { v: 1, fur: '#c9a06b', blush: '#d9a0d0', pattern: 'freckles', acc: 'duckling' }, 'exactly A\'s look, accessory included');
  A.api.profile({ look: { v: 1, fur: '#c9a06b', blush: '#d9a0d0', pattern: 'freckles', acc: '<script>' } });
  await until(() => B.state.friends[0].look.acc === 'carrot', 'an unknown accessory becomes the carrot');
  A.api.profile({ look: { fur: 'red;background:url(x)', blush: '#ffffff', pattern: 'stripes' } });
  await wait(300);
  assert.equal(B.state.friends[0].look.fur, '#c9a06b', 'junk looks are ignored');

  // appear offline: friends see offline (with when), messages still arrive
  A.api.status('invisible');
  await until(() => B.state.friends[0].online === false && B.state.friends[0].seen > 0, 'B sees A offline, last seen now');
  B.events.length = 0;
  B.api.send(aId, 'wave');
  await until(() => A.events.some((e) => e.kind === 'wave' && e.from.id === bId), 'an invisible friend still gets waves');
  A.api.send(bId, 'snack');
  await until(() => B.events.some((e) => e.kind === 'snack'), 'and can still send');
  A.api.status('available');
  await until(() => B.state.friends[0].online === true, 'visible again');

  // presence + offline queue
  B.api.stop();
  await until(() => A.state.friends[0].online === false && A.state.friends[0].seen > Date.now() - 5000, 'A sees B go offline, last seen just now');
  A.api.send(bId, 'poke');
  A.api.send(bId, 'message', 'while you were away');
  await wait(300);
  B.events.length = 0;
  B.api.start();
  await until(() => B.events.length === 2, 'queued poke + message delivered on reconnect');
  assert.deepEqual(B.events.map((e) => e.kind), ['poke', 'message']);
  assert(B.events.every((e) => e.late === true), 'marked late: they waited while B was offline (no clocks involved)');
  await until(() => A.state.friends[0].online === true, 'A sees B back online');

  // same identity on restart: same code, still friends
  const code = B.state.me.code;
  B.api.stop(); B.api = create({ dir: B.dir, name: () => 'Bo', license: () => ({ key: 'DEV-Bo', instanceId: 'dev' }), onState: (s) => { B.state = s; }, onEvent: (e) => B.events.push(e), onInfo: () => {} });
  B.api.start();
  await until(() => B.state?.connected, 'B reconnects from saved identity');
  assert.equal(B.state.me.code, code, 'friend code survives a restart');
  assert.equal(B.state.friends.length, 1, 'friendship survives a restart');

  // one account per licence, on one computer: a new computer with Bo's licence takes over Bo's account
  const D = device('Bo-new-mac', B.key);
  D.api.start();
  await until(() => D.state?.connected, 'new computer signs in');
  assert.equal(D.state.me.code, code, 'same friend code on the new computer');
  assert.equal(D.state.friends.length, 1, 'same friends on the new computer');
  await until(() => B.state.moved && !B.state.connected, 'the old computer is told and signed out');
  await until(() => A.infos.some((i) => /moved to another computer/.test(i)), 'A is told Bo\'s key changed');
  await until(() => A.state.friends[0].safety === D.state.friends[0].safety, 'new safety code matches on both sides');
  D.events.length = 0;
  A.api.send(bId, 'message', 'welcome to the new mac');
  await until(() => D.events.some((e) => e.text === 'welcome to the new mac'), 'messages reach the new computer, still encrypted').catch((e) => { console.log('DBG A', A.infos.slice(-4), 'D', D.infos.slice(-4), D.events.slice(-3)); throw e; });
  B.make(); B.api.start();
  await wait(1200);
  assert(B.state.moved && !B.state.connected, 'the old computer stays signed out after a restart (no tug of war)');
  B.api.takeOver();
  await until(() => B.state.connected && B.state.me.code === code, 'and can bring the account back when asked');
  await until(() => D.state.moved && !D.state.connected, 'which signs the new computer out');
  D.api.stop();

  // only on this computer: verified, muted, a chat cleared
  A.api.verify(bId, true);
  assert.equal(A.state.friends[0].verified, true, 'A marked Bo verified');
  assert.equal(A.state.friends[0].changed, false);
  A.api.mute(bId, true);
  A.events.length = 0;
  D.api.stop(); B.api.send(aId, 'wave');
  await until(() => A.events.some((e) => e.kind === 'wave' && e.muted), 'a muted friend\'s wave still arrives, marked muted');
  A.api.mute(bId, false);
  assert.equal(A.state.friends[0].muted, false);
  A.api.clear(bId);
  assert.equal(A.state.chats[bId], undefined, 'chat cleared');
  // chats survive a restart, still readable, and everything on disk is sealed by the vault
  B.api.send(aId, 'message', 'kept on disk');
  await until(() => (A.state.chats[bId] || []).some((l) => l.x === 'kept on disk'), 'A has it');
  A.api.stop();
  const V = { seal: (b) => Buffer.concat([Buffer.from('V1'), Buffer.from(b.toString('base64'))]), open: (b) => { if (b.subarray(0, 2).toString() !== 'V1') throw new Error('not sealed'); return Buffer.from(b.subarray(2).toString(), 'base64'); } };
  const mk = (vault) => create({ dir: A.dir, vault, name: () => 'Ada', license: () => ({ key: A.key, instanceId: 'dev' }), onState: (st) => { A.state = st; }, onEvent: (e) => A.events.push(e), onInfo: (m, kind) => A.infos.push(kind + ': ' + m) });
  A.api = mk(); A.api.start();
  await until(() => A.state.connected && (A.state.chats[bId] || []).some((l) => l.x === 'kept on disk'), 'chat back after a restart');
  B.api.send(aId, 'message', 'still talking');
  await until(() => A.events.some((e) => e.text === 'still talking'), 'and the keys still work');

  // cooldowns, in the app: the same action again too soon is refused, and the friend sees it cooling down
  const L1 = device('Lim1', 'DEV-Lim1', true), L2 = device('Lim2', 'DEV-Lim2', true);
  L1.api.start(); L2.api.start();
  await until(() => L1.state?.connected && L2.state?.connected, 'limit pair connected');
  L1.api.add(L2.state.me.code);
  await until(() => L2.state.requests.length === 1, 'limit pair request');
  L2.api.accept(L2.state.requests[0].id);
  await until(() => L1.state.friends.length === 1 && L1.state.friends[0].ready, 'limit pair friends');
  const l2 = L2.state.me.id;
  assert.equal(L1.state.friends[0].visits, true, 'visits are allowed unless turned off');
  assert.ok(L1.api.send(l2, 'hearts'));
  assert.equal(L1.api.send(l2, 'hearts'), false, 'hearts again at once: refused');
  assert(L1.infos.some((i) => /Wait a moment/.test(i)));
  assert(L1.state.friends[0].cool.hearts && L1.state.friends[0].cool.hearts.at > Date.now(), 'hearts show as cooling down');
  assert.ok(L1.api.send(l2, 'wave'), 'a different action is fine');
  assert.ok(L1.api.send(l2, 'message', 'one'));
  assert.equal(L1.api.send(l2, 'message', 'two'), false, 'messages: one a second');
  await wait(1100);
  assert.ok(L1.api.send(l2, 'message', 'two'), 'a second later it goes');
  assert.ok(L1.api.send(l2, 'visit'));
  assert.equal(L1.api.send(l2, 'visit'), false, 'visits: once every 10 minutes');
  assert(L1.infos.some((i) => /visit .* again in 10 min/.test(i)), 'says when');
  await until(() => L2.events.filter((e) => e.kind === 'message').length === 2, 'both messages arrive');
  // and on the server: a modified app that skips the app's cooldowns is stopped (10 in 3 s to one friend)
  const lk = JSON.parse(fs.readFileSync(path.join(L1.dir, 'friends-keys.bin'), 'utf8'));
  const raw = new RealWS(process.env.CAPY_RELAY.replace(/^http/, 'ws') + '/connect?id=' + encodeURIComponent(lk.id));
  const said = [];
  raw.onmessage = (e) => { const m = JSON.parse(e.data); said.push(m); if (m.t === 'challenge') raw.send(JSON.stringify({ t: 'auth', sig: require('crypto').sign(null, Buffer.from(m.nonce), require('crypto').createPrivateKey(lk.priv)).toString('base64') })); };
  await until(() => said.some((m) => m.t === 'state'), 'raw socket signed in');
  const junk = { dh: Buffer.alloc(44, 7).toString('base64').slice(0, 60), pn: 0, n: 0 };
  for (let i = 0; i < 13; i++) raw.send(JSON.stringify({ t: 'send', to: l2, h: { ...junk, dh: lk.ik.pub }, c: 'A'.repeat(64), ref: 'r' + i }));
  await until(() => said.some((m) => m.t === 'error' && /Slow down/.test(m.error)), 'the server stops a burst');
  raw.close(); L1.api.stop(); L2.api.stop();

  // block: no more events, and a new request doesn't reach B
  B.events.length = 0;
  B.api.block(aId);
  await until(() => A.state.friends.length === 0 && B.state.friends.length === 0, 'block removes the friendship');
  A.api.send(bId, 'wave');
  A.api.add(code);
  await wait(500);
  assert.equal(B.events.length, 0, 'blocked friend cannot reach B');
  assert.equal(B.state.requests.length, 0, 'blocked friend cannot send a new request');

  // a forged identity can't log in as someone else
  const C = device('Eve');
  fs.writeFileSync(path.join(C.dir, 'friends-keys.bin'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(A.dir, 'friends-keys.bin'))), priv: require('crypto').generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  C.api.start();
  await wait(1500);
  assert(!C.state?.connected, "a device without A's private key is refused");
  C.api.stop();

  // a saved id the server has never heard of (another server, or its data reset): sign up again by itself
  const E = device('Fresh', 'DEV-Fresh');
  fs.writeFileSync(path.join(E.dir, 'friends-keys.bin'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(A.dir, 'friends-keys.bin'))), id: 'nosuchdevice00000000000', pins: {}, books: {} }));
  const kp = require('crypto').generateKeyPairSync('ed25519');
  const idj = JSON.parse(fs.readFileSync(path.join(E.dir, 'friends-keys.bin')));
  Object.assign(idj, { pub: kp.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: kp.privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  delete idj.spk; delete idj.spksig;   // a prekey signed by the new key
  fs.writeFileSync(path.join(E.dir, 'friends-keys.bin'), JSON.stringify(idj));
  E.make(); E.api.start();
  await until(() => E.state?.connected, 'an unknown id registers again instead of retrying forever');
  E.api.stop();

  // friend codes can't be guessed quickly
  const T = device('Tries');
  T.api.start();
  await until(() => T.state?.connected, 'T connected');
  for (let i = 0; i < 12; i++) T.api.add('CAPY-' + String(i).padStart(6, '2').replace(/[01]/g, '3'));
  await until(() => T.infos.some((i) => /Too many tries/.test(i)), 'adds are limited');
  // a new code: the old one stops working, and friends keep being friends
  const oldCode = A.state.me.code;
  A.api.newCode();
  await until(() => A.state.me.code !== oldCode, 'A has a new code');
  const U = device('Uma');
  U.api.start();
  await until(() => U.state?.connected, 'U connected');
  U.api.add(oldCode);
  await until(() => U.infos.some((i) => /not found/.test(i)), 'the old code finds nobody');
  // the first message to a friend who's offline still opens (it carries what's needed to start the keys)
  U.api.add(A.state.me.code);
  await until(() => A.state.requests.length === 1, 'A gets U\'s request');
  A.api.accept(A.state.requests[0].id);
  await until(() => U.state.friends.length === 1 && A.state.friends.some((f) => f.name === 'Uma'), 'A and U are friends');
  const uId = U.state.me.id;
  A.api.stop();   // A is offline when U writes for the first time (A sent too much just now to be the one writing)
  await until(() => U.state.friends[0].online === false, 'A offline');
  U.api.send(A.state.me ? A.state.me.id : aId, 'message', 'first ever');
  await until(() => (U.state.chats[aId] || []).some((l) => l.st === 'waiting'), 'shown as waiting until A is back');
  A.events.length = 0; A.api = mk(); A.api.start();
  await until(() => A.events.some((e) => e.text === 'first ever'), 'A opens the first message after coming online');
  // deleting the account removes it from the server and everything about it here
  U.api.deleteAccount();
  await until(() => !U.state.connected && U.state.me === null && U.infos.some((i) => /deleted/.test(i)), 'U is signed out, told why');
  await until(() => !A.state.friends.some((f) => f.id === uId), 'A no longer has U as a friend');
  assert(!fs.existsSync(path.join(U.dir, 'friends-keys.bin')) && !fs.existsSync(path.join(U.dir, 'friends-chats.bin')), 'U\'s keys and chats are gone from disk');
  assert.equal(A.state.chats[uId], undefined, 'and A\'s chat with U is gone too');
  T.api.stop();

  // keys from before the ratchet move into the vault with the same safety code, and the plain file goes
  const O = device('Old');
  const kx = require('crypto').generateKeyPairSync('x25519'), ke = require('crypto').generateKeyPairSync('ed25519');
  const oldBox = kx.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  fs.writeFileSync(path.join(O.dir, 'friends-identity.json'), JSON.stringify({ pub: ke.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: ke.privateKey.export({ type: 'pkcs8', format: 'pem' }), bpub: oldBox, bpriv: kx.privateKey.export({ type: 'pkcs8', format: 'pem' }), pins: {} }));
  O.api = create({ dir: O.dir, vault: V, name: () => 'Old', license: () => ({ key: O.key, instanceId: 'dev' }), onState: (st) => { O.state = st; }, onEvent: () => {}, onInfo: () => {} });
  O.api.state();
  assert(!fs.existsSync(path.join(O.dir, 'friends-identity.json')), 'plain key file removed');
  const sealed = fs.readFileSync(path.join(O.dir, 'friends-keys.bin'));
  assert(sealed.subarray(0, 2).toString() === 'V1' && !sealed.includes('PRIVATE'), 'keys on disk are sealed by the vault');
  assert.equal(V.open(sealed).toString().includes(oldBox), true, 'same encryption key as before');

  A.api.stop(); B.api.stop();
  for (const d of [A, B, C, D, E, T, U, O, L1, L2]) fs.rmSync(d.dir, { recursive: true, force: true });
  console.log('friends tests OK');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
