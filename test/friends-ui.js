// The Friends tab and the incoming-message slide-out, with made-up friends and chats: every screen passes the
// layout rules (nothing scrolls, nothing clipped), the chat pages instead of scrolling, reactions, mute, safety
// codes and replying from the slide-out send the right thing.   npx electron test/friends-ui.js [shots dir]
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { LINT } = require('./layout-lint.js');
const outArg = process.argv[process.argv.length - 1];
const out = outArg && !outArg.endsWith('.js') ? path.resolve(outArg) : null;
if (out) fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-friends-ui-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data'); process.env.CAPY_AGENT_PORT = '47917'; process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'c.json');
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, name: 'Ada', lives: 'island' }));
require('../main.js');

// what the page asks of friends.js, recorded instead of sent
const calls = [];
ipcMain.removeHandler('friends');
ipcMain.handle('friends', (_e, ...a) => { calls.push(a); return {}; });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const text = () => js("document.getElementById('isl').innerText");
const problems = [];
async function shot(name) {
  await wait(450);
  const bad = await js(LINT);
  if (bad.length) problems.push(name + ': ' + bad.join('; '));
  if (out) {
    const r = await js("(() => { const b = document.getElementById('isl').getBoundingClientRect(); return { x: Math.floor(b.left), width: Math.ceil(b.width), height: Math.ceil(b.bottom) + 2 }; })()");
    fs.writeFileSync(path.join(out, name + '.png'), (await isl().webContents.capturePage({ x: r.x, y: 0, width: r.width, height: r.height })).toPNG());
  }
}

const now = Date.now(), min = 60000;
const look = (fur, blush, pattern, acc) => ({ v: 1, fur, blush, pattern, acc });
const F = [
  { id: 'meera', name: 'Meera', online: true, status: 'coding', look: look('#a76c4c', '#eca8a8', 'classic', 'carrot'), safety: '4821 0937 5512 7740 2068', ready: true, verified: true },
  { id: 'kabir', name: 'Kabir', online: true, status: 'focusing', look: look('#6d6a72', '#f0b7c8', 'freckles', 'duckling'), safety: '1180 2290 4471 0098 3321', ready: true, changed: true },
  { id: 'sam', name: 'Sam', online: true, status: 'available', look: look('#c99a6b', '#eca8a8', 'plain', 'carrot'), safety: '5555 1212 3434 7878 9090', ready: true, muted: true },
  { id: 'ira', name: 'Ira', online: false, status: '', seen: now - 2 * 3600000, look: look('#8a5a3a', '#e09090', 'classic', 'carrot'), safety: '0001 0002 0003 0004 0005', ready: true },
  { id: 'old', name: 'Leo-Has-A-Long-Name', online: false, status: '', seen: now - 26 * 3600000, look: look('#9a8070', '#eca8a8', 'plain', 'carrot'), safety: '', ready: false },
].map((f) => ({ ...f, fur: f.look.fur, code: 'CAPY-' + f.id.toUpperCase().padEnd(6, 'X').slice(0, 6) }));
const line = (me, k, x, ago, extra = {}) => ({ id: Math.random().toString(16).slice(2, 10), me, k, x, at: now - ago * min, ...extra });
const chats = {
  meera: [
    ...Array.from({ length: 14 }, (_, i) => line(i % 2 === 0, 'message', 'older message number ' + (i + 1), 300 - i)),
    line(false, 'wave', '', 40),
    line(false, 'message', 'did the island build pass?', 12),
    line(true, 'message', 'yes, just pushed it to the version 2 branch', 10),
    line(true, 'message', 'now playing works with spotify too', 9, { rx: { them: 'heart' }, st: 'sent' }),
    line(false, 'message', 'This is an eighty character message to check that wrapping works well enough!', 3),
    line(true, 'message', 'ok', 1, { st: 'waiting' }),
  ],
  kabir: [line(false, 'message', 'lunch at 1? the new dosa place', 5)],
};
const state = (friends = F, extra = {}) => ({
  me: { name: 'Ada', fur: '#a76c4c', status: 'available', statusMode: 'auto' }, claude: false, approvals: true, agents: { sessions: [], pending: [] },
  friends: { enabled: true, connected: true, me: { id: 'me', code: 'CAPY-7KQ2MX', name: 'Ada' }, friends, requests: [], sent: [], chats, ...extra },
});

app.whenReady().then(async () => {
  try {
    for (let i = 0; i < 60 && !isl(); i++) await wait(100);
    await wait(1500);
    const w = isl().webContents;
    await js('window.__keepOpenOnBlur = true; window.__syntheticOnly = true');
    w.send('island', state()); await wait(200);
    w.send('island-open', { tab: 'friends' }); await wait(300);

    // the chat with the most recent friend opens first, latest lines at the bottom, and it fits without scrolling
    let t = await text();
    assert(/Meera/.test(t) && /ok/.test(t) && /gets it when they're back/.test(t), 'latest chat with its waiting line: ' + t);
    assert(!/older message number 1\b/.test(t), 'older lines are behind Earlier');
    await shot('f1-chat');
    const firstPage = await js("[...document.querySelectorAll('.cmsgs .bub')].map((b) => b.innerText)");
    assert(await click('#chat-earlier'), 'Earlier is there');
    await wait(100);
    const second = await js("[...document.querySelectorAll('.cmsgs .bub')].map((b) => b.innerText)");
    assert(second.length && !second.some((x) => firstPage.includes(x)), 'Earlier shows the lines before, none twice');
    await shot('f2-earlier');
    assert(await click('#chat-latest'), 'Latest goes back');

    // react to a friend's message: the picker opens on the bubble, and the reaction is sent for that message
    const theirs = chats.meera.filter((l) => !l.me && l.k === 'message').pop();
    await js(`[...document.querySelectorAll('.cmsgs button.bub')].find((b) => b.innerText.startsWith('This is an eighty')).click()`);
    await wait(100);
    await shot('f3-react');
    await click('.reactbar button[aria-label="haha"]');
    assert.deepEqual(calls.pop(), ['react', 'meera', theirs.id, 'haha'], 'reaction sent for that message');

    // send a message and a wave
    await js("(() => { const i = document.getElementById('sayInput'); i.value = 'see you at 5'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()");
    assert.deepEqual(calls.pop(), ['send', 'meera', 'message', 'see you at 5']);
    await click('.quick button[aria-label="Wave"]');
    assert.deepEqual(calls.pop(), ['send', 'meera', 'wave']);
    assert.equal(await js("document.getElementById('sayInput').maxLength"), 80, 'messages stay 80 characters');

    // more: mute, compare, clear, remove / block
    await click('#friend-more'); await wait(100);
    await shot('f4-more');
    await click('#friend-mute');
    assert.deepEqual(calls.pop(), ['mute', 'meera', true]);
    // safety code: verified friend can unmark; a friend whose key changed is asked to compare again
    await click('#friend-more'); await click('#friend-key'); await wait(100);
    assert(/4821 0937 5512 7740 2068/.test(await text()), 'safety code shown');
    await shot('f5-verified');
    await click('#verify-undo');
    assert.deepEqual(calls.pop(), ['verify', 'meera', false]);
    await click('.pal[aria-label^="Kabir"]'); await wait(100);
    assert(/Key changed/.test(await text()), 'Kabir\'s key changed');
    await shot('f6-key-changed');
    await click('#friend-key'); await wait(100);
    await shot('f7-compare');
    await click('#verify-yes');
    assert.deepEqual(calls.pop(), ['verify', 'kabir', true]);

    // a friend who hasn't updated can't be written to, and says why
    await click('.fpager button[aria-label="More friends"]'); await wait(100);
    await click('.pal[aria-label^="Leo"]'); await wait(100);
    assert(/needs to update/.test(await text()), 'not ready says so');
    assert.equal(await js("document.getElementById('sayInput').disabled"), true);
    await shot('f8-not-ready-page2');

    // add: with requests waiting; and with no friends at all it's the first screen
    w.send('island', state(F, { requests: [{ id: 'r1', name: 'Uma', code: 'CAPY-UUUUUU', look: look('#c9a06b', '#eca8a8', 'plain', 'carrot'), fur: '#c9a06b' }] })); await wait(150);
    assert(/Requests 1/.test(await text()), 'requests count in the rail');
    await click('#friends-add'); await wait(100);
    await shot('f9-add-with-request');
    w.send('island', state([])); await wait(150);
    assert(/Your first friend/.test(await text()), 'no friends: straight to adding one');
    await shot('f10-first-friend');

    // a message arrives while the island is closed: reply from the slide-out, Enter sends, it folds away
    w.send('island', state()); await wait(100);
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(400);
    w.send('island-msg', { from: { id: 'kabir', name: 'Kabir', fur: '#6d6a72', look: F[1].look }, kind: 'message', text: 'lunch at 1? the new dosa place' });
    await wait(300);
    assert.equal(await js('window.__islandState().view'), 'msg');
    await shot('f11-incoming');
    await js("(() => { const i = document.getElementById('replyInput'); i.focus(); i.value = 'yes!'; i.dispatchEvent(new Event('input')); })()");
    await wait(6500);   // longer than the slide-out stays: typing keeps it up
    assert.equal(await js('window.__islandState().view'), 'msg', 'stays while you type');
    await js("document.getElementById('replyInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))");
    assert.deepEqual(calls.pop(), ['send', 'kabir', 'message', 'yes!']);
    await wait(200);
    assert.equal(await js('window.__islandState().view'), 'closed', 'folds away after sending');

    // several at once: none replaces another. Each waits its turn; from the same friend only the newest waits
    const m = (id, name, t) => w.send('island-msg', { from: { id, name, fur: '#6d6a72' }, kind: 'message', text: t });
    m('kabir', 'Kabir', 'first one'); await wait(150);
    m('meera', 'Meera', 'from meera'); m('kabir', 'Kabir', 'kabir again'); m('kabir', 'Kabir', 'kabir newest'); await wait(200);
    assert(/first one/.test(await text()), 'the first stays up');
    await wait(6600);
    assert(/from meera/.test(await text()), 'then Meera\'s');
    await wait(6600);
    assert(/kabir newest/.test(await text()) && !/kabir again/.test(await text()), 'then Kabir\'s newest');
    await wait(6600);
    assert.equal(await js('window.__islandState().view'), 'closed', 'and then it folds away');
    // one that comes while the island is open on another page shows once it closes; one read meanwhile doesn't
    w.send('island-open', { tab: 'agents' }); await wait(300);
    m('meera', 'Meera', 'while you were in Home'); m('kabir', 'Kabir', 'read it already'); await wait(200);
    assert.equal(await js('window.__islandState().view'), 'open');
    w.send('island', state(F.slice(0, 2))); await wait(150);   // Kabir on the rail's first page
    await click('#tab-friends'); await wait(150); await click('[aria-label="Back to friends"]'); await wait(150);
    assert(await click('.pal[aria-label^="Kabir"]'), 'opens the chat with Kabir'); await wait(150);
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(1500);
    assert(/while you were in Home/.test(await text()), 'shown after the island closed');
    await wait(6600);
    assert.equal(await js('window.__islandState().view'), 'closed', 'Kabir\'s was read in the chat: not shown again: ' + (await text()).replace(/\s+/g, ' '));

    assert.deepEqual(problems, [], 'layout problems');
    console.log('PASS friends UI: chat pages instead of scrolling, reactions, mute, safety codes, add, reply from the slide-out' + (out ? ' (shots in ' + out + ')' : ''));
  } catch (e) {
    console.log('FAIL ' + e.message + (problems.length ? ' | layout: ' + problems.join(' || ') : ''));
    process.exitCode = 1;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
