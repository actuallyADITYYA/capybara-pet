// Two different computers chat (a Mac here, Windows on GitHub Actions): the real friends code inside Electron, with
// the system keychain sealing keys and chats (Keychain on the Mac, DPAPI on Windows). They follow the same script,
// keeping in step through the chat itself: live both ways, each side offline in turn (and restarted), each side's
// laptop "asleep" with its connection dead, every action, a reaction, then both compare what arrived.
//   CAPY_RELAY=<url> npx electron test/friends-remote.js mac              (prints its friend code, waits)
//   CAPY_RELAY=<url> npx electron test/friends-remote.js win <mac's code>
const { app, safeStorage } = require('electron');
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const [role, code] = process.argv.slice(-2).includes('mac') ? ['mac'] : process.argv.slice(-2);
const other = role === 'mac' ? 'win' : 'mac';
const socks = [];
const RealWS = globalThis.WebSocket;
globalThis.WebSocket = class extends RealWS {
  constructor(...a) { super(...a); this.dead = false; socks.push(this); }
  get onmessage() { return super.onmessage; }
  set onmessage(fn) { super.onmessage = fn && ((e) => { if (!this.dead) fn(e); }); }
  send(d) { if (!this.dead) super.send(d); }
};
const log = (...a) => console.log(`[${role} ${new Date().toISOString().slice(11, 19)}]`, ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 120000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(100)) if (fn()) return;
  throw new Error('timed out: ' + what);
}

app.whenReady().then(async () => {
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('no system keychain');
    const vault = { seal: (b) => safeStorage.encryptString(b.toString('base64')), open: (b) => Buffer.from(safeStorage.decryptString(b), 'base64') };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-remote-' + role + '-'));
    const { create } = require('../friends');
    const d = { state: null, events: [], infos: [] };
    const key = 'DEV-remote-' + role + '-' + crypto.randomBytes(4).toString('hex');
    const make = () => { d.api = create({ dir, vault, name: () => (role === 'mac' ? 'Mac' : 'Windows'), noLimits: false,
      license: () => ({ key, instanceId: 'dev' }),
      onState: (s) => { d.state = s; }, onEvent: (e) => d.events.push(e), onInfo: (m, k) => { d.infos.push(k + ': ' + m); log('info', k, m); } }); };
    make(); d.api.start();
    await until(() => d.state && d.state.connected, 'connected to ' + process.env.CAPY_RELAY);
    log('connected, code', d.state.me.code, 'on', process.platform, os.release());
    if (role === 'win') d.api.add(code);
    else { await until(() => d.state.requests.length, 'a friend request from Windows', 900000); d.api.accept(d.state.requests[0].id); }
    await until(() => d.state.friends[0] && d.state.friends[0].ready && d.state.friends[0].online, 'friends, and online');
    const them = () => d.state.friends[0].id;
    const lines = () => d.state.chats[them()] || [];
    const got = (re) => lines().filter((l) => !l.me && l.k === 'message' && re.test(l.x));
    // as fast as a person may: one message a second
    let last = 0;
    const say = async (t) => {   // as fast as the cooldowns allow (one a second, 15 a minute), like a person typing a lot
      await wait(Math.max(0, last + 1100 - Date.now()));
      for (let i = 0; ; i++) {
        const c = (d.state.friends[0].cool || {}).message;
        if (c && c.at > Date.now()) { await wait(c.at - Date.now() + 50); continue; }
        if (d.api.send(them(), 'message', t)) break;
        if (i > 60) throw new Error('could not send ' + t);
        await wait(1000);
      }
      last = Date.now();
    };
    const step = async (name) => { await say(`${role} at ${name}`); await until(() => got(new RegExp(`^${other} at ${name}$`)).length, `${other} at ${name}`); log('step', name); };
    const restart = () => { d.api.stop(); make(); d.api.start(); return until(() => d.state && d.state.connected, 'back after a restart'); };
    log('friends with', d.state.friends[0].name, 'safety', d.state.friends[0].safety);

    // 1. live, both ways at once
    await step('start');
    for (let i = 0; i < 10; i++) await say(`${role} live ${i}`);
    await until(() => got(new RegExp(`^${other} live \\d$`)).length === 10, 'ten live messages');
    // 2. each side offline in turn, then restarted (keys and chats read back through the keychain)
    for (const away of ['win', 'mac']) {
      await step('offline-' + away);
      if (role === away) {
        await wait(1500); d.api.stop(); log('offline');
        await wait(20000);
        await restart();
        await until(() => got(new RegExp(`^${other} while ${away} away \\d$`)).length === 6, 'six that waited');
      } else {
        await until(() => !d.state.friends[0].online, away + ' offline');
        for (let i = 0; i < 6; i++) await say(`${role} while ${away} away ${i}`);
      }
    }
    // 3. each side asleep: its connection dead, nobody told; it wakes and gets everything, what it typed goes too
    for (const sleeper of ['win', 'mac']) {
      await step('sleep-' + sleeper);
      if (role === sleeper) {
        await wait(1500); socks.at(-1).dead = true; log('asleep');
        await wait(4000);
        await say(`${role} typed asleep`);
        await wait(6000);
        d.api.wake(); log('awake');
        await until(() => got(new RegExp(`^${other} to ${sleeper} asleep \\d$`)).length === 3, 'three sent while asleep');
      } else {
        await wait(3000);
        for (let i = 0; i < 3; i++) await say(`${role} to ${sleeper} asleep ${i}`);
        await until(() => got(new RegExp(`^${other} typed asleep$`)).length === 1, 'what the sleeper typed');
      }
    }
    // 4. every action, and a reaction on their first message
    await step('actions');
    for (const k of ['wave', 'poke', 'hearts', 'snack']) { if (!d.api.send(them(), k)) throw new Error('could not send ' + k); await wait(1200); }
    const first = got(new RegExp(`^${other} live 0$`))[0];
    d.api.react(them(), first.id, 'heart');
    await until(() => ['wave', 'poke', 'hearts', 'snack'].every((k) => d.events.some((e) => e.kind === k && !e.quiet)), 'their four actions, each shown');
    await until(() => (lines().find((l) => l.me && l.x === `${role} live 0`).rx || {}).them === 'heart', 'their heart on my first message');
    // 5. compare: each says what it sent (how many, and a hash of their ids); the other waits until exactly that arrived
    await step('compare');
    const sum = (ids) => crypto.createHash('sha256').update([...ids].sort().join(',')).digest('hex').slice(0, 12);
    const sentIds = lines().filter((l) => l.me && l.k === 'message').map((l) => l.id), gotIds = () => got(/^(?!.* summary )/).map((l) => l.id);
    await say(`${role} summary ${sentIds.length} ${sum(sentIds)}`);
    await until(() => got(new RegExp(`^${other} summary `)).length, 'their summary');
    const [n, h] = got(new RegExp(`^${other} summary `))[0].x.split(' ').slice(2);
    await until(() => gotIds().length >= Number(n), `all ${n} of theirs`, 60000).catch(() => {});
    if (gotIds().length !== Number(n) || sum(gotIds()) !== h) throw new Error(`got ${gotIds().length} of their ${n} messages (${sum(gotIds())} vs ${h})`);
    if (new Set(gotIds()).size !== gotIds().length) throw new Error('a message arrived twice');
    if (d.infos.some((i) => /couldn't be opened/.test(i))) throw new Error('a message failed to open');
    await wait(2000);
    const stuck = lines().filter((l) => l.me && !['sent', 'waiting'].includes(l.st));
    if (stuck.length) throw new Error('never left: ' + stuck.map((l) => l.x + ' ' + l.st));
    const before = sentIds, theirs = gotIds();
    log(`PASS ${role} (${process.platform}): sent ${before.length}, received ${theirs.length}, each exactly once, in order: ${JSON.stringify(got(/live/).map((l) => l.x)) === JSON.stringify([...Array(10)].map((_, i) => other + ' live ' + i))}; actions and a reaction both ways`);
    await wait(3000);
  } catch (e) { log('FAIL', e.message); process.exitCode = 1; }
  app.exit(process.exitCode || 0);
});
