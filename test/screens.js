// His spot across screens: remembered as a place on a screen, so he stays put when screens change, comes back to his
// screen when it returns, and is never left off screen.   npx electron test/screens.js
const { app, BrowserWindow, screen } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-screens-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47921';
fs.mkdirSync(process.env.CAPY_USER_DATA);
const sf = path.join(process.env.CAPY_USER_DATA, 'settings.json');
// a spot on a screen that isn't there any more
fs.writeFileSync(sf, JSON.stringify({ firstRun: false, islandAway: 0, name: 'Tester', position: { x: 99999, y: 99999 }, sound: false, lives: 'desktop' }));
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 5000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(40)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const petW = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara');
const pjs = (c) => petW().webContents.executeJavaScript(c);
const saved = () => JSON.parse(fs.readFileSync(sf, 'utf8'));
const onAScreen = (b) => screen.getAllDisplays().some((d) => b.x >= d.bounds.x && b.y >= d.bounds.y && b.x + b.width <= d.bounds.x + d.bounds.width && b.y + b.height <= d.bounds.y + d.bounds.height + 8);
const changed = () => screen.emit('display-metrics-changed', {}, screen.getPrimaryDisplay(), ['workArea']);   // what macOS sends on any screen change

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const done = [];
  try {
    await until(() => petW() && petW().isVisible(), 'pet');
    await wait(800);
    assert(onAScreen(petW().getBounds()), 'his old screen is gone: he is on one that is here ' + JSON.stringify(petW().getBounds()));
    done.push('never off screen');

    // moving him remembers the screen and the place on it
    await pjs("window.pet.send('drag-start'); window.pet.send('drag-end')");   // back to back: a real drag follows your real mouse
    await until(() => saved().positionScreen, 'remembered');
    const P = saved().positionScreen, prim = screen.getPrimaryDisplay();
    assert(screen.getAllDisplays().some((d) => d.id === P.id) && P.fx >= 0 && P.fx <= 1.05 && P.fy >= 0 && P.fy <= 1.05, 'which screen and how far across and down: ' + JSON.stringify(P));
    done.push('remembers screen and place');

    // the same place on his screen, whatever its size: a quarter across, halfway down
    await pjs(`window.pet.saveSettings({ positionScreen: { id: ${prim.id}, fx: 0.25, fy: 0.5 } })`);
    changed();
    const wa = prim.workArea, s = petW().getBounds().width;
    const want = { x: Math.round(wa.x + 0.25 * (wa.width - s)), y: Math.round(wa.y + 0.5 * (wa.height - s)) };
    await until(() => { const b = petW().getBounds(); return Math.abs(b.x - want.x) <= 1 && Math.abs(b.y - want.y) <= 1; }, 'at his place on that screen', 3000);
    done.push('same place on his screen');

    // his screen is unplugged: the nearest one, on screen
    // his screen is unplugged: his last spot if that's still on a screen (the off-screen case is the start of this test)
    const last = saved().position;
    await pjs('window.pet.saveSettings({ positionScreen: { id: 987654321, fx: 0.5, fy: 0.5 } })');
    changed();
    await until(() => { const b = petW().getBounds(); return onAScreen(b) && Math.abs(b.x - last.x) <= 1 && Math.abs(b.y - last.y) <= 1; }, 'his last spot, on screen', 3000);
    done.push('screen gone');

    // screens change while you hold him: he isn't snatched away; he's placed once you let go
    await pjs(`window.pet.saveSettings({ positionScreen: { id: ${prim.id}, fx: 0.75, fy: 0.5 } })`);
    await pjs("window.pet.send('drag-start')");
    const held = petW().getBounds(), c0 = screen.getCursorScreenPoint();
    changed();
    await wait(900);
    // while held he follows the pointer (your real mouse may move); the screen change must not move him on top of that
    const c1 = screen.getCursorScreenPoint(), now = petW().getBounds();
    assert(Math.abs(now.x - (held.x + c1.x - c0.x)) <= 2 && Math.abs(now.y - (held.y + c1.y - c0.y)) <= 2, 'not moved while held');
    await pjs("window.pet.send('drag-end')");
    await wait(900);
    assert(onAScreen(petW().getBounds()), 'on screen after');
    done.push('not moved while held');

    console.log('PASS screens: ' + done.join(', '));
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 3).join('\n'));
  }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* the app may still be writing; it's a temp folder */ }
  app.exit(0);
});
