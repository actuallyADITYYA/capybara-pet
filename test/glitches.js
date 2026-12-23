// Glitches found by reading and using the app (December 2026), each reproduced in the real app: nothing you type gets
// lost or lands in the wrong chat, nothing that finished stays on screen, nothing piles up behind a hidden window.
// Every check runs, so one failure doesn't hide the next.   npx electron test/glitches.js
const { app, BrowserWindow, screen } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-glitches-')), PORT = 47963;
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: String(PORT), CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json'), CAPY_TEST_NP_STREAM: path.join(dir, 'np') });
fs.mkdirSync(process.env.CAPY_USER_DATA);
const settingsFile = path.join(process.env.CAPY_USER_DATA, 'settings.json');
fs.writeFileSync(settingsFile, JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, lives: 'island', name: 'Josh', sound: false, stretchEvery: 0, waterEvery: 0 }));
const realNow = Date.now; let skip = 0; Date.now = () => realNow() + skip;   // jump ahead without waiting
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) { for (const t0 = realNow(); realNow() - t0 < ms; await wait(50)) { try { if (await fn()) return; } catch (e) { /* not yet */ } } throw new Error('timed out: ' + what); }
const win = (t) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith(t));
const isl = () => win('/island.html');
const js = (c) => isl().webContents.executeJavaScript(c);
const st = () => js('window.__islandState()');
const push = (ch, d) => isl().webContents.send(ch, d);
const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) throw new Error('missing ' + ${JSON.stringify(sel)}); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); })()`);
const type = async (id, text) => { for (const c of text) { await js(`(() => { const e = document.getElementById('${id}'); e.focus(); if (e.value.length < e.maxLength) e.value += ${JSON.stringify(c)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(60); } };
const val = (id) => js(`(document.getElementById('${id}') || {}).value`);
const esc = async () => { await js("document.activeElement.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await until(async () => (await st()).view === 'closed', 'closed'); };
const F = (id, name, o = {}) => ({ id, name, online: true, status: 'available', fur: '#a76c4c', ready: true, visits: true, ...o });
const state = (o = {}) => ({ me: { name: 'Josh', fur: '#a76c4c', status: 'available', statusMode: 'auto' }, claude: true, approvals: true, version: '9.9.9', agents: { sessions: [], pending: [], questions: [] }, friends: { enabled: true, connected: true, me: { id: 'me', code: 'CAPY-AAAAAA' }, friends: [F('m', 'Meera'), F('k', 'Kabir')], requests: [], sent: [], chats: {} }, ...o });
const token = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8')).agentToken;
const hook = (body, chunks) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port: PORT, path: '/hook', method: 'POST', headers: { 'X-Capy-Token': token(), 'Content-Type': 'application/json' } }, (x) => { x.resume(); x.on('end', res); }); r.on('error', rej);
  const b = Buffer.from(JSON.stringify(body)); if (!chunks) return r.end(b);
  const at = b.indexOf(Buffer.from('é')) + 1; r.write(b.subarray(0, at)); setTimeout(() => r.end(b.subarray(at)), 120);
});

const checks = {
  'an "Other…" answer survives an update while you type it': async () => {
    const q = { agents: { sessions: [], pending: [], questions: [{ id: 'q1', project: 'shop', questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] }] } };
    push('island', state(q)); await until(() => js("!!document.getElementById('q-other')"), 'the question');
    await type('q-other', 'neither'); push('island', state(q)); await wait(200);
    const v = await val('q-other'); push('island', state()); await wait(200);
    assert.equal(v, 'neither');
  },
  'a message being typed stays with its friend': async () => {
    push('island-open', { tab: 'friends', friend: 'm' }); await until(() => js("!!document.getElementById('sayInput')"), 'the chat');
    await type('sayInput', 'for Meera'); push('island-open', { tab: 'friends', friend: 'k' }); await wait(200);
    const k = await val('sayInput'); push('island-open', { tab: 'friends', friend: 'm' }); await wait(200); const m = await val('sayInput');
    await js("(() => { const e = document.getElementById('sayInput'); e.value = ''; e.dispatchEvent(new Event('input')); })()");
    assert.deepEqual([k, m], ['', 'for Meera']);
  },
  'a message sent too soon after the last stays in the box': async () => {
    const cool = state(); cool.friends.friends[0].cool = { message: { at: Date.now() + 60000, gap: 60000 } };
    push('island', cool); push('island-open', { tab: 'friends', friend: 'm' }); await wait(200);
    await type('sayInput', 'second'); await js("document.getElementById('sayInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))"); await wait(200);
    const v = await val('sayInput'); await js("(() => { const e = document.getElementById('sayInput'); e.value = ''; e.dispatchEvent(new Event('input')); })()"); push('island', state());
    assert.equal(v, 'second');
  },
  'a request that interrupts you gives your tab back': async () => {
    push('island', state()); push('island-open', { tab: 'friends', friend: 'm' }); await wait(200); await type('sayInput', 'half a');
    push('island', state({ agents: { sessions: [], questions: [], pending: [{ id: 'p9', fp: 'x', project: 'shop', tool: 'Bash', title: 'Run a command?', detail: 'ls' }] } })); await until(async () => (await st()).waiting === 1, 'request');
    push('island', state()); await wait(250);
    const s = await st(), v = await val('sayInput'); await js("(() => { const e = document.getElementById('sayInput'); if (e) { e.value = ''; e.dispatchEvent(new Event('input')); } })()");
    assert.deepEqual([s.page, v], ['friends', 'half a']);
  },
  'a new timed message survives setting its time first': async () => {
    push('island-open', { tab: 'settings', section: 'reminders' }); await until(() => js("!!document.getElementById('msg-add')"), 'reminders');
    await click('#msg-add'); await wait(100);
    await js("(() => { const e = document.getElementById('msg-time-0'); e.value = '14:15'; e.dispatchEvent(new Event('change', { bubbles: true })); })()"); await wait(400);
    const there = await js("!!document.getElementById('msg-text-0')"); if (there) { await type('msg-text-0', 'Standup'); await wait(700); }
    assert.ok(there, 'the row went away');
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).messages, [{ time: '14:15', text: 'Standup' }]);
    await click('.mline .iconbtn'); await wait(300);
  },
  'a space at the end of a name isn\'t eaten while you pause': async () => {
    push('island-open', { tab: 'settings', section: 'general' }); await until(() => js("!!document.getElementById('set-name')"), 'general');
    await type('set-name', ' '); await wait(700); const v = await val('set-name'); await type('set-name', 'R'); await wait(600);
    assert.equal(v, 'Josh '); assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).name, 'Josh R');
  },
  'a colour can be typed letter by letter': async () => {
    push('island-open', { tab: 'settings', section: 'look' }); await until(() => js("!!document.getElementById('furColor-any')"), 'look'); await click('#furColor-any'); await wait(150);
    await js("document.getElementById('furColor-custom').value = ''"); await type('furColor-custom', '12a4b6'); await wait(500);
    const v = await val('furColor-custom'), saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).furColor;
    assert.deepEqual([v.replace('#', ''), saved], ['12a4b6', '#12a4b6']);
  },
  'unread goes when the friend does': async () => {
    push('island', state()); await esc(); push('island-msg', { from: { id: 'k', name: 'Kabir' }, kind: 'message', text: 'hi', quiet: true }); await wait(100);
    const s = state(); s.friends.friends = [F('m', 'Meera')]; push('island', s); push('island-open', { tab: 'usage' }); await wait(200);
    const badge = await js("(document.querySelector('#tab-friends .badge') || {}).textContent || ''"); push('island', state()); await esc();
    assert.equal(badge, '');
  },
  'a reminder waits for the message you\'re reading': async () => {
    push('island-msg', { from: { id: 'm', name: 'Meera' }, kind: 'message', text: 'lunch?' }); await until(() => js("!!document.getElementById('replyInput')"), 'the message');
    push('island-reminder', { kind: 'water', text: 'Sip' }); push('island-reminder', { kind: 'message', text: 'Standup' }); await wait(200);
    const still = await js("!!document.getElementById('replyInput')"); await esc(); assert.ok(still, 'the message was replaced');
    const seen = []; for (let i = 0; i < 2; i++) { await until(() => js("!!document.getElementById('reminder-ok')"), 'reminder ' + (i + 1), 4000); seen.push(await js("document.querySelector('.msg .t b').textContent")); await click('#reminder-ok'); await wait(150); }
    assert.deepEqual(seen, ['Sip', 'Standup']);
  },
  'a reminder isn\'t lost while the island is open': async () => {
    push('island-open', { tab: 'usage' }); await wait(150); push('island-reminder', { kind: 'stretch', text: 'Stretch now' }); await wait(200);
    await esc(); await until(() => js("!!document.getElementById('reminder-ok')"), 'the reminder', 4000); await click('#reminder-ok');
  },
  'accents split between two network packets arrive whole': async () => {
    await hook({ hook_event_name: 'UserPromptSubmit', session_id: 'u1', cwd: '/x/shop', prompt: 'the café' }, true); await wait(300);
    const text = await js("(async () => { document.querySelector('.bar, .restline'); return JSON.stringify(document.title); })()"); void text;
    push('island-open', { tab: 'agents' }); await wait(300); const row = await js("document.querySelector('.agents') ? document.querySelector('.agents').textContent : ''");
    await click('button.agent'); await wait(150); const steps = await js("document.querySelector('.ticker').textContent"); await esc(); await hook({ hook_event_name: 'SessionEnd', session_id: 'u1' });
    assert.ok((row + steps).includes('the café'), row + ' / ' + steps);
  },
  'a session that stopped with an error leaves after a minute': async () => {
    await hook({ hook_event_name: 'StopFailure', session_id: 'e1', cwd: '/x/shop', error: 'boom' }); await wait(200);
    const shown = await js("document.getElementById('isl').textContent.includes('Error')"); skip += 61000; await wait(6500);
    const still = await js("document.getElementById('isl').textContent.includes('Error')"); await hook({ hook_event_name: 'SessionEnd', session_id: 'e1' });
    assert.deepEqual([shown, still], [true, false]);
  },
  'closing a session takes its request with it': async () => {
    const r = hook({ hook_event_name: 'PermissionRequest', session_id: 'c1', cwd: '/x/shop', tool_name: 'Bash', tool_input: { command: 'ls' } }); await until(async () => (await st()).waiting === 1, 'the request');
    await hook({ hook_event_name: 'SessionEnd', session_id: 'c1' }); await wait(300); const n = (await st()).waiting;
    if (n) await js("[...document.querySelectorAll('.asklinks button')].pop().click()"); await r; assert.equal(n, 0);
  },
  'nothing piles up behind his hidden window': async () => {
    const w = win('/index.html'); let n = 0; const real = w.webContents.send; w.webContents.send = function (ch, ...a) { if (['cursor', 'key', 'wheel'].includes(ch)) n++; return real.call(this, ch, ...a); };
    const real2 = screen.getCursorScreenPoint; let x = 0; screen.getCursorScreenPoint = () => ({ x: 600 + (x++ % 50), y: 600 }); await wait(600);
    screen.getCursorScreenPoint = real2; w.webContents.send = real; assert.equal(w.isVisible(), false); assert.ok(n < 3, n + ' messages in 0.6 s');
  },
  'a full disk never empties the settings': async () => {
    const real = fs.writeFileSync; fs.writeFileSync = (f, ...a) => { if (String(f).includes('settings.json')) { real(f, ''); throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } return real(f, ...a); };
    await js("pet.saveSettings({ waterEvery: 30 })"); fs.writeFileSync = real; assert.ok(fs.readFileSync(settingsFile, 'utf8').length > 100, 'settings.json is empty'); await js("pet.saveSettings({ waterEvery: 0 })");
  },
  'after you click a card away, the next one still leaves by itself': async () => {
    await js("pet.saveSettings({ lives: 'desktop' })"); await until(() => win('/index.html').isVisible(), 'on the desktop'); await wait(1500);
    global.__capyFire('message', 'one'); await until(() => win('/card.html') && win('/card.html').isVisible(), 'the card'); await wait(300);
    const c = (s) => win('/card.html').webContents.executeJavaScript(s);
    await c("document.getElementById('card').dispatchEvent(new MouseEvent('mouseenter')); document.getElementById('act').click()"); await until(() => !win('/card.html').isVisible(), 'gone'); await wait(600);
    global.__capyFire('message', 'two'); await until(() => win('/card.html').isVisible(), 'the second'); await until(() => !win('/card.html').isVisible(), 'the second leaves by itself', 11000);
  },
};
app.whenReady().then(async () => {
  let bad = 0;
  try {
    await until(() => isl() && !isl().webContents.isLoading(), 'the island', 10000); await wait(2500);
    await js('window.__keepOpenOnBlur = true; window.__syntheticOnly = true');
    for (const [name, fn] of Object.entries(checks)) { try { await Promise.race([fn(), wait(25000).then(() => { throw new Error('took too long'); })]); console.log('PASS ' + name); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + e.message.replace(/\s+/g, ' ').slice(0, 220)); try { push('island', state()); await esc(); } catch (x) { /* next */ } } }
  } catch (e) { bad++; console.log('FAIL ' + e.message); }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(bad ? 1 : 0);
});
