// Updating itself (updater.js), against a stand-in releases page: a newer version is found and downloaded, a
// download that doesn't match its checksum is thrown away, the same version does nothing, an earlier download is
// reused, and on a Mac the app is really replaced from a .dmg (a stand-in app) and opened again.   node test/updater.test.js
const assert = require('assert');
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { execFileSync } = require('child_process');
const U = require('../updater.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-upd-'));

(async () => {
  // a stand-in "new version": a .dmg holding Capybara Pet.app with a marker file (Mac); a small file elsewhere
  const name = U.assetName(process.platform, process.arch);
  let installer;
  if (process.platform === 'darwin') {
    const src = path.join(tmp, 'src'), app = path.join(src, 'Capybara Pet.app', 'Contents');
    fs.mkdirSync(app, { recursive: true }); fs.writeFileSync(path.join(app, 'version.txt'), '9.9.9');
    execFileSync('hdiutil', ['create', '-quiet', '-fs', 'HFS+', '-srcfolder', src, '-volname', 'Capybara Pet', path.join(tmp, name)]);
    installer = fs.readFileSync(path.join(tmp, name));
  } else installer = crypto.randomBytes(300000);
  let tag = 'v9.9.9', sum = crypto.createHash('sha256').update(installer).digest('hex'), hits = 0;
  const srv = http.createServer((q, r) => {
    const base = 'http://127.0.0.1:' + srv.address().port;
    if (q.url === '/latest') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ tag_name: tag, assets: [{ name, size: installer.length, browser_download_url: base + '/dl' }, { name: 'SHA256SUMS.txt', browser_download_url: base + '/sums' }] })); }
    if (q.url === '/sums') return r.end(`${sum}  ${name}\n${'0'.repeat(64)}  other.exe\n`);
    if (q.url === '/dl') { hits++; r.writeHead(200, { 'content-length': installer.length }); return r.end(installer); }
    r.writeHead(404); r.end();
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.on('listening', r));
  const releases = 'http://127.0.0.1:' + srv.address().port + '/latest';
  const states = [];
  const bundle = path.join(tmp, 'Applications', 'Capybara Pet.app');
  fs.mkdirSync(path.join(bundle, 'Contents'), { recursive: true }); fs.writeFileSync(path.join(bundle, 'Contents', 'version.txt'), '2.0.4');
  const mk = (version = '2.0.4') => U.create({ version, releases, dir: path.join(tmp, 'updates'), appBundle: bundle, onState: (s) => states.push(s && s.phase) });

  try {
    assert.equal(U.newer('2.0.10', '2.0.9'), true); assert.equal(U.newer('2.0.4', '2.0.4'), false); assert.equal(U.newer('1.9.9', '2.0.0'), false);
    // the same version: nothing
    assert.equal(await mk('9.9.9').check(), null, 'already up to date');
    // a download that doesn't match: thrown away, never installed
    sum = 'f'.repeat(64);
    const bad = mk(); const s1 = await bad.check();
    assert.equal(s1.phase, 'failed', 'a wrong checksum fails');
    assert(!fs.existsSync(path.join(tmp, 'updates', name)), 'and nothing is kept');
    assert.equal(bad.install(), null, 'nothing to install');
    // the real one: downloaded, checked, ready
    sum = crypto.createHash('sha256').update(installer).digest('hex');
    const u = mk(); const s2 = await u.check();
    assert.equal(s2.phase, 'ready'); assert.equal(s2.version, '9.9.9');
    assert(states.includes('downloading'), 'says it\'s downloading');
    assert(fs.readFileSync(s2.file).equals(installer), 'the file is the installer');
    // a later launch finds it downloaded already
    const before = hits; const s3 = await mk().check();
    assert.equal(s3.phase, 'ready'); assert.equal(hits, before, 'not downloaded twice');
    if (process.platform === 'darwin') {
      // installs: waits for this app to quit, swaps the app in place, opens the new one
      assert.equal(u.canReplace(), true);
      const opened = path.join(tmp, 'opened.txt'), opener = path.join(tmp, 'opener.sh');
      fs.writeFileSync(opener, `#!/bin/bash\necho "$1" > "${opened}"\n`, { mode: 0o755 });
      const fakeApp = require('child_process').spawn('sleep', ['1.5']);   // "this app", still quitting
      assert.equal(u.install({ pid: fakeApp.pid, opener }), 'quit');
      await wait(800);
      assert.equal(fs.readFileSync(path.join(bundle, 'Contents', 'version.txt'), 'utf8'), '2.0.4', 'waits until the app has quit');
      for (let i = 0; i < 100 && !fs.existsSync(opened); i++) await wait(100);
      assert.equal(fs.readFileSync(path.join(bundle, 'Contents', 'version.txt'), 'utf8'), '9.9.9', 'the new app is in place');
      assert.equal(fs.readFileSync(opened, 'utf8').trim(), bundle, 'and opened again');
      assert.deepEqual(fs.readdirSync(path.dirname(bundle)), ['Capybara Pet.app'], 'no old copy left behind');
      // a broken .dmg: the old app stays
      fs.writeFileSync(path.join(bundle, 'Contents', 'version.txt'), '9.9.9');
      fs.mkdirSync(path.join(tmp, 'updates'), { recursive: true }); fs.writeFileSync(path.join(tmp, 'updates', name), 'not a dmg');
      const broken = U.create({ version: '2.0.4', releases, dir: path.join(tmp, 'updates'), appBundle: bundle });
      sum = crypto.createHash('sha256').update('not a dmg').digest('hex');
      assert.equal((await broken.check()).phase, 'ready');
      fs.rmSync(opened);
      broken.install({ pid: 999999, opener });
      for (let i = 0; i < 100 && !fs.existsSync(opened); i++) await wait(100);
      assert.equal(fs.readFileSync(path.join(bundle, 'Contents', 'version.txt'), 'utf8'), '9.9.9', 'a bad download leaves the app as it was');
      // a folder it can't write: the installer is opened instead
      fs.writeFileSync(path.join(tmp, 'updates', name), 'not a dmg');   // (the install used the download up)
      fs.chmodSync(path.dirname(bundle), 0o555);
      let shown = null;
      assert.equal(broken.install({ openFile: (f) => { shown = f; } }), 'opened'); assert(shown && shown.endsWith(name));
      fs.chmodSync(path.dirname(bundle), 0o755);
    }
    console.log('PASS updater: finds a newer version, downloads and checks it, refuses a bad checksum, reuses a download' + (process.platform === 'darwin' ? ', replaces the app from the .dmg and opens it again, keeps it if the .dmg is bad, opens the installer if it can\'t write' : ''));
  } catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  srv.close();
  try { fs.chmodSync(path.join(tmp, 'Applications'), 0o755); } catch (e) { /* not made */ }
  fs.rmSync(tmp, { recursive: true, force: true });
})();
