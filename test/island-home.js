// He lives in the island: hidden from the desktop, pulled out of the Home card onto the desktop, put back from Home,
// the menu or Settings; reminders slide out of the notch meanwhile; turning the island off brings him out.
//   npx electron test/island-home.js [screenshot dir]
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-home-'));
const out = process.argv.length > 2 && !process.argv.at(-1).endsWith('.js') ? path.resolve(process.argv.at(-1)) : null;
if (out) { fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true }); }
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47917';
fs.mkdirSync(process.env.CAPY_USER_DATA);
const settingsFile = path.join(process.env.CAPY_USER_DATA, 'settings.json');
fs.writeFileSync(settingsFile, JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, name: 'Tester', position: { x: 300, y: 500 }, sound: false, lives: 'island' }));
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
const saved = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
const state = () => ijs('window.__islandState()');
const press = (sel) => ijs(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const click = async (sel) => { await until(() => press(sel), 'button ' + sel); await wait(80); };
const openHome = async () => { isl().webContents.send('island-open', { tab: 'agents' }); await until(async () => (await state()).view === 'open' && (await state()).page === 'home', 'Home open'); await wait(300); };
const token = () => JSON.parse(fs.readFileSync(settingsFile)).agentToken;
const hook = (body) => fetch('http://127.0.0.1:47917/hook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capy-Token': token() }, body: JSON.stringify({ session_id: 'h1', cwd: '/Users/t/projects/shop', ...body }) });
const menuLabels = () => global.__capyMenu().map((i) => i.label).filter(Boolean);
let n = 0;
async function shot(name, w = isl()) {
  if (!out) return;
  await wait(500);
  let img;
  if (w === isl()) {
    const r = await ijs("(() => { const b = document.getElementById('isl').getBoundingClientRect(); return { x: Math.floor(b.left), width: Math.ceil(b.width), height: Math.ceil(b.bottom) + 2 }; })()");
    img = await w.webContents.capturePage({ x: r.x, y: 0, width: r.width, height: r.height });
  } else img = await w.webContents.capturePage();
  fs.writeFileSync(path.join(out, String(++n).padStart(2, '0') + '-' + name + '.png'), img.toPNG());
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const done = []; const push0 = done.push.bind(done); done.push = (x) => { console.log('step: ' + x); return push0(x); };   // shows how far a stuck run got
  try {
    await until(() => petW() && isl(), 'windows');
    await wait(1800);
    await ijs('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');

    /* he starts in the island: nothing on the desktop */
    assert.equal(petW().isVisible(), false, 'living in the island: the desktop is clear');
    assert.deepEqual(menuLabels().filter((l) => /island|desktop/i.test(l) && l !== 'Show island'), ['Bring him out to the desktop']);
    await openHome();
    assert.equal(await ijs("document.querySelector('.card.me .stagecv').classList.contains('grab')"), true, 'he can be grabbed on Home');
    assert.equal(await ijs("!!document.getElementById('put-back')"), false);
    assert.equal(await ijs("/Drag me out/.test(document.getElementById('isl').innerText)"), false, 'no hint chip');
    await shot('home-in-island');
    done.push('starts in the island');

    /* a reminder slides out of the notch, not his speech bubble */
    await ijs("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await until(async () => (await state()).view === 'closed', 'closed');
    global.__capyFire('water');
    await until(async () => (await state()).view === 'msg', 'reminder from the notch');
    assert.match(await ijs("document.getElementById('isl').innerText"), /Water[\s\S]*Tester, have a sip of water!/);
    assert.equal((await pet()).bubble, false, 'no bubble on the hidden desktop pet');
    await shot('reminder');
    await click('#reminder-ok');
    await until(async () => (await state()).view === 'closed', 'reminder put away');
    done.push('reminders from the notch');

    /* a click on him does nothing new; a pull brings him out */
    await openHome();
    await ijs("(() => { const c = document.querySelector('.card.me .stagecv'), r = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: r.left + 40, clientY: r.top + 30, button: 0 })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); })()");
    await wait(300);
    assert.equal(petW().isVisible(), false, 'a click is not a pull');
    assert.equal((await state()).view, 'open');
    // friends' messages while he lives in the island show there; they don't pile up in his bubble for later
    for (let i = 0; i < 3; i++) global.__capyMoment.event({ id: 'old' + i, from: { id: 'k', name: 'Kabir' }, kind: 'message', text: 'old news ' + i, at: Date.now(), muted: false, visits: true });
    await wait(400);
    await ijs("(() => { const c = document.querySelector('.card.me .stagecv'), r = c.getBoundingClientRect(); window.__p = { x: r.left + 40, y: r.top + 30 }; c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: __p.x, clientY: __p.y, button: 0 })); document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: __p.x + 3, clientY: __p.y + 30 })); })()");
    await until(() => petW().isVisible(), 'he comes out under the pointer');
    await until(async () => (await pet()).dragging, 'held by the pointer');
    assert.equal(await ijs('window.__pulling()'), true);
    assert.equal((await state()).view, 'closed', 'the island folds away');
    assert.equal(saved().lives, 'desktop');
    const { screen } = require('electron'); const c = screen.getCursorScreenPoint(), b = petW().getBounds();
    // under the pointer; with the pointer at an edge (a test machine's resting mouse), at least on its screen
    const wa = screen.getDisplayNearestPoint(c).workArea, inside = c.x >= wa.x + 48 && c.x <= wa.x + wa.width - 48 && c.y >= wa.y + 48 && c.y <= wa.y + wa.height - 48;
    if (inside) assert(c.x >= b.x && c.x <= b.x + b.width && c.y >= b.y && c.y <= b.y + b.height, 'he is under the pointer');
    else assert.equal(screen.getDisplayMatching(b).id, screen.getDisplayNearestPoint(c).id, 'he is on the pointer\'s screen');
    await wait(1500);
    assert(!(await petW().webContents.executeJavaScript("document.getElementById('bubble').classList.contains('show') && document.getElementById('bubble').textContent")), 'no old messages pop out of his head once he\'s out');
    await shot('pulled-out', petW());
    await ijs("document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))");
    await until(async () => !(await pet()).dragging, 'let go');
    const landed = petW().getBounds();
    assert.deepEqual(saved().position, { x: landed.x, y: landed.y }, 'his new home is where he landed');
    assert.equal(await ijs('window.__pulling()'), false);
    assert.deepEqual(menuLabels().filter((l) => /island|desktop/i.test(l) && l !== 'Show island'), ['Put back in the island']);
    done.push('pulled out onto the desktop');

    /* Home shows his empty spot; "Put him back" hops him home */
    await openHome();
    await until(() => ijs("!!document.getElementById('put-back')"), 'empty spot with Put him back');
    assert.match(await ijs("document.querySelector('.card.me').innerText"), /On your desktop/);
    await shot('home-out');
    // from the click until he lands, his spot on Home is never drawn (no flash of him before he arrives)
    await ijs(`(() => { window.__flash = 0; const c = document.querySelector('.card.me .stagecv'); window.__watch = setInterval(() => { const x = document.querySelector('.card.me .stagecv'); if (x && x.isConnected && getComputedStyle(x).visibility !== 'hidden' && !x.classList.contains('settle')) window.__flash++; }, 20); })()`);
    const t0 = Date.now();
    await click('#put-back');
    await until(() => saved().lives === 'island', 'lives in the island again');
    await until(async () => (await pet()).docking, 'flies toward his spot on Home');
    assert(Date.now() - t0 < 350, 'takes off at once, not after the island has opened: ' + (Date.now() - t0) + ' ms');
    assert.equal(await ijs("document.querySelector('.card.me .stagecv').style.visibility"), 'hidden', 'his spot waits empty while he flies in');
    await wait(380); await shot('flying-in', petW());
    await until(() => !petW().isVisible(), 'landed in the island', 4000);
    // seamless: his window ended exactly where the Home stage draws him (feet on the same point, whole sprite pixels)
    const pb = petW().getBounds(), ib = isl().getBounds(), S = 3;
    const r = await ijs("(() => { const c = document.querySelector('.card.me .stagecv').getBoundingClientRect(); return { x: c.left, y: c.top, w: c.width, h: c.height }; })()");
    const feet = { x: ib.x + r.x + r.w / 2, y: ib.y + r.y + r.h * 90 / 96 };
    assert(Math.abs(pb.x + 48 * S - feet.x) <= 1, `lined up across: ${pb.x + 48 * S} vs ${feet.x}`);
    const rise = (90 * S - (feet.y - pb.y)) / S;
    assert(Math.abs(rise - Math.round(rise)) * S <= 1 && rise >= 0, 'lined up down to the pixel: rise ' + rise);
    await until(() => ijs("document.querySelector('.card.me .stagecv').style.visibility === '' && document.querySelector('.card.me .stagecv').classList.contains('settle')"), 'on his stage, settling');
    assert.equal(await ijs('(() => { clearInterval(window.__watch); return window.__flash; })()'), 0, 'his spot stayed empty until he landed');
    assert.equal((await state()).view, 'open', 'Home stays open: you opened it');
    await shot('landed');
    assert.equal((await pet()).docking, false);
    await wait(300);
    assert.equal(petW().isVisible(), false, 'and stays there');
    done.push('Put him back: flies into Home');

    /* the menu brings him out and puts him back */
    global.__capyMenu().find((i) => i.label === 'Bring him out to the desktop').click();
    await until(() => petW().isVisible() && saved().lives === 'desktop', 'out from the menu');
    await until(async () => (await pet()).fly === null && Math.abs(petW().getBounds().x - landed.x) <= 2 && Math.abs(petW().getBounds().y - landed.y) <= 2, 'back at his spot', 4000);
    await ijs("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await until(async () => (await state()).view === 'closed', 'island closed');
    global.__capyMenu().find((i) => i.label === 'Put back in the island').click();
    await until(async () => (await state()).view === 'open' && (await state()).page === 'home', 'the island opens on Home for him');
    await until(() => !petW().isVisible() && saved().lives === 'island', 'in from the menu', 4000);
    await until(async () => (await state()).view === 'closed', 'and folds once he is home', 4000);
    done.push('menu');

    /* a request while he's in the island: no hop, he's in the card at once */
    const req = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' } });
    await until(() => ijs("!!document.querySelector('.askpet .head')"), 'request card');
    await wait(500);
    assert.equal((await pet()).fly, null, 'no flight');
    assert.equal(petW().isVisible(), false);
    assert.equal(await ijs("getComputedStyle(document.querySelector('.askpet .head')).visibility"), 'visible');
    await ijs("(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === 'Allow'); b.click(); })()");
    await req;
    await wait(800);
    assert.equal(petW().isVisible(), false, 'still in the island after the request');
    done.push('requests while inside');

    /* Settings: where he lives */
    isl().webContents.send('island-open', { tab: 'settings', section: 'general' });
    await until(() => ijs("!!document.getElementById('set-lives-island')"), 'Where he lives');
    assert.equal(await ijs("document.getElementById('set-lives-island').getAttribute('aria-checked')"), 'true');
    await shot('settings');
    await click('#set-lives-desktop');
    await until(() => petW().isVisible() && saved().lives === 'desktop', 'out from Settings', 4000);
    await click('#set-lives-island');
    await until(async () => (await state()).page === 'home', 'Settings hands over to Home to watch him land');
    await until(() => !petW().isVisible() && saved().lives === 'island', 'in from Settings', 4000);
    done.push('Settings');

    /* turning the island off brings him out; he never just vanishes */
    await petW().webContents.executeJavaScript('window.pet.saveSettings({ island: false })');
    await until(() => petW().isVisible(), 'out when the island goes away');
    assert.equal(saved().lives, 'desktop');
    done.push('island off');

    console.log('PASS island home: ' + done.join(', '));
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 4).join('\n'));
  }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* the app may still be writing; it's a temp folder */ }
  app.exit(0);
});
