// Custom fur and cheek colours: typed any way people write a colour, Enter applies it, the preview shows the cheeks
// while you choose them, and the capybara draws them.   npx electron test/colours.js
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-colours-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47922';
fs.mkdirSync(process.env.CAPY_USER_DATA);
const sf = path.join(process.env.CAPY_USER_DATA, 'settings.json');
fs.writeFileSync(sf, JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, lives: 'desktop', sound: false }));
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 5000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(40)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const win = (t) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === t);
const isl = () => win('Capybara island'), petW = () => win('Capybara');
const js = (c) => isl().webContents.executeJavaScript(c);
const saved = () => JSON.parse(fs.readFileSync(sf, 'utf8'));
const type = (id, v) => js(`(() => { const t = document.getElementById(${JSON.stringify(id)}); t.focus(); t.value = ${JSON.stringify(v)}; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
// the cheek as the desktop capybara draws it (whichever way he faces)
const petCheeks = () => petW().webContents.executeJavaScript("(() => { const c = document.getElementById('c'), x = c.getContext('2d'), S = c.width / 96; const at = (lx) => { const p = x.getImageData(Math.round(lx * S + S / 2), Math.round((18 + 32) * S + S / 2), 1, 1).data; return '#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join(''); }; return [at(38), at(57)]; })()");

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const done = [];
  try {
    await until(() => isl() && petW(), 'windows');
    await wait(1500);
    await js('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');
    isl().webContents.send('island-open', { tab: 'settings', section: 'look' });
    await until(() => js("!!document.getElementById('blushColor-any')"), 'Look');
    await js("document.getElementById('blushColor-any').click()");
    await until(() => js("!!document.getElementById('blushColor-custom')"), 'cheek picker');
    for (const [typed, want] of [['ff8800', '#ff8800'], ['#F80', '#ff8800'], ['3c6', '#33cc66'], ['  #2255AA ', '#2255aa']]) {
      await type('blushColor-custom', typed);
      await until(() => saved().blushColor === want, `"${typed}" is ${want}`);
    }
    await type('blushColor-custom', 'nope');
    await wait(300);
    assert.equal(saved().blushColor, '#2255aa', 'not a colour: nothing changes');
    done.push('typed any way');
    // the preview blushes while you choose cheeks, in the colour you chose
    await wait(300);
    const preview = await js("(() => { const c = document.querySelector('.preview .stagecv'), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i] === 0x22 && d[i + 1] === 0x55 && d[i + 2] === 0xaa) return true; return false; })()");
    assert.equal(preview, true, 'the preview shows the cheeks in that colour');
    done.push('preview shows it');
    // Enter applies and closes the picker; the capybara wears it
    await type('blushColor-custom', '#e04060');
    await js("document.getElementById('blushColor-custom').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))");
    await until(async () => saved().blushColor === '#e04060' && !(await js("!!document.getElementById('blushColor-custom')")), 'Enter applies and closes');
    await until(async () => (await petCheeks()).includes('#e04060'), 'he wears it');
    done.push('Enter, and he wears it');
    // fur the same way
    await js("document.getElementById('furColor-any').click()");
    await until(() => js("!!document.getElementById('furColor-custom')"), 'fur picker');
    await type('furColor-custom', '5a4');
    await until(() => saved().furColor === '#55aa44', 'fur typed short');
    done.push('fur too');
    console.log('PASS colours: ' + done.join(', '));
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 3).join('\n'));
  }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* temp */ }
  app.exit(0);
});
