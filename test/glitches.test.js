// The glitches of December 2026 that don't need the app's windows: Ask, the updater, now playing, the friends name.
// Every check runs.   node test/glitches.test.js
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-glitch-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let uncaught = null; process.on('uncaughtException', (e) => { uncaught = e; });

const checks = {
  'asking again before the first answer keeps the conversation straight': async () => {
    const bodies = [];
    const srv = http.createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      if (!b) { r.end('{}'); return; }
      bodies.push(JSON.parse(b).messages.filter((m) => m.role !== 'system').map((m) => [m.role, Array.isArray(m.content) ? m.content[0].text : m.content]));
      r.writeHead(200); if (bodies.length === 1) { r.write(':\n'); return; }   // the first never finishes
      r.end('data: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n'); }); }).listen(0);
    const A = require('../ask.js').create({ userData: dir, safeStorage: {}, send() {}, appRoot: dir, test: { bases: { ollama: 'http://127.0.0.1:' + srv.address().port } } });
    const q = (id, text) => A.ask({ id, text, provider: 'ollama', model: 'm' });
    const one = q('1', 'first'); await wait(150); await Promise.all([one, q('2', 'second')]); await q('3', 'third');
    srv.closeAllConnections(); srv.close();
    assert.deepEqual(bodies[2], [['user', 'second'], ['assistant', 'answer'], ['user', 'third']]);
  },
  'a download that can\'t be written fails quietly and can be tried again': async () => {
    const d = path.join(dir, 'up'), name = 'CapybaraPet-mac-arm64.dmg'; fs.mkdirSync(path.join(d, name + '.part'), { recursive: true });   // a folder in the way: writing fails, as on a full disk
    const data = Buffer.alloc(300000, 1), hash = require('crypto').createHash('sha256').update(data).digest('hex');
    const fetchImpl = async (u) => (u === 'rel' ? new Response(JSON.stringify({ tag_name: 'v9.0.0', assets: [{ name, browser_download_url: 'dmg' }, { name: 'SHA256SUMS.txt', browser_download_url: 'sums' }] })) : u === 'sums' ? new Response(`${hash}  ${name}\n`) : new Response(data));
    const U = require('../updater.js').create({ version: '1.0.0', releases: 'rel', dir: d, platform: 'darwin', arch: 'arm64', fetchImpl });
    uncaught = null; const r = await Promise.race([U.check(), wait(2500).then(() => 'stuck')]); await wait(50);
    assert.equal(uncaught, null, 'it would have crashed the app: ' + (uncaught && uncaught.message)); assert.equal(r.phase, 'failed');
    fs.rmSync(path.join(d, name + '.part'), { recursive: true }); assert.equal((await U.check()).phase, 'ready');
    fs.rmSync(path.join(d, name)); assert.equal((await U.check()).phase, 'ready', 'a download that was deleted is fetched again'); assert.ok(fs.existsSync(path.join(d, name)));
  },
  'the music reader restarting doesn\'t stack up timers': async () => {
    if (process.platform !== 'darwin') return;
    const lib = path.join(dir, 'broken.dylib'); fs.writeFileSync(lib, 'x');   // the reader stops at once, every time
    const si = global.setInterval, ci = global.clearInterval, on = new Set();
    global.setInterval = (...a) => { const t = si(...a); on.add(t); return t; }; global.clearInterval = (t) => { on.delete(t); ci(t); };
    const N = require('../nowplaying.js').create({ appRoot: dir, send() {}, test: { lib, osascript: '/usr/bin/true', pmset: '/usr/bin/true' } });
    N.start(); await wait(4000); const n = on.size; N.stop(); await wait(100); const left = on.size; global.setInterval = si; global.clearInterval = ci; on.forEach(ci);
    assert.ok(n <= 2, n + ' timers after two restarts'); assert.equal(left, 0, left + ' still running after stop');
  },
  'music turned off and on again has one reader': async () => {
    if (process.platform !== 'darwin') return;
    const cp = require('child_process'), real = cp.spawn, alive = new Set();
    cp.spawn = () => { const c = real('/bin/sleep', ['20']); alive.add(c); c.on('exit', () => alive.delete(c)); return c; };
    delete require.cache[require.resolve('../nowplaying.js')]; const lib = path.join(dir, 'x.dylib'); fs.writeFileSync(lib, 'x');
    const N = require('../nowplaying.js').create({ appRoot: dir, send() {}, test: { lib, osascript: '/usr/bin/true', pmset: '/usr/bin/true' } });
    N.start(); N.stop(); N.start(); await wait(1500); const n = [...alive].length; N.stop(); await wait(200); alive.forEach((c) => c.kill()); cp.spawn = real;
    assert.ok(n <= 1, n + ' readers');
  },
};
(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(checks)) { try { await fn(); console.log('PASS ' + name); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + String(e.message).replace(/\s+/g, ' ').slice(0, 260)); } }
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
