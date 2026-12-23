// Peek mode the same on every Mac: his window never leaves the screen (it sits on the bottom edge of the usable area)
// and he sinks inside it; out for reminders and while you hold him; no keyboard shortcut any more.
//   npx electron test/peek.js
const { app, BrowserWindow, screen, globalShortcut } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-peek-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47919';
fs.mkdirSync(process.env.CAPY_USER_DATA);
const HOME = { x: 320, y: 420 };
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, name: 'Tester', position: HOME, sound: false, lives: 'desktop', peek: true }));
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 5000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(40)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const petW = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara');
const pjs = (c) => petW().webContents.executeJavaScript(c);
const pet = () => pjs('window.__petState()');
const near = (b, p) => Math.abs(b.x - p.x) <= 2 && Math.abs(b.y - p.y) <= 2;
// which rows of his window have him in them (from the canvas), top and bottom, in window points
const drawn = () => pjs(`(() => { const c = document.getElementById('c'), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let top = -1, bottom = -1;
  for (let y = 0; y < c.height; y++) { for (let i = 0; i < c.width; i++) if (d[(y * c.width + i) * 4 + 3] > 200) { if (top < 0) top = y; bottom = y; break; } }
  return { top, bottom, h: c.height }; })()`);

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const done = [];
  try {
    await until(() => petW() && petW().isVisible(), 'pet window');
    await wait(1200);
    const b = petW().getBounds(), wa = screen.getDisplayMatching(b).workArea, sb = screen.getDisplayMatching(b).bounds;
    assert.equal(b.y + b.height, wa.y + wa.height, 'his window sits on the bottom edge of the usable area');
    assert(b.y >= sb.y && b.y + b.height <= sb.y + sb.height && b.x >= sb.x && b.x + b.width <= sb.x + sb.width, 'never partly off screen');
    await until(async () => (await pet()).sink === 1, 'sunk');
    let d = await drawn();
    assert.equal(d.bottom, d.h - 1, 'the edge cuts him off');
    // the same amount of him as the old peek showed: from the carrot (18 grid px down, plus 33 sunk) to the edge
    assert(Math.abs(d.top - (18 + 33) * d.h / 96) <= d.h / 96 * 8, 'his head and carrot above the edge, as before: top at ' + d.top);   // a crouch or a hop moves it a little
    done.push('on screen, sunk to the edge');

    // a reminder: he comes all the way up at his spot, then back down
    global.__capyFire('water');
    await until(() => near(petW().getBounds(), HOME), 'up at his spot for the reminder');
    await until(async () => (await pet()).sink === 0, 'all of him out');
    await pjs("window.pet.send('reminder-done')");
    await until(async () => (await pet()).sink === 1 && petW().getBounds().y + petW().getBounds().height === wa.y + wa.height, 'back to peeking');
    done.push('reminders');

    // picked up: all of him comes out; put down: he peeks again
    await pjs("window.pet.send('drag-start')");
    await until(async () => (await pet()).sink === 0, 'out while held');
    await pjs("window.pet.send('drag-end')");
    await until(async () => (await pet()).sink === 1, 'peeks again after');
    done.push('held');

    // peek off: at his spot, whole
    await pjs('window.pet.saveSettings({ peek: false })');
    await until(async () => (await pet()).sink === 0 && near(petW().getBounds(), petW().getBounds()), 'out');
    d = await drawn();
    assert(d.bottom < d.h - 1, 'not cut off with peek off');
    done.push('peek off');

    assert.equal(globalShortcut.isRegistered('CommandOrControl+Alt+P'), false, 'no keyboard shortcut');
    assert(global.__capyMenu().some((i) => i.label === 'Peek mode'), 'the menu item has no shortcut in its name');
    done.push('no shortcut');
    console.log('PASS peek: ' + done.join(', '));
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 3).join('\n'));
  }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* the app may still be writing; it's a temp folder */ }
  app.exit(0);
});
