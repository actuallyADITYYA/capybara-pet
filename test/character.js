// Section B in the real app: his states (searching, error, out of juice, a question or a request), emotes (proud,
// wink, annoyed), three quick pokes, and the hop into the notch and back. Real Claude Code hook calls drive it.
//   npx electron test/character.js [screenshot dir]
const { app, BrowserWindow, screen } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-char-'));
const out = process.argv.length > 2 && !process.argv.at(-1).endsWith('.js') ? path.resolve(process.argv.at(-1)) : null;
if (out) { fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true }); }
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47915';
fs.mkdirSync(process.env.CAPY_USER_DATA);
const settingsFile = path.join(process.env.CAPY_USER_DATA, 'settings.json');
const HOME = { x: 300, y: 500 };
fs.writeFileSync(settingsFile, JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, name: 'Tester', position: HOME, sound: false }));
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(40)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const win = (title) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === title);
const petW = () => win('Capybara'), isl = () => win('Capybara island');
const pet = () => petW().webContents.executeJavaScript('window.__petState()');
const ijs = (c) => isl().webContents.executeJavaScript(c);
const token = () => JSON.parse(fs.readFileSync(settingsFile)).agentToken;
const hook = (body, q = '') => fetch('http://127.0.0.1:47915/hook' + q, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capy-Token': token() }, body: JSON.stringify({ session_id: 'b1', cwd: '/Users/t/projects/shop', ...body }) });
const save = (patch) => ijs(`window.pet.saveSettings(${JSON.stringify(patch)})`);
let n = 0;
async function shot(name) {
  if (!out) return;
  await wait(120);
  fs.writeFileSync(path.join(out, String(++n).padStart(2, '0') + '-' + name + '.png'), (await petW().webContents.capturePage()).toPNG());
}
async function islandShot(name) {
  if (!out) return;
  const r = await ijs("(() => { const b = document.getElementById('isl').getBoundingClientRect(); return { x: Math.floor(b.left), width: Math.ceil(b.width), height: Math.ceil(b.bottom) + 2 }; })()");
  fs.writeFileSync(path.join(out, String(++n).padStart(2, '0') + '-island-' + name + '.png'), (await isl().webContents.capturePage({ x: r.x, y: 0, width: r.width, height: r.height })).toPNG());
}
const near = (b, p) => Math.abs(b.x - p.x) <= 2 && Math.abs(b.y - p.y) <= 2;

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const done = [];
  try {
    await until(() => petW() && isl(), 'windows');
    await wait(1500);
    await until(async () => typeof (await pet()).mood !== 'undefined', 'pet page ready');
    await ijs('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');
    await shot('idle');
    // settings from before he could live in the island: he stays on the desktop, and Home never shows a second him
    assert.equal(petW().isVisible(), true, 'an upgrade keeps him on the desktop');
    isl().webContents.send('island-open', { tab: 'agents' });
    await until(() => ijs("!!document.getElementById('put-back')"), 'Home shows his empty spot, not him');
    assert.equal(await ijs("!!document.querySelector('.card.me .stagecv')"), false, 'never in two places at once');
    await ijs("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await wait(400);

    /* pokes: three quick ones and the world spins; once more and he's had enough */
    for (let i = 0; i < 3; i++) { await petW().webContents.executeJavaScript('window.__poke()'); await wait(300); }
    assert.equal((await pet()).dizzy, true, 'three pokes inside 1.7 s: dizzy');
    assert.equal((await pet()).eyeMode, 'spiral');
    await shot('dizzy');
    await petW().webContents.executeJavaScript('window.__poke()');
    await until(async () => (await pet()).annoyed, 'poked while dizzy: annoyed');
    let p = await until(async () => { const x = await pet(); return x.eyeMode === 'flat' && x; }, 'the annoyed face is drawn');
    assert.equal(p.dizzy, false, 'annoyance ends the dizziness');
    assert.deepEqual([p.eyeMode, p.brow, p.flip === !p.faces], ['flat', 'cross', true], 'flat eyes, brows down, turned away');
    await wait(400); await shot('annoyed');
    await until(async () => !(await pet()).annoyed, 'calms down', 4000);
    // slow pokes don't spin him, but six in ten seconds do annoy him
    for (let i = 0; i < 5; i++) { await petW().webContents.executeJavaScript('window.__poke()'); await wait(900); assert.equal((await pet()).annoyed, false, 'calm pokes after calming down'); assert.equal((await pet()).dizzy, false, 'slow pokes: no spin'); }
    await petW().webContents.executeJavaScript('window.__poke()');
    await until(async () => (await pet()).annoyed, 'six pokes: annoyed');
    await until(async () => !(await pet()).annoyed, 'calms down again', 4000);
    done.push('pokes: dizzy, annoyed');

    /* states from Claude Code */
    await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'look it up' });
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'WebSearch', tool_input: { query: 'capybara' } });
    await until(async () => (await pet()).mood === 'searching' && (await pet()).scholar, 'searching: monocle and moustache');
    await wait(500); await shot('searching');
    assert.equal(await ijs("document.getElementById('isl').classList.contains('open')"), false);
    await hook({ hook_event_name: 'PostToolUse', tool_name: 'WebSearch', tool_input: { query: 'capybara' } });
    await until(async () => (await pet()).mood === null, 'search over');
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'Grep', tool_input: { pattern: 'cart' } });
    await until(async () => (await pet()).mood === 'searching', 'grep counts as searching');
    await hook({ hook_event_name: 'PostToolUse', tool_name: 'Grep', tool_input: { pattern: 'cart' } });
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/x/a.js', old_string: 'a', new_string: 'b' } });
    await wait(300);
    assert.equal((await pet()).mood, null, 'an edit is not a search');

    await hook({ hook_event_name: 'StopFailure', error: 'API error' });
    await until(async () => (await pet()).mood === 'error' && (await pet()).eyeMode === 'flat', 'error: flat eyes');
    await until(async () => (await pet()).sign === 'cloud', 'then his own rain cloud', 3000);
    await wait(500); await shot('error');
    await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'again' });
    await until(async () => (await pet()).mood === null, 'a new prompt clears the error');

    await hook({ hook_event_name: 'Notification', notification_type: 'rate_limit', message: 'Usage limit reached, resets at 5pm' });
    await until(async () => (await pet()).mood === 'limited', 'out of juice');
    await until(async () => { const x = await pet(); return x.eyeMode === 'tired' && x.bags && x.sign === 'battery'; }, 'tired eyes, rings, a flat battery', 1000);
    await shot('limited');
    await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'later' });
    await until(async () => (await pet()).mood === null, 'limit cleared');
    done.push('searching, error, out of juice');

    /* emotes: proud after a push, not after a failed one */
    await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git push origin main' }, tool_response: { stdout: 'main -> main' } });
    await until(async () => (await pet()).emote === 'proud', 'proud of a push');
    await wait(500); await shot('proud');
    await wait(2100);
    await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git push' }, tool_response: { stderr: '! [rejected] main -> main (fetch first)' } });
    await wait(400);
    assert.equal((await pet()).emote, null, 'a rejected push is nothing to be proud of');
    done.push('proud');

    /* the hop: a request comes in, he flies into the notch, lands in the card, and goes home once it's answered */
    const home = petW().getBounds();
    assert(near(home, HOME), 'at home: ' + JSON.stringify(home));
    const req = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run deploy' } });
    await until(async () => (await pet()).fly === 'up', 'takes off');
    await wait(150); await shot('take-off');
    await until(async () => (await ijs('document.querySelector(".askpet .head") && getComputedStyle(document.querySelector(".askpet .head")).visibility')) === 'hidden', 'not in the card until he gets there', 2000);
    await until(() => !petW().isVisible(), 'gone into the notch', 3000);
    const ib = isl().getBounds();
    // macOS keeps ordinary windows under the menu bar: he goes as high as it allows, centred under the notch,
    // where the open island covers him as he shrinks into it
    const pb = petW().getBounds(), wa = screen.getDisplayMatching(ib).workArea;
    assert(Math.abs(pb.x + pb.width / 2 - (ib.x + ib.width / 2)) <= 2 && pb.y <= wa.y + 2, 'he went up to the notch: ' + JSON.stringify(pb));
    await until(() => ijs("!!document.querySelector('.askpet .head.landed')"), 'lands in the card');
    await wait(250); await islandShot('landing');
    await wait(500);
    assert.equal(await ijs("getComputedStyle(document.querySelector('.askpet .head')).visibility"), 'visible');
    await ijs("(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === 'Allow'); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); })()");
    assert.match(await (await req).text(), /allow/);
    await until(() => petW().isVisible(), 'comes back out');
    await until(async () => (await pet()).fly === 'down', 'falling home');
    await wait(250); await shot('falling');
    await until(async () => (await pet()).fly === null && near(petW().getBounds(), home), 'landed at home', 3000);
    await until(async () => (await pet()).emote === 'wink', 'a wink for answering');
    done.push('hop into the notch and back');

    /* answered while he's still on his way up: he turns around */
    const req2 = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } });
    await until(async () => (await pet()).fly === 'up', 'takes off again');
    const id = await until(() => ijs("(document.querySelector('[data-req]') || {}).dataset?.req || ''"), 'card');
    await ijs(`window.pet.island('settle', ${JSON.stringify(id)}, 'deny', document.querySelector('[data-req]') && '')`).catch(() => {});
    await ijs("(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === 'Deny'); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); })()");
    await req2;
    await until(async () => (await pet()).fly === null && petW().isVisible() && near(petW().getBounds(), home), 'back home, never stuck in the notch', 5000);
    done.push('answered mid-flight');

    /* a question flies him up too */
    const q = hook({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which database?', header: 'DB', multiSelect: false, options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] } }, '?ask=1');
    await until(() => !petW().isVisible(), 'up for a question', 4000);
    await until(() => ijs("!!document.querySelector('.qcard .head.landed') || !!document.querySelector('.askpet .head.landed')"), 'lands in the question card');
    await ijs("(() => { const b = [...document.querySelectorAll('.qopt')].find((x) => /Postgres/.test(x.textContent)); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); })()");
    assert.match(await (await q).text(), /Postgres/);
    await until(async () => (await pet()).fly === null && petW().isVisible() && near(petW().getBounds(), home), 'home after the question', 5000);
    done.push('question');

    /* hop off: he stays on the desktop and asks from there with a sign */
    await save({ hopToIsland: false });
    await wait(200);
    const req3 = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' } });
    await until(async () => (await pet()).mood === 'approval' && (await pet()).sign === 'bang', 'asks from the desktop');
    assert.equal(petW().isVisible(), true); assert.equal((await pet()).fly, null);
    assert.equal(await ijs("getComputedStyle(document.querySelector('.askpet .head')).visibility"), 'visible', 'the card shows him at once');
    await wait(300); await shot('approval-here');
    await ijs("(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === 'Allow'); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); })()");
    await req3;
    await until(async () => (await pet()).mood === null, 'mood cleared');
    const q2 = hook({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Tabs or spaces?', header: 'Style', multiSelect: false, options: [{ label: 'Tabs' }, { label: 'Spaces' }] }] } }, '?ask=1');
    await until(async () => (await pet()).mood === 'question' && (await pet()).sign === 'ask', 'a question: tilt and a "?"');
    await wait(400); await shot('question-here');
    await ijs("(() => { const b = [...document.querySelectorAll('.qopt')].find((x) => /Spaces/.test(x.textContent)); b.click(); })()");
    await q2;
    done.push('hop off: asks from the desktop');

    /* reactions off: no moods, no flights */
    await save({ hopToIsland: true, agentReactions: false });
    await wait(200);
    const req4 = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } });
    await wait(900);
    p = await pet();
    assert.deepEqual([p.mood, p.fly, petW().isVisible()], [null, null, true], 'reactions off: he stays put');
    await ijs("(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === 'Allow'); b.click(); })()");
    await req4;
    done.push('reactions off');

    console.log('PASS character: ' + done.join(', '));
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 4).join('\n'));
  }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* the app may still be writing; it's a temp folder */ }
  app.exit(0);
});
