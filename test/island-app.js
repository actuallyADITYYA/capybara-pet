// The island in the real app: Claude Code hook calls -> approval card -> clicks -> the answer Claude Code gets.
//   bash test/island-app.sh       (one app launch; uses a temp data folder, a temp Claude settings file and port 47910)
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-island-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47910';
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, name: 'Tester' }));
let dialogs = 0;
dialog.showMessageBox = async () => { dialogs++; return { response: 0 }; };   // "Connect"
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(60)) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } }
  throw new Error('timed out: ' + what);
}
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (code) => isl().webContents.executeJavaScript(code);
const text = () => js("document.getElementById('isl').innerText");
const click = (label) => js(`(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false;
  for (const t of ['mousedown', 'mouseup']) b.dispatchEvent(new MouseEvent(t, { bubbles: true })); b.click(); return true; })()`);
const cardId = () => js("(document.querySelector('[data-req]') || {}).dataset?.req || ''");
let lastCard = '';
async function newCard(what) { const id = await until(async () => { const c = await cardId(); return c && c !== lastCard && c; }, what); lastCard = id; return id; }
const token = () => JSON.parse(fs.readFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'))).agentToken;
function hook(body, tok = token()) {
  return fetch('http://127.0.0.1:47910/hook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capy-Token': tok }, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, body: await r.text() }));
}
const S = { session_id: 'sess-1', cwd: '/Users/t/projects/shop' };
const PR = { ...S, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run deploy' },
  permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm run deploy' }], behavior: 'allow', destination: 'localSettings' }] };

const pageErrors = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (ev, level, message) => { const m = (ev && ev.message) || message, l = (ev && ev.level) ?? level; if (l === 'error' || l === 3 || /Uncaught/.test(m)) pageErrors.push(m); });
  wc.on('render-process-gone', (_x, d) => pageErrors.push('renderer gone: ' + d.reason));
});
app.whenReady().then(async () => {
  try {
    await until(() => isl(), 'island window');
    await until(() => js('typeof window.__islandState === "function"'), 'island page');
    await js('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');   // your real mouse and clicks elsewhere don't touch it
    await until(async () => /Connect/.test(await text()) || true, 'island page');
    await wait(800);
    assert.equal(await js("document.getElementById('isl').classList.contains('open')"), false, 'starts collapsed');

    // Connect from the island: collapses first, then writes the hooks
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 10 }))");
    await until(async () => js("document.getElementById('isl').classList.contains('open')"), 'opens on hover');
    // (Home's right side shows other things when there are no agents: Connect is in Settings, Claude Code)
    isl().webContents.send('island-open', { tab: 'settings', section: 'claude' }); await wait(300);
    assert(await click('Connect'), 'Connect shown while Claude Code is not connected');
    await wait(400);
    assert.equal(await js("document.getElementById('isl').classList.contains('open')"), false, 'island collapses when Connect is clicked (so it cannot cover the dialog)');
    await until(() => fs.existsSync(process.env.CAPY_CLAUDE_SETTINGS) && JSON.parse(fs.readFileSync(process.env.CAPY_CLAUDE_SETTINGS)).hooks, 'hooks written');
    const hooks = JSON.parse(fs.readFileSync(process.env.CAPY_CLAUDE_SETTINGS)).hooks;
    const written = JSON.parse(fs.readFileSync(process.env.CAPY_CLAUDE_SETTINGS));
    assert.deepStrictEqual(Object.keys(hooks).sort(), ['Notification', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'UserPromptSubmit']);
    assert(hooks.PreToolUse.some((e) => e.matcher === 'AskUserQuestion' && e.hooks[0].timeout === 130 && /hook\?ask=1/.test(e.hooks[0].command)), "a question hook that can wait for the answer");
    assert(/X-Capy-Term/.test(hooks.Stop[0].hooks[0].command), 'hooks say which terminal the session runs in');
    assert(written.statusLine && /\/statusline/.test(written.statusLine.command), 'a status line relays the plan limits');
    assert(hooks.PermissionRequest[0].hooks[0].command.includes(token()), 'the hook carries the secret token');
    assert.equal(dialogs, 1, 'asked before writing');
    isl().webContents.send('island-open', { tab: 'agents' }); await wait(300);   // back to Home (the island reopens on the tab you were on)
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(400);

    // wrong token: refused, nothing shown
    assert.equal((await hook(PR, 'not-the-token')).status, 403);

    // a session starts, does work
    assert.equal((await hook({ ...S, hook_event_name: 'UserPromptSubmit' })).body, '', 'no opinion on prompts');
    await hook({ ...S, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/x/src/cart.ts' } });

    // allow
    let answer = hook(PR);
    await newCard('a new approval card');
    assert(/npm run deploy/.test(await text()) && /Claude Code in shop/.test(await text()));
    assert.equal(await js("document.activeElement && document.activeElement.textContent === 'Allow'"), false, 'Allow is not pre-selected');
    await click('Allow');
    assert.deepStrictEqual(JSON.parse((await answer).body), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    await until(async () => !(await js("document.getElementById('isl').classList.contains('open')")), 'closes again after answering');

    // deny
    answer = hook(PR);
    await newCard('a new approval card');
    await click('Deny');
    assert.equal(JSON.parse((await answer).body).hookSpecificOutput.decision.behavior, 'deny');

    // always -> rule for this project only
    answer = hook(PR);
    await newCard('a new approval card');
    const clicked = await click('Always allow in shop'), t0 = Date.now(), got = await answer;
    if (!got.body) throw new Error(`always: empty answer after ${Date.now() - t0}ms (clicked=${clicked}, status=${got.status})`);
    const d = JSON.parse(got.body).hookSpecificOutput.decision;
    assert.equal(d.behavior, 'allow');
    assert.deepStrictEqual(d.updatedPermissions, [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm run deploy' }], behavior: 'allow', destination: 'localSettings' }]);

    // answer in terminal -> empty answer
    answer = hook(PR);
    await newCard('a new approval card');
    await click('Answer in terminal');
    assert.equal((await answer).body, '', 'terminal fallback is an empty answer');

    // two at once: queued, "1 of 2", each answered separately
    const a1 = hook(PR), a2 = hook({ ...PR, session_id: 'sess-2', cwd: '/Users/t/projects/api', tool_input: { command: 'rm -rf dist' } });
    await newCard('first of two'); await until(async () => /1 of 2/.test(await text()), 'two requests queue up');
    await click('Deny');
    assert.equal(JSON.parse((await a1).body).hookSpecificOutput.decision.behavior, 'deny');
    await newCard('second request shown next'); assert(/rm -rf dist/.test(await text()));
    await click('Allow');
    assert.equal(JSON.parse((await a2).body).hookSpecificOutput.decision.behavior, 'allow');

    // the request goes away (answered in the terminal): card disappears
    const ctl = new AbortController();
    fetch('http://127.0.0.1:47910/hook', { method: 'POST', headers: { 'X-Capy-Token': token() }, body: JSON.stringify(PR), signal: ctl.signal }).catch(() => {});
    await newCard('a new approval card');
    ctl.abort();
    await until(async () => !/Run a command\?/.test(await text()), 'card removed when the request is cancelled');

    // Claude's question: options as buttons, the answer goes back to Claude
    const QS = { questions: [{ question: 'Which database should the shop use?', header: 'Database', multiSelect: false, options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }] }] };
    const askHttp = (body) => fetch('http://127.0.0.1:47910/hook?ask=1', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capy-Token': token() }, body: JSON.stringify(body) }).then((r) => r.text());
    let qa = askHttp({ ...S, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: QS });
    await until(async () => /Which database should the shop use\?/.test(await text()) && /Claude asks/.test(await text()), 'question card drops down');
    await click('SQLite');
    const qans = JSON.parse(await qa);
    assert.deepStrictEqual(qans.hookSpecificOutput.updatedInput.answers, { 'Which database should the shop use?': 'SQLite' }, 'Claude gets the chosen option');
    assert.equal(qans.hookSpecificOutput.permissionDecision, 'allow');
    qa = askHttp({ ...S, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: QS });
    await until(async () => /Which database/.test(await text()), 'second question');
    await js("(() => { const i = document.getElementById('q-other'); i.value = 'MySQL'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()");
    assert.equal(JSON.parse(await qa).hookSpecificOutput.updatedInput.answers['Which database should the shop use?'], 'MySQL', 'Other… sends free text');
    qa = askHttp({ ...S, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: QS });
    await until(async () => /Which database/.test(await text()), 'third question');
    await click('Answer in terminal');
    assert.equal(await qa, '', 'Answer in terminal: Claude asks there instead');

    // steps, a diff and the session view; then the finished card with Claude's last message
    const ED = { file_path: '/Users/t/projects/shop/cart.ts', old_string: 'const total = items.length;', new_string: 'const total = items.reduce(sum, 0);' };
    await hook({ ...S, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: ED });
    await hook({ ...S, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: ED });
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 10 }))");
    await until(async () => js("document.getElementById('isl').classList.contains('open')"), 'open for the sessions');
    await until(async () => js("[...document.querySelectorAll('.agent')].some((b) => /shop/.test(b.textContent))"), 'the session row');
    await js("[...document.querySelectorAll('.agent')].find((b) => /shop/.test(b.textContent)).click()");
    await until(async () => /Edit cart\.ts/.test(await text()) && /\+1/.test(await text()), 'session view: the edit with +1 −1');
    assert(await js("!!document.getElementById('open-terminal')"), 'Open terminal offered');
    await js("[...document.querySelectorAll('button.tick')].pop().click()");
    await until(async () => /items\.reduce/.test(await text()) && /items\.length/.test(await text()), 'the diff shows both lines');
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 430 }))");
    await until(async () => !(await js("document.getElementById('isl').classList.contains('open')")), 'closed again');
    await hook({ ...S, hook_event_name: 'Stop', last_assistant_message: 'Fixed the cart totals.\n\nAll tests pass.' });
    await until(async () => /Fixed the cart totals\./.test(await text()) && /finished/.test(await text()), 'finished card drops down with the last message');
    await until(async () => !(await js("document.getElementById('isl').classList.contains('open')")), 'and folds by itself', 9000);

    // plan limits from Claude Code's status line: no sign-in needed
    const sl = await fetch('http://127.0.0.1:47910/statusline', { method: 'POST', headers: { 'X-Capy-Token': token() }, body: JSON.stringify({ session_id: 'x', rate_limits: { five_hour: { used_percentage: 42, resets_at: Math.floor(Date.now() / 1000) + 3600 }, seven_day: { used_percentage: 9, resets_at: Math.floor(Date.now() / 1000) + 86400 } } }) });
    assert.equal(sl.status, 204);
    assert.equal((await fetch('http://127.0.0.1:47910/statusline', { method: 'POST', body: '{}' })).status, 403, 'the status line needs the token too');
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 10 }))");
    await until(async () => js("document.getElementById('isl').classList.contains('open')"), 'open for usage');
    await js("document.getElementById('tab-usage').click()");
    await until(async () => /42% used/.test(await text()) && /9% used/.test(await text()), 'Usage shows the status-line limits, with no sign-in turned on');
    // the coloured 5-hour pill sits in the header on every tab and opens Usage
    await js("document.getElementById('tab-home').click()");
    await until(async () => js("(() => { const p = document.getElementById('usage-pill'); return !!p && /^42%/.test(p.textContent) && p.style.getPropertyValue('--c') === 'var(--leaf)'; })()"), 'green 42% pill on Home');
    await js("document.getElementById('usage-pill').click()");
    await until(async () => js("document.getElementById('tab-usage').classList.contains('on')"), 'the pill opens Usage');
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 430 }))");

    // safe edits: a status line you already had keeps working; nothing is written if the file changed during the preview
    const cs = process.env.CAPY_CLAUDE_SETTINGS;
    const mine = JSON.parse(fs.readFileSync(cs)); mine.statusLine = { type: 'command', command: 'echo my-status', padding: 1 }; fs.writeFileSync(cs, JSON.stringify(mine));
    await click('Connect').catch(() => {});
    require('electron').ipcMain.emit('noop');
    const main = require('electron').BrowserWindow;
    await isl().webContents.executeJavaScript("pet.island('connect-claude')");
    await until(() => /\/statusline/.test(JSON.parse(fs.readFileSync(cs)).statusLine.command), 'status line now relays');
    const after = JSON.parse(fs.readFileSync(cs));
    assert.equal(after.statusLine.padding, 1, 'the other status-line fields stay');
    assert.equal(fs.readFileSync(path.join(process.env.CAPY_USER_DATA, 'statusline-previous.sh'), 'utf8').trim(), 'echo my-status', 'your status line is kept and still runs');
    assert(fs.existsSync(cs + '.capybara-backup'), 'backup saved');
    const shown = require('child_process').execFileSync('/bin/sh', ['-c', after.statusLine.command], { input: '{}' }).toString().trim();
    assert.equal(shown, 'my-status', 'the relay still prints your status line');
    dialog.showMessageBox = async () => { fs.writeFileSync(cs, JSON.stringify({ ...after, model: 'changed-meanwhile' })); return { response: 0 }; };
    let errorShown = '';
    dialog.showErrorBox = (_t, m) => { errorShown = m; };
    const beforeWrite = fs.readFileSync(cs, 'utf8');
    await isl().webContents.executeJavaScript("pet.island('connect-claude')");
    await until(() => errorShown, 'refuses when the file changed during the preview');
    assert(/changed while you were deciding/.test(errorShown));
    assert.equal(JSON.parse(fs.readFileSync(cs)).model, 'changed-meanwhile', 'the other change is left alone, nothing overwritten');
    dialog.showMessageBox = async () => { dialogs++; return { response: 0 }; };

    // island off -> requests are not held at all
    await require('electron').ipcMain.emit('noop');
    await wait(100);
    assert.deepStrictEqual(pageErrors, [], 'no errors in the island page');
    console.log('PASS island: connect, token, allow, deny, always (project-only), terminal fallback, queue, cancel, questions, steps and diffs, finished card, status-line limits, safe edits');
  } catch (e) {
    if (pageErrors.length) console.log('FAIL page errors:', JSON.stringify(pageErrors.slice(0, 5)));
    console.log('FAIL', e.message, (e.stack || '').split('\n').find((l) => l.includes('island-app.js')));
    process.exitCode = 1;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
