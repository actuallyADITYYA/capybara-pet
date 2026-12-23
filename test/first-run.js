// A brand-new install: he starts in the island (never on the desktop and in the island at once), says hello from the
// notch, and is on Home ready to be dragged out.   npx electron test/first-run.js
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-first-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data');        // no settings file at all: a first run
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47918';
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(50)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const win = (title) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === title);
const petW = () => win('Capybara'), isl = () => win('Capybara island');
const ijs = (c) => isl().webContents.executeJavaScript(c);

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    await until(() => petW() && isl(), 'windows');
    await ijs('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');
    await wait(1200);
    assert.equal(petW().isVisible(), false, 'a new install starts with him in the island, not on the desktop');
    await until(async () => (await ijs('window.__islandState().view')) === 'msg', 'he says hello from the notch');
    const hello = await ijs("document.getElementById('isl').innerText");
    assert.match(hello, /live up here\. Hover to find me/);
    assert.doesNotMatch(hello, /Right-click/, 'no desktop instructions while he lives in the island');
    assert.equal(petW().isVisible(), false, 'still only in the island');
    await ijs("document.getElementById('reminder-ok').click()");
    isl().webContents.send('island-open', { tab: 'agents' });
    await until(() => ijs("!!document.querySelector('.card.me .stagecv.grab')"), 'on Home, ready to be dragged out');
    assert.equal(await ijs("!!document.getElementById('put-back')"), false);
    const saved = JSON.parse(fs.readFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), 'utf8'));
    assert.equal(saved.lives, 'island'); assert.equal(saved.firstRun, false);
    console.log('PASS first run: in the island only, hello from the notch, on Home');
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 3).join('\n'));
  }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* the app may still be writing; it's a temp folder */ }
  app.exit(0);
});
