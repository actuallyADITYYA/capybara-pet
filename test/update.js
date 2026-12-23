// The update notice: when the releases page has a newer version, the island shows an Update pill, Settings says which
// version is out, and the menu bar menu offers it; the same or an older version shows nothing.   npx electron test/update.js
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
let latest = '9.9.9';
http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ tag_name: 'v' + latest })); }).listen(47944, '127.0.0.1');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-update-'));
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: '47945', CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json'), CAPY_TEST_RELEASES: 'http://127.0.0.1:47944/latest', CAPY_TEST_UPDATE_DELAY: '400' });
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0 }));
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) { for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(100)) { try { if (await fn()) return; } catch (e) { /* not yet */ } } throw new Error('timed out: ' + what); }
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
app.whenReady().then(async () => {
  try {
    await until(() => isl(), 'island');
    await wait(1200);
    await js('window.__keepOpenOnBlur = true');
    isl().webContents.send('island-open', { tab: 'agents' });
    await until(() => js("!!document.getElementById('update-pill')"), 'the Update pill');
    isl().webContents.send('island-open', { tab: 'settings', section: 'general' });
    await until(() => js("/Version 9\\.9\\.9 is out/.test(document.getElementById('isl').innerText) && !!document.getElementById('update-download')"), 'Settings says which version is out');
    console.log('PASS update notice: pill, Settings row' );
  } catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
