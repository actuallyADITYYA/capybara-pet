// The island opens again on the tab you left it on: close it on Now, Usage or Friends and that's where it opens next
// time. A request shows over it while it needs you, and the tab is back afterwards.   npx electron test/island-tabs.js
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-tabs-'));
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: '47949', CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json') });
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, lives: 'island', name: 'Josh' }));
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) { for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(60)) { try { if (await fn()) return; } catch (e) { /* not yet */ } } throw new Error('timed out: ' + what); }
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const st = () => js('window.__islandState()');
const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const close = async () => { await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await until(async () => (await st()).view === 'closed', 'closed'); await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 430 }))"); await wait(400); };
const hover = async () => { await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 10 }))"); await until(async () => (await st()).view === 'open', 'opened by hovering'); };
const state = (o = {}) => ({ me: { name: 'Josh', fur: '#a76c4c', status: 'coding', statusMode: 'auto' }, claude: true, approvals: true, version: '9.9.9', agents: { sessions: [], pending: [] }, friends: { enabled: false, friends: [], requests: [], sent: [], chats: {} }, ...o });

app.whenReady().then(async () => {
  try {
    for (let i = 0; i < 80 && !isl(); i++) await wait(100);
    await wait(2500);
    await js('window.__keepOpenOnBlur = true; window.__syntheticOnly = true');
    isl().webContents.send('island', state());
    await hover();
    assert.equal((await st()).page, 'home', 'first time: Home');
    for (const tab of ['usage', 'friends', 'settings', 'home']) {
      if (!(await click('#tab-' + tab))) throw new Error('no tab ' + tab);
      await until(async () => (await st()).page === tab, 'on ' + tab);
      await close();
      await hover();
      assert.equal((await st()).page, tab, `closed on ${tab}: opens on ${tab} again`);
    }
    // a request shows over it, then the tab you were on is back
    await click('#tab-usage'); await close();
    const pending = [{ id: 'p1', fp: 'x', project: 'shop', tool: 'Bash', title: 'Run a command?', detail: 'npm test', canAlways: true }];
    isl().webContents.send('island', state({ agents: { sessions: [{ id: 's1', project: 'shop', state: 'waiting', started: Date.now(), updated: Date.now(), steps: [] }], pending } }));
    await until(async () => (await st()).view === 'open' && (await st()).waiting === 1, 'the request opens the island');
    isl().webContents.send('island', state());
    await until(async () => (await st()).waiting === 0, 'answered');
    await close();
    await hover();
    assert.equal((await st()).page, 'usage', 'after the request: back on Usage');
    // Home's right side: agents only while there are sessions; otherwise music, friends or the focus timer; dots switch
    const side = () => js("(document.querySelector('.homegrid > .card:last-child') || {}).dataset.side");
    await click('#tab-home');
    await until(async () => (await side()) === 'focus', 'nothing going on: the focus timer');
    const F = [{ id: 'm', name: 'Meera', online: true, status: 'coding', fur: '#a76c4c', ready: true }];
    isl().webContents.send('island', state({ friends: { enabled: true, connected: true, me: { id: 'me' }, friends: F, requests: [], sent: [], chats: {} } }));
    await until(async () => (await side()) === 'friends', 'friends: who\'s online');
    const mac = process.platform === 'darwin' || process.platform === 'win32';   // (music is read on a Mac and on Windows)
    isl().webContents.send('island-now', { source: 'spotify', app: 'Spotify', title: 'Golden Hour Walk', artist: 'The Lazy Rivers', duration: 214, elapsed: 61, at: Date.now(), playing: true, art: '', canSeek: true });
    if (mac) await until(async () => (await side()) === 'now', 'music playing: what\'s playing');
    isl().webContents.send('island', state({ agents: { sessions: [{ id: 's1', project: 'shop', step: 'Edit cart.ts', state: 'working', started: Date.now(), updated: Date.now(), steps: [] }], pending: [] }, friends: { enabled: true, connected: true, me: { id: 'me' }, friends: F, requests: [], sent: [], chats: {} } }));
    await until(async () => (await side()) === 'agents', 'a session: the agents');
    assert.deepEqual(await js("[...document.querySelectorAll('.sidedots button')].map((b) => b.id)"), ['side-agents', ...(mac ? ['side-now'] : []), 'side-friends', 'side-focus'], 'dots for each');
    if (mac) { await click('#side-now'); await until(async () => (await side()) === 'now', 'the dots switch'); await click('#side-now-open'); await until(async () => (await st()).page === 'now', 'and it opens the Now tab'); }
    else { await click('#side-friends'); await until(async () => (await side()) === 'friends', 'the dots switch'); }
    console.log('PASS island tabs: Home\'s right side follows what\'s going on (focus, friends, music, agents; dots switch); opens again on the tab it was closed on (Usage, Friends, Settings, Home), and after a request');
  } catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
