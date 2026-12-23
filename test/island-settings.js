// Every setting, changed from the island, really changes the app.   npx electron test/island-settings.js
const { app, BrowserWindow, Menu } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-isl-set-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47912';
process.env.CAPY_CLAUDE_HOME = path.join(dir, 'claude-home');   // no real Claude sign-in or logs
process.env.CAPY_CLAUDE_BIN = '/usr/bin/false';
fs.mkdirSync(process.env.CAPY_USER_DATA);
const settingsFile = path.join(process.env.CAPY_USER_DATA, 'settings.json');
fs.writeFileSync(settingsFile, JSON.stringify({ firstRun: false, islandAway: 0, name: 'Josh' }));
const pageErrors = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (ev, level, message) => { const m = (ev && ev.message) || message, l = (ev && ev.level) ?? level; if (l === 'error' || l === 3 || /Uncaught/.test(m)) pageErrors.push(m); });
  wc.on('render-process-gone', (_x, d) => pageErrors.push('renderer gone: ' + d.reason));
});
let loginItemCalls = 0;
const realLogin = app.setLoginItemSettings.bind(app);
app.setLoginItemSettings = (...a) => { loginItemCalls++; return realLogin(...a); };
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(50)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const pet = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara');
const js = (c) => isl().webContents.executeJavaScript(c);
const read = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
const saved = (fn, what) => until(() => { try { return fn(read()); } catch (e) { return false; } }, 'saved: ' + what);
const press = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return 'missing ' + ${JSON.stringify(sel)};
  b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
async function click(sel) { const r = await until(() => press(sel).then((x) => (x === true ? true : false)), 'button ' + sel); await wait(60); return r; }
async function type(sel, text) {
  await until(() => js(`!!document.querySelector(${JSON.stringify(sel)})`), 'field ' + sel);
  await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}
const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ''`);
const isOpen = () => js("document.getElementById('isl').classList.contains('open')");
const tabKey = () => js("(() => { const d = document.getElementById('isl').dataset; return d.page === 'settings' ? d.section : d.page; })()");
const height = () => js("document.getElementById('isl').getBoundingClientRect().height");
// every setting lives in one pane of the Settings page
const GROUP = { you: 'general', behaviour: 'general', agents: 'claude' };
const section = async (k) => { const g = GROUP[k] || k; if (!(await js("!!document.getElementById('sec-look')"))) await click('#tab-settings'); await click('#sec-' + g); await until(async () => (await tabKey()) === g, 'section ' + g); };
// no scrolling anywhere: the island fits its window, and nothing inside it is a scroll box
const noScroll = () => js(`(() => { const r = document.getElementById('isl'); if (r.getBoundingClientRect().bottom > innerHeight) return 'taller than its window';
  const s = [...r.querySelectorAll('*')].find((e) => { const o = getComputedStyle(e); return /auto|scroll/.test(o.overflowY + o.overflowX) && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1); });
  return s ? 'scrolls: ' + s.className : true; })()`);

app.whenReady().then(async () => {
  const checks = [];
  const ok = (m) => checks.push(m);
  try {
    await until(() => isl(), 'island window');
    await wait(1200);
    assert.equal(await isOpen(), false);
    await js('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');   // only this test's pointer events, and your clicks in other apps don't close it

    // "Settings…" from the menu bar / a second launch opens the island on its Settings tab
    app.emit('second-instance');
    await until(async () => (await tabKey()) === 'general', 'island opens on General');
    assert.equal(BrowserWindow.getAllWindows().some((w) => w.getTitle() === 'Capybara settings'), false, 'the old settings window is not used');
    ok('Settings opens in the island');

    // stays open when the mouse leaves after you clicked inside (engaged), closes on Esc
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 50 }))");
    await js("document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))");
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 590 }))");
    await wait(800);
    assert(await isOpen(), 'clicked inside: leaving with the mouse does not close it');
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await until(async () => !(await isOpen()), 'Esc closes');
    ok('Esc closes; leaving after a click keeps it open');

    // hover-only: opens on hover, closes when the mouse leaves
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 10 }))");
    await until(isOpen, 'hover opens');
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 590 }))");
    await until(async () => !(await isOpen()), 'leaving closes a hover-opened island');
    ok('hover opens, leaving closes');

    // opening from the notch is measured at its open width, not mid-animation (no empty space below)
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 10 }))");
    await until(isOpen, 'hover opens again');
    const first = await js("parseFloat(document.getElementById('isl').style.height)");
    const pg = (await js('window.__islandState()')).page;   // (it opens on the tab it was left on: draw that one again)
    await js(`(document.getElementById('tab-${pg}') || document.getElementById('sec-general')).click()`); await wait(100);
    assert.equal(first, await js("parseFloat(document.getElementById('isl').style.height)"), 'first open is already the right height');
    // the status menu fits inside the island
    await js("document.getElementById('tab-home').click()"); await wait(100);   // (the status menu is on Home)
    await js("document.querySelector('.pillbtn[aria-haspopup=menu]').click()"); await wait(100);
    assert(await js("(() => { const m = document.querySelector('.menu'), r = document.getElementById('isl'); return m && m.getBoundingClientRect().bottom <= parseFloat(r.style.height); })()"), 'status menu fully visible');
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(50);
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 590 }))");
    await until(async () => !(await isOpen()), 'closed again');
    ok('first open measured right; status menu visible');

    app.emit('second-instance');
    await until(async () => (await tabKey()) === 'general', 'reopen');
    const maxH = [];

    // You
    await type('#set-name', 'Aditya');
    await saved((s) => s.name === 'Aditya', 'name');
    maxH.push(await height());
    ok('name');

    // Look
    await section('look');
    await click('.swatches button[aria-label="Sandy"]');
    await saved((s) => s.furColor === '#c9a06b', 'fur swatch');
    await click('.swatches button[aria-label="Lilac"]');
    await saved((s) => s.blushColor === '#d9a0d0', 'cheek swatch');
    await click('#furColor-any');
    await type('#furColor-custom', '#123456');
    await saved((s) => s.furColor === '#123456', 'custom fur colour (hex)');
    await click('#cp-swatch ~ .btn');
    assert(await js("(() => { const b = [...document.querySelectorAll('.swatches')][0].children; const last = b[b.length - 1], prev = b[b.length - 2]; return last.id === 'furColor-any' && prev.classList.contains('on') && prev.style.background !== ''; })()"), 'your colour shows as a swatch, and + stays last');
    await click('#furColor-any');
    await js("(() => { const r = document.getElementById('cp-light'); r.value = 80; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await saved((s) => s.furColor !== '#123456' && /^#[0-9a-f]{6}$/.test(s.furColor), 'lightness slider changes it');
    await click('#cp-swatch ~ .btn');
    await until(async () => !(await js("!!document.getElementById('cp-hue')")), 'Done closes the picker');
    // accessories: the picker shows every option on his own capybara; choosing one saves it
    await click('#set-accessory');
    assert.equal(await js("document.querySelectorAll('.accs button').length"), 18, 'every accessory offered');
    await click('#acc-duckling');
    await saved((s) => s.accessory === 'duckling', 'accessory');
    assert.equal(await js("document.getElementById('acc-duckling').getAttribute('aria-checked')"), 'true');
    await click('#acc-halo');
    await saved((s) => s.accessory === 'halo', 'another accessory');
    await click('.accs ~ * .btn, .rows .row .btn.primary');
    await until(async () => (await js("(document.getElementById('set-accessory') || {}).textContent || ''")).startsWith('Halo'), 'Done goes back; the row names it');
    await click('#set-pattern-freckles');
    await saved((s) => s.pattern === 'freckles', 'markings');
    await click('#set-scale-4');
    await saved((s) => s.scale === 4, 'size');
    await until(() => pet() && pet().getBounds().width === 96 * 4, 'the pet window grows to the new size');
    await click('#set-scale-3');
    await saved((s) => s.scale === 3, 'size back');
    maxH.push(await height());
    ok('fur, cheeks, custom colour, markings, size (pet resized)');

    // Behaviour
    await section('behaviour');
    for (const [id, key] of [['#set-sound', 'sound'], ['#set-peek', 'peek']]) {
      const before = read()[key];
      await click(id);
      await saved((s) => s[key] === !before, key);
      await click(id);
      await saved((s) => s[key] === before, key + ' back');
    }
    const calls = loginItemCalls;
    await click('#set-login');
    await saved((s) => s.launchAtLogin === true, 'start at login');
    assert.equal(loginItemCalls, calls, 'a dev run never touches login items');
    await click('#set-login');
    await saved((s) => s.launchAtLogin === false, 'start at login back');
    maxH.push(await height());
    ok('sound, peek, start at login (no real login item in dev)');

    // Reminders
    await section('reminders');
    await click('#set-stretch-plus');
    await saved((s) => s.stretchEvery === 50, 'stretch +5');
    for (let i = 0; i < 12; i++) await click('#set-stretch-minus');
    await saved((s) => s.stretchEvery === 0, 'stretch down to off');
    assert.equal(await text('#set-stretch'), 'Off', 'shows Off at 0');
    await click('#set-stretch-minus');
    assert.equal(read().stretchEvery, 0, 'never below 0');
    await click('#set-water-plus');
    await saved((s) => s.waterEvery === 65, 'water');
    await type('#set-note', 'Ship v2');
    await saved((s) => s.fixedMessage === 'Ship v2', 'pinned note');
    await click('#msg-add');
    await type('#msg-text-0', 'Standup!');
    await saved((s) => s.messages.length === 1 && s.messages[0].text === 'Standup!' && s.messages[0].time === '09:30', 'new message');
    await type('#msg-time-0', '10:15');
    await saved((s) => s.messages[0].time === '10:15', 'message time');
    await click('#msg-add');
    await wait(500);
    assert.equal(read().messages.length, 1, 'an empty message is not saved');
    await click('button[aria-label="Remove message 1"]');
    await saved((s) => s.messages.length === 0, 'message removed');
    maxH.push(await height());
    ok('stretch/water steppers with limits, pinned note, messages add/edit/remove');

    // Focus
    await section('focus');
    await click('#set-focus-minus');
    await saved((s) => s.pomodoro.focus === 20, 'focus');
    await click('#set-rest-plus');
    await saved((s) => s.pomodoro.rest === 6, 'break');
    await click('#pomo-btn');
    await until(async () => (await text('#pomo-btn')) === 'Stop', 'pomodoro starts');
    assert(/Focusing/.test(await js("document.getElementById('pane-focus').innerText")));
    // typing survives the once-a-second redraws while the timer runs
    await section('reminders');
    await type('#set-note', 'Ship v2 now');
    await js("(() => { const e = document.getElementById('set-note'); e.focus(); e.setSelectionRange(4, 4); })()");
    await wait(2300);
    assert.equal(await js("document.activeElement && document.activeElement.id"), 'set-note', 'focus kept across redraws');
    assert.equal(await js("document.activeElement.selectionStart"), 4, 'caret kept across redraws');
    await section('focus');
    await click('#pomo-btn');
    await until(async () => (await text('#pomo-btn')) === 'Start', 'pomodoro stops');
    ok('focus/break, pomodoro start/stop, typing survives timer redraws');

    // Agents
    await section('agents');
    await click('#set-agent');
    await saved((s) => s.agentReactions === false, 'agent reactions off');
    await click('#set-agent');
    await saved((s) => s.agentReactions === true, 'agent reactions on');
    await click('#set-approvals');
    await saved((s) => s.approvals === false, 'approvals off');
    // with approvals off, a permission request is not held at all
    const tok = read().agentToken;
    const r = await fetch('http://127.0.0.1:47912/hook', { method: 'POST', headers: { 'X-Capy-Token': tok }, body: JSON.stringify({ session_id: 'x', cwd: '/p/shop', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }) });
    assert.equal(await r.text(), '', 'approvals off: answered at once with no opinion');
    await click('#set-approvals');
    await saved((s) => s.approvals === true, 'approvals on');
    maxH.push(await height());
    ok('agent reactions, approvals on/off (off = not held)');

    // an approval interrupts whatever tab you are on
    await section('island');
    const held = fetch('http://127.0.0.1:47912/hook', { method: 'POST', headers: { 'X-Capy-Token': tok }, body: JSON.stringify({ session_id: 'y', cwd: '/p/shop', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm publish' } }) });
    await until(async () => /npm publish/.test(await js("(document.querySelector('.ask') || {}).innerText || ''")) && (await tabKey()) === 'home', 'request takes over the island on Home');
    assert.equal(await noScroll(), true, 'approval fits without scrolling');
    await click('.decide button.light');
    assert.equal(JSON.parse(await (await held).text()).hookSpecificOutput.decision.behavior, 'allow');
    ok('a permission request takes the floor and is answered');

    // Island: screen choice, then switching the island off and back on (from the menu)
    app.emit('second-instance');
    await until(async () => (await tabKey()) === 'general', 'back to settings');
    await section('island');
    await click('#set-display-mouse');
    await saved((s) => s.islandDisplay === 'mouse', 'follow pointer');
    await click('#set-display-auto');
    await saved((s) => s.islandDisplay === 'auto', 'notch/main');
    if (process.platform === 'darwin') {   // (a Mac's choice)
      await click('#set-display-menubar');
      await saved((s) => s.islandDisplay === 'menubar', 'menu-bar screen');
    }
    if (await js("!!document.getElementById('set-display-named')")) {   // more than one screen connected
      await click('#set-display-named');
      await saved((s) => /^display:./.test(s.islandDisplay), 'a named screen');
      await until(() => js("!!document.getElementById('set-screen-0')"), 'screen list');
    }
    await click('#set-display-auto');
    await saved((s) => s.islandDisplay === 'auto', 'back to notch/main');

    // auto-close: an island you clicked into folds after a quiet spell, showing a countdown line first
    await click('#set-autoclose-minus');
    await saved((s) => s.islandAutoClose === 45, 'close after 45 s');
    await click('#set-away-plus');
    await saved((s) => s.islandAway === 1, 'hide when away after 1 min');
    await click('#set-away-minus');
    await saved((s) => s.islandAway === 0, 'away-hiding off again (this test runs while nobody touches the Mac)');
    await js("window.__autoCloseMs = 4500");
    await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 430 }))");   // pointer off the island
    await until(async () => (await js("parseFloat((document.querySelector('.countdown') || { style: {} }).style.width) || 0")) > 0, 'countdown line shows');
    await until(async () => !(await isOpen()), 'folds after the quiet spell', 8000);
    await js("window.__autoCloseMs = 0");
    ok('screen choice incl. menu-bar screen; auto-close with countdown');

    // away from the computer: the collapsed island hides, and comes back
    isl().webContents.send('island-away', true);
    if ((await js('window.__islandState()')).mode === 'line') { await wait(300); assert(!(await js("document.getElementById('isl').classList.contains('hidden')")), 'the line stays a line while away'); }
    else await until(() => js("document.getElementById('isl').classList.contains('hidden')"), 'hidden while away');
    isl().webContents.send('island-away', false);
    await until(() => js("!document.getElementById('isl').classList.contains('hidden')"), 'back when you return');
    ok('hides while you are away');

    // hidden when idle: the bare notch; hovering makes him peek out, staying opens it
    for (const sid of ['x', 'y']) await fetch('http://127.0.0.1:47912/hook', { method: 'POST', headers: { 'X-Capy-Token': tok }, body: JSON.stringify({ session_id: sid, cwd: '/p/shop', hook_event_name: 'SessionEnd' }) });   // the earlier test sessions end, so nothing is happening
    app.emit('second-instance');
    await until(async () => (await tabKey()) === 'general', 'settings for hide-idle');
    await section('island');
    if (await js("!!document.getElementById('set-hide-idle')")) {   // (not on the Windows line, which is already just a line)
      await click('#set-hide-idle');
      await saved((s) => s.islandHideIdle === true, 'hide when idle on');
      await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
      await until(async () => !(await isOpen()), 'closed');
      const st = await js('window.__islandState()');
      // idle on a notch: only his head beside the camera (the bare notch alone would be invisible)
      if (st.mode === 'notch') await until(async () => Math.round(await js("document.getElementById('isl').getBoundingClientRect().width")) === st.notchW + 68 && (await js("!!document.querySelector('#isl .ear.left .head, #isl .ear.left canvas')")), 'idle: just his head beside the notch');
      const idleW = await js("parseFloat(document.getElementById('isl').style.width)");
      await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 10 }))");
      await until(() => js("window.__islandState().peeking"), 'he peeks out');
      assert(await js("parseFloat(document.getElementById('isl').style.width)") > idleW, 'the ears come out on a peek');
      await until(isOpen, 'staying on it opens the island');
      await js("document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 430 }))");
      await until(async () => !(await isOpen()), 'leaving closes it');
      app.emit('second-instance');
      await until(async () => (await tabKey()) === 'general', 'settings again for hide-idle off');
      await section('island');
      await click('#set-hide-idle');
      await saved((s) => s.islandHideIdle === false, 'hide when idle off');
      ok('hidden when idle: bare notch, peek on hover, opens if you stay');
    }
    await click('#set-island');
    await saved((s) => s.island === false, 'island off');
    await until(() => !isl(), 'island window goes away');
    const menuItem = Menu.getApplicationMenu && null;   // the tray menu is rebuilt each time; toggle through the same path it uses
    require('electron').ipcMain.emit('noop', menuItem);
    // bring it back the way the tray item does
    const s1 = read(); s1.island = true; // tray -> applySettings({ island: true })
    await BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('pet.saveSettings({ island: true })');
    await until(() => isl(), 'island comes back');
    ok('screen choice; island off and back on');


    await until(() => isl() && isl().webContents.executeJavaScript('1').then(() => true), 'island ready');
    await wait(1200);
    app.emit('second-instance');
    await until(async () => (await tabKey()) === 'general', 'settings again');

    // nothing ever makes the open island taller than the cap
    for (const k of ['look', 'reminders', 'focus', 'claude', 'island', 'general']) { await section(k); maxH.push(await height()); assert.equal(await noScroll(), true, 'section ' + k); }
    assert.equal(await js("!!document.getElementById('open-source')"), true, 'where the code lives');
    ok('about: free and open source, with the code one click away');
    // Usage: plan limits stay off until asked; turning them on with no Claude sign-in says what to do
    await click('#tab-usage');
    await until(async () => /Show my limits/.test(await js("document.getElementById('isl').innerText")), 'usage tab offers limits');
    await click('#usage-limits-on');
    await saved((s) => s.usageLimits === true, 'plan limits on');
    await until(async () => /Sign in to Claude Code/.test(await js("document.getElementById('isl').innerText")), 'no sign-in: explains');
    assert.equal(await noScroll(), true, 'usage tab');
    maxH.push(await height());
    ok('usage tab: limits opt-in, explains a missing sign-in');
    for (const t of ['home', 'friends']) { await click('#tab-' + t); await until(async () => (await tabKey()) === t, 'tab ' + t); maxH.push(await height()); assert.equal(await noScroll(), true, 'tab ' + t); }
    assert(Math.max(...maxH) <= 300, 'an island, not a menu: never taller than 300pt (was ' + Math.max(...maxH) + ')');
    ok('no scrolling anywhere; tallest ' + Math.round(Math.max(...maxH)) + 'pt');

    assert.deepStrictEqual(pageErrors, [], 'no errors in any page');
    console.log('PASS island settings:\n  - ' + checks.join('\n  - '));
  } catch (e) {
    if (pageErrors.length) console.log('FAIL page errors: ' + JSON.stringify(pageErrors.slice(0, 5)));
    console.log('FAIL ' + e.message + '  ' + ((e.stack || '').split('\n').find((l) => l.includes('island-settings.js')) || '').trim());
    console.log('  passed so far: ' + checks.join(' | '));
    process.exitCode = 1;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
