// The card beside him on the desktop (src/card.html): a friend's message shows on it, beside him and on the screen,
// with her name; Reply opens her chat in the island; reminders show on it with Done; one at a time; it follows him
// when he moves; living in the island, nothing shows there; he no longer shows a bubble.   npx electron test/card.js
const { app, BrowserWindow, screen } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-cardtest-'));
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: '47947', CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json') });
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, lives: 'desktop', island: true, peek: false, sound: false, friendAnimations: false }));
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) { for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(60)) { try { if (await fn()) return; } catch (e) { /* not yet */ } } throw new Error('timed out: ' + what); }
const byTitle = (t) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === t);
const card = () => byTitle('Capybara card'), pet = () => byTitle('Capybara'), isl = () => byTitle('Capybara island');
const cjs = (c) => card().webContents.executeJavaScript(c);
const shown = () => card() && card().isVisible();
const msgOf = () => cjs("document.getElementById('msg').textContent");
const ev = (o) => global.__capyMoment.event({ id: 'e' + Math.random(), from: { id: 'f1', name: 'Meera' }, kind: 'message', text: '', at: Date.now(), muted: false, visits: true, ...o });

app.whenReady().then(async () => {
  try {
    for (let i = 0; i < 80 && !(pet() && isl()); i++) await wait(100);
    await wait(2500);
    global.__capyMoment.friends({ me: { id: 'me' }, friends: [{ id: 'f1', name: 'Meera', online: true, ready: true, fur: '#6d6a72', look: { v: 1, fur: '#6d6a72', blush: '#f0b7c8', pattern: 'freckles', acc: 'duckling' } }], requests: [], sent: [], connected: true, enabled: true });
    // a message: on the card, beside him, on his screen
    ev({ text: 'lunch at 1? the new dosa place' });
    await until(shown, 'the card shows');
    await until(async () => (await msgOf()) === 'lunch at 1? the new dosa place', 'with the message');
    assert.equal(await cjs("document.getElementById('who').textContent"), 'Meera');
    assert.equal(await cjs("document.getElementById('act').textContent"), 'Reply');
    const cb = card().getBounds(), pb = pet().getBounds(), wa = screen.getDisplayMatching(pb).workArea;
    assert(cb.x >= wa.x && cb.y >= wa.y && cb.x + cb.width <= wa.x + wa.width && cb.y + cb.height <= wa.y + wa.height, 'on the screen');
    assert(cb.x + cb.width > pb.x && cb.x < pb.x + pb.width, 'right beside him (it overlaps his window a little, the tail at his head)');
    assert.equal(await pet().webContents.executeJavaScript("document.getElementById('bubble').classList.contains('show')"), false, 'no bubble on his head');
    // a second one waits for the first
    ev({ text: 'second' });
    await wait(400);
    assert.equal(await msgOf(), 'lunch at 1? the new dosa place', 'one at a time');
    // he moves: it follows
    pet().setPosition(pb.x - 200, pb.y - 120); await wait(200);
    const cb2 = card().getBounds();
    assert(Math.abs((cb2.x - cb.x) - -200) <= 1 || cb2.x === wa.x, 'it follows him');
    pet().setPosition(pb.x, pb.y);
    // Reply: her chat, in the island
    await cjs("document.getElementById('act').click()");
    await until(async () => { const s = await isl().webContents.executeJavaScript('window.__islandState()'); return s.view === 'open' && s.page === 'friends'; }, 'Reply opens the chat in the island');
    await until(async () => (await msgOf()) === 'second', 'then the next one shows');
    await isl().webContents.executeJavaScript("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await until(async () => !shown(), 'and goes when its time is up', 9000);
    // a reminder: on the card too, with Done
    global.__capyFire('water');
    await until(async () => shown() && /sip of water/.test(await msgOf()), 'a reminder shows on the card');
    assert.equal(await cjs("document.getElementById('who').textContent"), 'Water break');
    assert.equal(await cjs("document.getElementById('act').textContent"), 'Done');
    await cjs("document.getElementById('act').click()");
    await until(async () => !shown(), 'Done puts it away');
    // living in the island: no card at all (the island shows it)
    await isl().webContents.executeJavaScript("window.pet.saveSettings({ lives: 'island' })");
    await wait(2500);
    ev({ text: 'while he lives in the island' });
    await wait(1200);
    assert(!shown(), 'nothing on the desktop while he lives in the island');
    console.log('PASS card: messages and reminders beside him, on the screen, one at a time, follows him, Reply opens the chat, Done, nothing while in the island, no bubble');
  } catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
