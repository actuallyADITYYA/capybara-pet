// The Windows island ("line"): at rest a thin line on the top edge, a chip while something's on, the island on hover,
// still a line while you're away; the Look choice in Settings; every state passes the layout rules.
//   CAPY_ISLAND_MODE=line npx electron test/island-line.js [shots dir]
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { LINT } = require('./layout-lint.js');
process.env.CAPY_ISLAND_MODE = 'line';
const outArg = process.argv.at(-1), out = outArg && !outArg.endsWith('.js') ? path.resolve(outArg) : null;
if (out) fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-line-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data'); process.env.CAPY_AGENT_PORT = '47942'; process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'c.json');
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, name: 'Josh', sound: false }));
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) { let last; for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(60)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } } throw new Error('timed out: ' + what + ` (last: ${JSON.stringify(last)})`); }
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const box = () => js("(() => { const r = document.getElementById('isl').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), rest: document.getElementById('isl').classList.contains('rest'), hidden: document.getElementById('isl').classList.contains('hidden'), view: window.__islandState().view }; })()");
const move = (x, y) => js(`document.dispatchEvent(new MouseEvent('mousemove', { clientX: ${x}, clientY: ${y}, bubbles: true }))`);
const problems = [];
async function shot(name) {
  await wait(500);
  const bad = await js(LINT); if (bad.length) problems.push(name + ': ' + bad.join('; '));
  if (out) fs.writeFileSync(path.join(out, name + '.png'), (await isl().webContents.capturePage({ x: 0, y: 0, width: 760, height: 320 })).toPNG());
}
app.whenReady().then(async () => {
  try {
    for (let i = 0; i < 60 && !isl(); i++) await wait(100);
    await wait(1500);
    await js('window.__syntheticOnly = true');
    // pretend to be Windows, so Windows-only parts show (the Look choice, no blur)
    isl().webContents.send('island-env', { mode: 'line', notchW: 0, notchH: 30, cx: 380, y: 0, fullscreen: false, platform: 'win32' });
    await wait(400);
    let b = await box();
    assert(b.rest && b.h <= 16 && b.top === 0, 'at rest a thin line on the top edge: ' + JSON.stringify(b));
    assert.equal(await js("document.body.classList.contains('win')"), true);
    await shot('l1-rest');
    // hover opens the island
    await move(380, 6);
    await until(async () => (await box()).view === 'open', 'hover opens it');
    assert.equal(await js("getComputedStyle(document.querySelector('.panel')).filter"), 'none', 'no blur on Windows');
    await shot('l2-open');
    await move(380, 600);
    await until(async () => (await box()).rest, 'back to the line when the pointer leaves');
    // something on: a chip with what it is
    isl().webContents.send('island', { me: { name: 'Josh', fur: '#a76c4c', status: 'coding', statusMode: 'auto' }, claude: true, approvals: true,
      agents: { sessions: [{ id: 's1', project: 'shop', step: 'Edit cart.ts', state: 'working', started: Date.now() - 65000, updated: Date.now() }], pending: [] },
      friends: { enabled: false, connected: false, me: null, friends: [], requests: [], sent: [], chats: {} } });
    await until(async () => { const x = await box(); return !x.rest && x.h >= 28; }, 'a chip while an agent works');
    await shot('l3-chip');
    // away from the computer: still a line, never gone
    isl().webContents.send('island', { me: { name: 'Josh', fur: '#a76c4c', status: 'available', statusMode: 'auto' }, claude: true, approvals: true, agents: { sessions: [], pending: [] }, friends: { enabled: false, connected: false, me: null, friends: [], requests: [], sent: [], chats: {} } });
    isl().webContents.send('island-away', true);
    await until(async () => { const x = await box(); return x.rest && !x.hidden; }, 'away: still the line');
    isl().webContents.send('island-away', false);
    // a message slides out of the line
    isl().webContents.send('island-msg', { from: { id: 'k', name: 'Kabir', fur: '#6d6a72' }, kind: 'message', text: 'lunch at 1?' });
    await until(async () => (await box()).view === 'msg', 'a message slides out');
    await shot('l4-message');
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    // Settings: the Look choice (line or pill), no "menu bar" screen choice on Windows
    await js('window.__keepOpenOnBlur = true');
    const winEnv = { mode: 'line', notchW: 0, notchH: 30, cx: 380, y: 0, fullscreen: false, platform: 'win32' };
    isl().webContents.send('island-env', winEnv);
    isl().webContents.send('island-open', { tab: 'settings', section: 'island' });
    await until(async () => { isl().webContents.send('island-env', winEnv); await wait(100); return js("/A line at the top/.test(document.getElementById('isl').innerText)"); }, 'the Look choice').catch(async (e) => { console.log('DBG', JSON.stringify(await js("document.getElementById('isl').innerText.slice(0, 300)")), JSON.stringify(await js('window.__islandState()'))); throw e; });
    assert.equal(await js("/Menu bar\\n/.test(document.getElementById('isl').innerText) || [...document.querySelectorAll('button')].some((b) => b.textContent === 'Menu bar')"), false, 'no Menu bar choice on Windows');
    await shot('l5-settings');
    // every Settings pane draws something
    for (const s of ['look', 'reminders', 'focus', 'claude', 'island', 'general']) {
      isl().webContents.send('island-open', { tab: 'settings', section: s }); await wait(250);
      assert(await js("document.querySelectorAll('.pane .row, .pane .cols > *, .pane > *').length") > 1, 'pane ' + s + ' has its settings');
    }
    assert.deepEqual(problems, [], 'layout');
    console.log('PASS line island: a line at rest, opens on hover, chip while busy, a line while away, messages, Look choice, every pane' + (out ? ' (shots in ' + out + ')' : ''));
  } catch (e) {
    console.log('FAIL ' + e.message + (problems.length ? ' | ' + problems.join(' || ') : ''));
    process.exitCode = 1;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
