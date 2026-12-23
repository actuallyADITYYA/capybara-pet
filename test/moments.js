// Friends moments in the real app: every scene draws at every size and on both sides; the desktop overlay hides the
// real capybara while it plays and gives him back after; a snack, two waves close together and a visit start the right
// moment (and old ones that waited offline don't); a visit from someone not allowed yet waits for "Let him in";
// living in the island, it plays there; working side by side shows on Home.   npx electron test/moments.js
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-moments-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data'); process.env.CAPY_AGENT_PORT = '47918'; process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'c.json');
fs.mkdirSync(process.env.CAPY_USER_DATA);
const sf = path.join(process.env.CAPY_USER_DATA, 'settings.json');
fs.writeFileSync(sf, JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, name: 'Ada', lives: 'desktop', sound: false, friendsEnabled: false, scale: 3, peek: true }));   // peek: he moves before each one (a finished move used to block every animation after it)
require('../main.js');
const M = require('../core.js').load('src/moments.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(60)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const byTitle = (t) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === t);
const petJs = (c) => byTitle('Capybara').webContents.executeJavaScript(c);
const islJs = (c) => byTitle('Capybara island').webContents.executeJavaScript(c);
const hidden = () => petJs("document.getElementById('c').style.visibility === 'hidden'");
const K = { id: 'kabir', name: 'Kabir', online: true, status: 'focusing', look: { v: 1, fur: '#6d6a72', blush: '#f0b7c8', pattern: 'freckles', acc: 'duckling' }, fur: '#6d6a72', ready: true, visits: false };
const now = () => Date.now();

app.whenReady().then(async () => {
  try {
    await until(() => byTitle('Capybara') && byTitle('Capybara island'), 'pet and island');
    await wait(1500);
    const H = global.__capyMoment;

    // 1. every scene draws, at every size, on both sides, from start to end, without an error
    const errs = await petJs(`(() => { const s = document.createElement('script'); s.src = 'moments.js'; document.head.append(s); return new Promise((r) => { s.onload = () => {
      const cv = document.createElement('canvas'); cv.width = 1600; cv.height = 900; const c = cv.getContext('2d'), bad = [];
      for (const name of Moments.NAMES) for (const S of [1, 2, 3, 4]) for (const dir of [1, -1]) for (const bottom of [600, 2000]) {
        const L = { S, x: 800, floor: 580, dir, notch: { x: 800, y: 30 }, bottom, me: { furColor: '#a76c4c' }, friend: { furColor: '#6d6a72', accessory: 'duckling' } };
        for (let t = 0; t <= Moments.duration(name) + 0.1; t += 0.1) { try { Moments.draw(c, name, t, L); } catch (e) { bad.push(name + '@' + t.toFixed(1) + ': ' + e.message); break; } }
      }
      r(bad); }; }); })()`);
    assert.deepEqual(errs, [], 'scenes draw');
    // both computers pick the same greeting from the same two waves; favourites come up most; one snack in five bonks
    assert.equal(M.greeting('w1', 'w2'), M.greeting('w2', 'w1'));
    const counts = {};
    for (let i = 0; i < 2000; i++) counts[M.greeting('a' + i, 'b' + i)] = (counts[M.greeting('a' + i, 'b' + i)] || 0) + 1;
    assert.deepEqual(Object.keys(counts).sort(), ['boop', 'bump', 'clink', 'dance', 'paw']);
    assert(counts.dance > counts.boop && counts.paw > counts.clink, 'dance and paw come up most: ' + JSON.stringify(counts));
    const bonks = Array.from({ length: 1000 }, (_, i) => M.snack('s' + i)).filter((x) => x === 'bonk').length;
    assert(bonks > 150 && bonks < 250, 'about one in five snacks bonks: ' + bonks);
    assert(!M.NAMES.includes('spring'), 'no hot spring');

    // 2. on the desktop: an overlay plays it, the real capybara hides under it and is back after
    H.friends({ connected: true, friends: [K], requests: [], sent: [] });
    assert.equal(H.play('dance', 'kabir'), true);
    await until(hidden, 'the real capybara hides once the overlay has drawn');
    const ov = H.now().win;
    assert(ov.isVisible() && !ov.isFocusable(), 'overlay shown, never takes focus');
    assert.equal(H.play('boop', 'kabir'), false, 'one at a time');
    await until(async () => !H.now() && !(await hidden()), 'back after it ends', 9000);
    await until(() => ov.isDestroyed(), 'overlay gone');

    // 3. what starts one
    const ev = (kind, extra = {}) => H.event({ id: 'm' + Math.random(), from: { id: 'kabir', name: 'Kabir' }, kind, at: now(), ...extra });
    ev('snack', { id: 's3' });
    await until(() => H.now(), 'a snack plays');
    assert.equal(H.now().name, M.snack('s3'));
    await until(async () => !H.now() && !(await hidden()), 'snack done', 9000);
    // every action has its animation: a wave is the paw, a poke the bump, hearts the boop
    const done = async () => until(async () => !H.now() && !(await hidden()), 'animation done', 12000);
    const plays = async (name, what) => { await until(() => H.now() && H.now().name === name, what, 12000); await done(); };
    ev('wave', { id: 'w0' }); await plays('paw', 'a wave: their capybara pops up and touches paws');
    ev('poke'); await plays('bump', 'a poke: the belly bump');
    ev('hearts'); await plays('boop', 'hearts: the nose boop');
    // none is dropped: three at once play one after another, in order
    ev('poke', { id: 'q1' }); ev('hearts', { id: 'q2' }); ev('snack', { id: 's5' });
    await until(() => H.now() && H.now().name === 'bump', 'first in line');
    assert.deepEqual(H.queue(), ['boop', M.snack('s5')], 'the others wait their turn');
    await done();
    await plays('boop', 'then the second');
    await plays(M.snack('s5'), 'then the third');
    ev('snack', { late: true });
    await wait(300);
    assert.equal(H.now(), null, 'a snack that waited on the server while offline just shows in the chat');
    ev('snack', { at: now() - 10 * 60000 });   // a laptop whose clock is 10 minutes off: still plays
    await until(() => H.now(), 'a wrong clock doesn\'t stop it');
    await done();
    // you both waved within 15 s: whichever comes second plays a dance or a hat clink, the same one on both computers
    H.waved('kabir', 'mine1');
    ev('wave', { id: 'theirs1' });
    await until(() => H.now(), 'greeting after both waved');
    assert.equal(H.now().name, M.together('mine1', 'theirs1'));
    assert(['dance', 'clink'].includes(H.now().name));
    await done();
    // and when you're the one waving back second (their wave came first, it played the paw)
    ev('wave', { id: 'theirs3' });
    await plays('paw', 'their wave');
    H.waved('kabir', 'mine3');
    await until(() => H.now() && H.now().name === M.together('mine3', 'theirs3'), 'waving back plays the same dance or clink they get');
    await done();
    ev('wave', { id: 'theirs2' });
    await plays('paw', 'their wave on its own');
    await wait(15300);
    H.waved('kabir', 'mine2');
    await wait(400);
    assert.equal(H.now(), null, 'waving back more than 15 s later is just a wave');
    // a visit: asked first, played after "Let him in"
    ev('visit', { visits: false });
    await wait(300);
    assert.equal(H.now(), null, 'not allowed yet: no visit');
    await until(() => islJs("window.__islandState().view === 'msg' && /wants to come over/.test(document.getElementById('isl').innerText)"), 'the island asks');
    await islJs("document.getElementById('visit-yes').click()");
    await until(() => H.now() && H.now().name === 'visit', 'Let him in plays the visit');
    H.now().win.destroy();   // (it's 20 s long)
    await until(async () => !(await hidden()), 'closing early still gives him back');
    ev('visit', { visits: true });
    await until(() => H.now() && H.now().name === 'visit', 'allowed: comes straight over');
    H.now().win.destroy();
    await wait(300);

    // 4. living in the island: it plays in the island instead
    const s = JSON.parse(fs.readFileSync(sf, 'utf8'));
    // while he's busy it waits and plays after (it isn't lost)
    assert.equal(H.play('boop', 'kabir'), true);
    ev('snack', { id: 's9' });
    await wait(400);
    assert.equal(H.now().name, 'boop', 'the boop is still playing');
    await until(() => H.now() && /snack|bonk/.test(H.now().name), 'the snack plays right after', 12000);
    H.now().win.destroy();
    await wait(300);
    await byTitle('Capybara island').webContents.executeJavaScript("pet.saveSettings({ lives: 'island' })");
    await wait(600);
    assert.equal(H.play('paw', 'kabir'), true);
    await until(() => islJs("window.__islandState().view === 'msg' && !!document.querySelector('.momentcv')"), 'plays in the island');
    // a poke while he lives in the island: the bump plays there with a caption (no text slide-out first)
    await until(() => islJs("!document.querySelector('.momentcv')"), 'folds away after', 8000);   // (a message that waited may show next: that's right)
    ev('poke', { id: 'ip' });
    await until(() => islJs("!!document.querySelector('.momentcv') && /Kabir poked you/.test(document.querySelector('.momentcap').innerText)"), 'the bump in the island, captioned');
    // two at once in the island: the second follows the first
    ev('hearts', { id: 'ih' });
    await until(() => islJs("/Kabir sent you hearts/.test((document.querySelector('.momentcap') || {}).innerText || '')"), 'the boop follows', 12000);
    assert.equal(await hidden(), false, 'the desktop capybara is not involved');
    await until(() => islJs("!document.querySelector('.momentcv')"), 'folds away after', 8000);   // (a message that waited may show next: that's right)
    void s;

    // 5. working side by side: you focus, Kabir is focusing too: he sits in on Home
    byTitle('Capybara island').webContents.send('island', { me: { name: 'Ada', fur: '#a76c4c', status: 'focusing', statusMode: 'focusing' }, agents: { sessions: [], pending: [] }, claude: false, approvals: true,
      friends: { enabled: true, connected: true, me: { code: 'CAPY-X' }, friends: [K], requests: [], sent: [], chats: {} } });
    byTitle('Capybara island').webContents.send('island-open', { tab: 'agents' });
    await until(() => islJs("/With Kabir/.test(document.getElementById('isl').innerText) && !!document.querySelector('.buddy')"), 'Kabir on Home');
    console.log('PASS moments: all scenes draw; overlay hides and gives him back; wave, poke, hearts, snack, both waved, visit each play; none dropped (they queue); old ones skipped; in the island with captions; side by side on Home');
  } catch (e) {
    console.log('FAIL ' + e.message);
    process.exitCode = 1;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
