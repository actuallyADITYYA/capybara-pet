// Two real capybaras become friends through the island.   bash test/friends-app.sh
//   npx electron test/friends-app.js <A|B> <shared dir>     (one process per capybara)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const [role, shared] = process.argv.slice(-2);
process.env.CAPY_USER_DATA = path.join(shared, role);
process.env.CAPY_AGENT_PORT = role === 'A' ? '47921' : '47922';
fs.mkdirSync(process.env.CAPY_USER_DATA, { recursive: true });
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ islandAway: 0, name: role === 'A' ? 'Ada' : 'Bo', firstRun: false, furColor: role === 'A' ? '#c9a06b' : '#6e4a38', position: role === 'A' ? { x: 80, y: 600 } : { x: 380, y: 600 } }));
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const win = (title) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === title);
const js = (w, code) => w.webContents.executeJavaScript(code);
async function until(fn, what, ms = 15000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(150)) { try { const v = await fn(); if (v) return v; } catch (e) { /* not ready */ } }
  throw new Error(`[${role}] timed out: ${what}`);
}
const file = (n) => path.join(shared, n);
const isl = () => win('Capybara island');
const I = (code) => js(isl(), code);
const press = (sel) => I(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].pop(); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const pressText = (label) => I(`(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const islText = () => I("document.getElementById('isl').innerText");
// what the card beside him says ("who: what"), while it shows
const bubble = async () => { const c = win('Capybara card'); return c && c.isVisible() ? js(c, "document.getElementById('who').textContent + ': ' + document.getElementById('msg').textContent") : ''; };
// two copies on one screen share the notch: when one takes focus the other's island closes (as it should), so reopen it
const reopen = async (sub) => {
  if (await I("document.getElementById('isl').classList.contains('open')")) return;
  app.emit('second-instance'); await wait(250);
  await press('#tab-friends'); await wait(150);
  if (sub === 'add' && !(await I("!!document.getElementById('codeInput')"))) await press('#friends-add');
};
const see = (sub, test, what, ms) => until(async () => { await reopen(sub); return test(); }, what, ms);
const openFriends = async () => { app.emit('second-instance'); await wait(300); await until(async () => press('#tab-friends'), 'friends tab'); };

app.whenReady().then(async () => {
  try {
    await until(() => win('Capybara') && isl(), 'pet and island');
    await wait(1200);
    // two copies share one screen: each one taking focus would close the other's island (the right behaviour for
    // one user, a tug of war for this test), so this test's islands ignore losing focus
    await I("window.__keepOpenOnBlur = true");
    await openFriends();
    await see('list', async () => { const t = await islText(); if (/Turn on friends/.test(t)) await pressText('Turn on friends'); return /online|Connecting|Your first friend|Add a friend/.test(await islText()); }, 'friends on');
    const code = await see('add', async () => { if (!(await I("!!document.querySelector('.mycode')"))) await press('#friends-add'); return I("(() => { const c = document.querySelector('.mycode'); return c && /^CAPY-/.test(c.textContent) && c.textContent; })()"); }, 'my code shown');
    fs.writeFileSync(file(role + '.code'), code);
    if (role === 'A') {   // an invite link opens Add with the code filled in
      app.emit('open-url', { preventDefault() {} }, 'capybara-pet://add/sx8zc2');
      await until(() => I("(document.getElementById('codeInput') || {}).value === 'CAPY-SX8ZC2'"), 'invite link fills in the code');
      await I("document.getElementById('codeInput').value = ''");
    }
    const other = role === 'A' ? 'Bo' : 'Ada';

    if (role === 'B') {
      const theirs = await until(() => fs.existsSync(file('A.code')) && fs.readFileSync(file('A.code'), 'utf8'), "A's code");
      await see('add', async () => { if (!(await I("!!document.getElementById('codeInput')"))) await press('#friends-add'); return I(`(() => { const i = document.getElementById('codeInput'); if (!i) return false; i.value = ${JSON.stringify(theirs.toLowerCase())}; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return true; })()`); }, 'type their code');
    } else {
      await see('add', async () => /Bo\s*wants to be friends/.test(await islText()), 'request from Bo, with his head');
      await see('add', () => pressText('Accept'), 'accept');
    }
    await see('list', async () => { await press('button[aria-label="Back to friends"]'); return (await I("[...document.querySelectorAll('.pal')].map(p => p.getAttribute('aria-label')).join('|')")).split('|').some((l) => l.startsWith(other + ', ') && !l.endsWith('Offline')); }, 'friend listed online (Online, Coding, Away: anything but Offline)');

    // every animation that plays on this capybara (they're short: watch all the time)
    const H = global.__capyMoment, seen = [];
    setInterval(() => { const n = H.now(); if (n && seen[seen.length - 1] !== n.name) seen.push(n.name); }, 50);
    const GREET = ['dance', 'clink'];   // what you both waving plays (a single wave is the paw)
    if (role === 'A') {
      await see('list', () => press(`.pal[aria-label^="Bo"]`), 'open Bo');
      await until(() => press('.quick button[aria-label="Wave"]'), 'wave');
      const got = await until(async () => /Bo: hi back/.test(await bubble()) && await bubble(), "Bo's reply on my capybara", 30000);
      await see('list', async () => { if (!/hi back/.test(await islText())) await press(`.pal[aria-label^="Bo"]`); return /hi back/.test(await islText()); }, 'reply also in the chat');
      // Bo waved back within 15 s: a greeting played here too, the same one as on Bo's screen
      const mine = await until(() => seen.find((n) => GREET.includes(n)), 'a greeting played here', 15000);
      const theirs = await until(() => fs.existsSync(file('B.greet')) && fs.readFileSync(file('B.greet'), 'utf8'), "Bo's greeting");
      if (mine !== theirs) throw new Error(`different greetings: ${mine} here, ${theirs} on Bo's`);
      // a snack, then a visit: each plays on Bo's screen
      await until(() => fs.existsSync(file('B.ready')), 'Bo ready for a snack', 20000);
      await until(async () => { await reopen('list'); await press(`.pal[aria-label^="Bo"]`); return press('.quick button[aria-label="Snack"]'); }, 'throw a snack');
      await until(() => fs.existsSync(file('B.snack')), 'the snack played on Bo\'s screen', 20000);
      await until(async () => { await reopen('list'); await press(`.pal[aria-label^="Bo"]`); return press('#friend-visit'); }, 'visit Bo');
      await until(() => fs.existsSync(file('B.visit')), 'the visit played on Bo\'s screen', 20000);
      console.log('PASS A: became friends in the island, waved, my capybara said', JSON.stringify(got) + '; the same greeting (' + mine + ') played on both; Bo got the snack and the visit');
      fs.writeFileSync(file('A.done'), '1');
    } else {
      const got = await until(async () => /Ada: waved at you/.test(await bubble()) && await bubble(), "Ada's wave on my capybara", 20000);
      const gotAt = Date.now();
      await until(() => seen.includes('paw'), "Ada's wave plays the paw here", 15000);
      await see('list', () => press(`.pal[aria-label^="Ada"]`), 'open Ada');
      await until(() => press('.quick button[aria-label="Wave"]'), 'wave back');
      const wavedAt = Date.now();
      const g = await until(() => seen.find((n) => GREET.includes(n)), 'waving back plays a greeting', 15000).catch((e) => { throw new Error(e.message + ` (seen ${JSON.stringify(seen)}, waiting ${JSON.stringify(H.queue())}, waved back ${((wavedAt - gotAt) / 1000).toFixed(1)} s after her wave)`); });
      fs.writeFileSync(file('B.greet'), g);
      await until(() => I("!!document.getElementById('sayInput')"), 'friend card');
      await I("(() => { const i = document.getElementById('sayInput'); i.value = 'hi back'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()");
      await until(() => !H.now(), 'greeting over', 10000);
      fs.writeFileSync(file('B.ready'), '1');
      await until(() => seen.some((n) => n === 'snack' || n === 'bonk'), "Ada's snack plays here", 20000);
      await until(() => !H.now(), 'snack over', 10000);
      fs.writeFileSync(file('B.snack'), '1');
      await until(() => seen.includes('visit'), "Ada's capybara comes to visit (allowed by default)", 20000);
      fs.writeFileSync(file('B.visit'), '1');
      console.log('PASS B: became friends, my capybara said', JSON.stringify(got) + '; her wave played the paw, waving back played ' + g + '; the snack and the visit played here');
      await until(() => fs.existsSync(file('A.done')), 'A finished', 40000);
    }
  } catch (e) {
    let t = ''; try { t = await islText(); } catch (x) { /* */ }
    console.log('FAIL', e.message, '| island shows:', JSON.stringify(t.slice(0, 200)), '| state:', JSON.stringify(await I('window.__islandState()').catch((x) => x.message)));
    process.exitCode = 1;
  }
  app.exit(process.exitCode || 0);
});
