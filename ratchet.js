// Friends' end-to-end encryption: the Double Ratchet (Signal's published design: X25519, HKDF-SHA256, HMAC-SHA256,
// AES-256-GCM), started X3DH-style so the first message works while the friend is offline: it carries the sender's
// one-off key, combined with the friend's identity key and their signed prekey (which the relay hands out).
// Every message gets its own key and used keys are thrown away, so a key stolen later opens nothing older, and the
// keys heal by themselves once both sides have written again. A replayed message never opens twice.
// Pure: state goes in and comes out as plain JSON (friends.js keeps it, encrypted, on disk).
const crypto = require('crypto');

const INFO = 'capybara-pet/ratchet/v1';
const MAX_SKIP = 200;      // messages a chain may jump ahead (lost or out of order)
const MAX_KEPT = 400;      // skipped keys kept per session
const MAX_SESSIONS = 3;    // both sides starting at once makes two; the one that's answered wins
const MAX_EKS = 50;        // one-off keys already used, so an old first message can't be replayed

const der = (s) => Buffer.from(s, 'base64');
function keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return { pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') };
}
const dh = (priv, pub) => crypto.diffieHellman({
  privateKey: crypto.createPrivateKey({ key: der(priv), format: 'der', type: 'pkcs8' }),
  publicKey: crypto.createPublicKey({ key: der(pub), format: 'der', type: 'spki' }),
});
const hkdf = (ikm, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, n));
function kdfRK(rk, out) { const o = hkdf(out, der(rk), INFO + '/rk', 64); return [o.subarray(0, 32).toString('base64'), o.subarray(32).toString('base64')]; }
function kdfCK(ck) {
  const mac = (b) => crypto.createHmac('sha256', der(ck)).update(Buffer.from([b])).digest();
  return [mac(2).toString('base64'), mac(1)];   // next chain key, message key
}
function seal(mk, ad, pt) {
  const o = hkdf(mk, Buffer.alloc(32), INFO + '/mk', 44), c = crypto.createCipheriv('aes-256-gcm', o.subarray(0, 32), o.subarray(32));
  c.setAAD(Buffer.from(ad));
  return Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]).toString('base64');
}
function unseal(mk, ad, ct) {
  const o = hkdf(mk, Buffer.alloc(32), INFO + '/mk', 44), b = der(ct), d = crypto.createDecipheriv('aes-256-gcm', o.subarray(0, 32), o.subarray(32));
  d.setAAD(Buffer.from(ad));
  d.setAuthTag(b.subarray(b.length - 16));
  return Buffer.concat([d.update(b.subarray(0, b.length - 16)), d.final()]);
}
const adOf = (s, h) => s.ad + '|' + h.dh + '|' + h.pn + '|' + h.n;

// sessions: the starter (has the friend's keys, nothing from them yet) and the answerer (got a first message)
function startSession(me, peer) {
  const ek = keypair();
  const sk = hkdf(Buffer.concat([dh(me.ik.priv, peer.spk), dh(ek.priv, peer.ik), dh(ek.priv, peer.spk)]), Buffer.alloc(32), INFO + '/x3dh', 32).toString('base64');
  const dhs = keypair(), [rk, cks] = kdfRK(sk, dh(dhs.priv, peer.spk));
  return { ad: me.ik.pub + '>' + peer.ik, base: ek.pub, dhs, dhr: peer.spk, rk, cks, ckr: null, ns: 0, nr: 0, pn: 0, skipped: {}, first: { ek: ek.pub, spk: peer.spk } };
}
function answerSession(me, peer, h) {
  if (h.spk !== me.spk.pub) throw new Error('old prekey');
  const sk = hkdf(Buffer.concat([dh(me.spk.priv, peer.ik), dh(me.ik.priv, h.ek), dh(me.spk.priv, h.ek)]), Buffer.alloc(32), INFO + '/x3dh', 32).toString('base64');
  return { ad: peer.ik + '>' + me.ik.pub, base: h.ek, dhs: me.spk, dhr: null, rk: sk, cks: null, ckr: null, ns: 0, nr: 0, pn: 0, skipped: {}, first: null };
}

function encrypt(s, pt) {
  const [cks, mk] = kdfCK(s.cks);
  const h = { dh: s.dhs.pub, pn: s.pn, n: s.ns };
  s.cks = cks; s.ns++;
  if (s.first) Object.assign(h, s.first);   // until they answer, every message can start the session on their side
  return { h, c: seal(mk, adOf(s, h), Buffer.from(pt)) };
}
function skip(s, until) {
  if (!s.ckr) return;
  if (until - s.nr > MAX_SKIP) throw new Error('too far ahead');
  while (s.nr < until) {
    const [ck, mk] = kdfCK(s.ckr);
    s.skipped[s.dhr + ':' + s.nr] = mk.toString('base64');
    s.ckr = ck; s.nr++;
  }
  const keys = Object.keys(s.skipped);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_KEPT))) delete s.skipped[k];
}
function decrypt(s, h, c) {   // on a copy: a message that doesn't open changes nothing
  const t = structuredClone(s), key = h.dh + ':' + h.n;
  if (t.skipped[key]) { const mk = der(t.skipped[key]); delete t.skipped[key]; return [t, unseal(mk, adOf(t, h), c)]; }
  if (h.dh !== t.dhr) {
    skip(t, h.pn);
    t.pn = t.ns; t.ns = 0; t.nr = 0; t.dhr = h.dh;
    [t.rk, t.ckr] = kdfRK(t.rk, dh(t.dhs.priv, t.dhr));
    t.dhs = keypair();
    [t.rk, t.cks] = kdfRK(t.rk, dh(t.dhs.priv, t.dhr));
  }
  skip(t, h.n);
  const [ck, mk] = kdfCK(t.ckr);
  t.ckr = ck; t.nr++;
  const pt = unseal(mk, adOf(t, h), c);
  t.first = null;   // they answered: no need to send the starting keys any more
  return [t, pt];
}

// one friend's book of sessions. me = { ik: {pub, priv}, spk: {pub, priv} }, peer = { ik, spk } (public keys)
function send(book, me, peer, pt) {
  if (!book.sessions.length) book.sessions.unshift(startSession(me, peer));
  return encrypt(book.sessions[0], pt);
}
function receive(book, me, peer, h, c) {
  const tryOne = (s, i) => {
    const [t, pt] = decrypt(s, h, c);
    if (i >= 0) book.sessions.splice(i, 1);
    book.sessions.unshift(t);   // the session they're using is the one to answer on
    return pt;
  };
  if (h.ek) {
    const i = book.sessions.findIndex((s) => s.base === h.ek);
    if (i >= 0) return tryOne(book.sessions[i], i);
    if (book.eks.includes(h.ek)) throw new Error('replayed');
    const pt = tryOne(answerSession(me, peer, h), -1);
    book.eks = [...book.eks, h.ek].slice(-MAX_EKS);
    book.sessions = book.sessions.slice(0, MAX_SESSIONS);
    return pt;
  }
  for (let i = 0; i < book.sessions.length; i++) { try { return tryOne(book.sessions[i], i); } catch (e) { /* the next one */ } }
  throw new Error('no session opens it');
}
const newBook = () => ({ sessions: [], eks: [] });
// out of step with them (a message didn't open): a new session goes first, so the next message starts fresh keys on
// their side; the older ones stay, so messages already on the way still open
function restart(book, me, peer) { book.sessions = [startSession(me, peer), ...book.sessions].slice(0, MAX_SESSIONS); }

module.exports = { keypair, newBook, restart, encrypt: send, decrypt: receive };
