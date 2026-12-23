// The friends' encryption (ratchet.js): conversations in order and out of order, offline starts, both sides starting
// at once, replays, tampering, and state surviving a save.   node test/ratchet.test.js
const assert = require('assert');
const R = require('../ratchet');

let ids = 0;
const person = () => ({ id: ids++, me: { ik: R.keypair(), spk: R.keypair() }, books: {} });
const pub = (p) => ({ ik: p.me.ik.pub, spk: p.me.spk.pub });
const book = (p, other) => (p.books[other.id] = p.books[other.id] || R.newBook());
const wire = (m) => JSON.parse(JSON.stringify(m));   // what goes over the network
const send = (a, b, text) => wire(R.encrypt(book(a, b), a.me, pub(b), text));
const recv = (b, a, m) => R.decrypt(book(b, a), b.me, pub(a), m.h, m.c).toString();
const fails = (fn, what) => assert.throws(fn, undefined, what);

// a plain conversation, and the first messages carry the starting keys only until answered
let A = person(), B = person();
const m1 = send(A, B, 'hi'), m2 = send(A, B, 'you there?');
assert(m1.h.ek && m2.h.ek === m1.h.ek, 'first messages carry the one-off key');
assert.equal(recv(B, A, m1), 'hi');
assert.equal(recv(B, A, m2), 'you there?');
const r1 = send(B, A, 'yes');
assert(!r1.h.ek, 'the answer needs no starting keys');
assert.equal(recv(A, B, r1), 'yes');
assert(!send(A, B, 'ok').h.ek, 'once answered, the starter stops sending them');
assert(!JSON.stringify([m1, m2]).includes('you there?'), 'nothing readable on the wire');

// every message has its own key: the same text never looks the same
assert.notEqual(send(B, A, 'same').c, send(B, A, 'same').c);

// replays never open twice
fails(() => recv(B, A, m2), 'a replayed message');
fails(() => recv(B, A, m1), 'a replayed first message');

// tampering is caught, and a failed message changes nothing
const t = send(A, B, 'tamper me');
const bad = { ...t, c: Buffer.from(Buffer.from(t.c, 'base64').map((x, i) => (i === 3 ? x ^ 1 : x))).toString('base64') };
fails(() => recv(B, A, bad), 'a changed message');
fails(() => recv(B, A, { ...t, h: { ...t.h, n: t.h.n + 1 } }), 'a changed header');
assert.equal(recv(B, A, t), 'tamper me', 'the real one still opens after the bad ones');

// a long, shuffled conversation: every message opens exactly once, whatever the order
A = person(); B = person();
let seed = 7;
const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
const inflight = { ab: [], ba: [] }, got = { ab: new Set(), ba: new Set() };
let sentN = { ab: 0, ba: 0 };
assert.equal(recv(B, A, send(A, B, 'start')), 'start');
for (let i = 0; i < 1000; i++) {
  const dir = rnd(2) ? 'ab' : 'ba', [from, to] = dir === 'ab' ? [A, B] : [B, A];
  if (rnd(3) || !inflight[dir].length) inflight[dir].push(send(from, to, dir + (sentN[dir]++)));
  else {
    const m = inflight[dir].splice(rnd(inflight[dir].length), 1)[0];
    const text = recv(to, from, m);
    assert(!got[dir].has(text), 'opened twice: ' + text);
    got[dir].add(text);
  }
}
for (const dir of ['ab', 'ba']) for (const m of inflight[dir].splice(0)) got[dir].add(dir === 'ab' ? recv(B, A, m) : recv(A, B, m));
assert.equal(got.ab.size, sentN.ab, 'every message from A opened');
assert.equal(got.ba.size, sentN.ba, 'every message from B opened');

// a message far beyond what's possible is refused instead of spinning
A = person(); B = person();
assert.equal(recv(B, A, send(A, B, 'x')), 'x');
for (let i = 0; i < 250; i++) send(A, B, 'lost');
fails(() => recv(B, A, send(A, B, 'too far')), 'more than 200 skipped');

// both start at once (each sends before hearing from the other): they settle on one session
A = person(); B = person();
const a1 = send(A, B, 'from a'), b1 = send(B, A, 'from b');
assert.equal(recv(B, A, a1), 'from a');
assert.equal(recv(A, B, b1), 'from b');
for (let i = 0; i < 4; i++) {
  assert.equal(recv(B, A, send(A, B, 'a' + i)), 'a' + i);
  assert.equal(recv(A, B, send(B, A, 'b' + i)), 'b' + i);
}

// state survives being saved and loaded (it's what friends.js writes to disk)
const saved = JSON.parse(JSON.stringify(B.books));
B.books = saved;
assert.equal(recv(B, A, send(A, B, 'after a restart')), 'after a restart');

// someone with only the public keys can't read or forge
const Eve = person();
const m = send(A, B, 'secret');
fails(() => R.decrypt(R.newBook(), Eve.me, pub(A), m.h, m.c), 'Eve reads');
const forged = R.encrypt(R.newBook(), Eve.me, pub(B), 'I am A');
fails(() => recv(B, A, wire(forged)), 'Eve pretends to be A');

// out of step: B starts fresh keys (restart) but keeps the old session, so A's message already on its way still opens;
// once A has B's hello, both are on the new keys
{
  const X = person(), Y = person();
  assert.equal(recv(Y, X, send(X, Y, 'x1')), 'x1'); assert.equal(recv(X, Y, send(Y, X, 'y1')), 'y1');
  const flying = send(X, Y, 'on its way');
  R.restart(book(Y, X), Y.me, pub(X));
  const hello = send(Y, X, 'hello');
  assert.equal(recv(Y, X, flying), 'on its way', 'the one on its way still opens');
  assert.equal(recv(X, Y, hello), 'hello', 'the fresh start opens');
  assert.equal(recv(Y, X, send(X, Y, 'x2')), 'x2', 'and they carry on');
  assert.equal(recv(X, Y, send(Y, X, 'y2')), 'y2');
}

console.log('PASS ratchet: in order, 1000 shuffled, offline start, both start at once, replays, tampering, saves, a fresh start');
