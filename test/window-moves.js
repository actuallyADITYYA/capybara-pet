// Window moves never throw: -0 (what Math.round gives just above the top of a screen), fractions, NaN and huge numbers
// used to crash the main process ("Error processing argument at index 1, conversion failure").   npx electron test/window-moves.js
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-moves-'));
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: '47946', CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json') });
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0 }));
process.on('uncaughtException', (e) => { console.log('FAIL uncaught ' + e.message); app.exit(1); });
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  try {
    for (let i = 0; i < 80 && BrowserWindow.getAllWindows().length < 2; i++) await wait(100);
    const wins = BrowserWindow.getAllWindows();
    assert(wins.length >= 2, 'the pet and the island are up');
    for (const w of wins) {
      for (const v of [-0, -0.3, 0.4, -12.6, NaN, Infinity, 3e9]) {
        w.setPosition(20, v); w.setPosition(v, 20);
        w.setBounds({ x: v, y: v, width: 120.5, height: 120.4 });
      }
      w.setSize(200.6, 100.2);
      w.setPosition(-0, -0, false);
    }
    const extra = new BrowserWindow({ show: false, width: 50, height: 50 });
    extra.setPosition(-0.2, -0.4); extra.setBounds({ x: -0, y: -0.1, width: 50, height: 50 });
    assert.deepStrictEqual([extra.getPosition()[1] >= 0, Number.isInteger(extra.getPosition()[0])], [true, true]);
    extra.destroy();
    console.log('PASS window moves: -0, fractions, NaN and huge numbers never throw (' + wins.length + ' app windows + a new one)');
  } catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
