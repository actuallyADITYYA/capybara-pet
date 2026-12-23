// Now playing in the real island: any player, Spotify (with shuffle, repeat, volume) and YouTube in a browser, from
// stand-ins for the media helper's stream, for osascript (Spotify and Brave) and for the artwork servers.
//   npx electron test/now-playing.js [screenshot dir]
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { LINT } = require('./layout-lint.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-now-'));
const out = process.argv.length > 2 && !process.argv.at(-1).endsWith('.js') ? path.resolve(process.argv.at(-1)) : null;
if (out) { fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true }); }
const TAB = path.join(dir, 'brave-tab.txt');
const STREAM = path.join(dir, 'stream.jsonl'), LOG = path.join(dir, 'commands.log'), SPOT = path.join(dir, 'spotify.json'), OSALOG = path.join(dir, 'osa.log');
fs.writeFileSync(STREAM, '');
fs.writeFileSync(SPOT, JSON.stringify({ shuffle: false, repeat: true, volume: 60 }));
// a stand-in osascript: answers Spotify's and Brave's questions, and remembers Spotify's shuffle and volume
const OSA = path.join(dir, 'osascript');
fs.writeFileSync(OSA, `#!/usr/bin/env node
const fs = require('fs'); const script = process.argv[3] || ''; if (fs.existsSync(${JSON.stringify(path.join(dir, 'slow'))}) && /com\\.brave/.test(script)) { const t = Date.now(); while (Date.now() - t < 6000); }   // a browser that takes ages to answer
fs.appendFileSync(${JSON.stringify(OSALOG)}, script.split('\\n')[0].slice(0, 80) + '\\n');
const st = JSON.parse(fs.readFileSync(${JSON.stringify(SPOT)}, 'utf8')), SP = '\\u241E';
if (/set shuffling/.test(script)) { st.shuffle = !st.shuffle; fs.writeFileSync(${JSON.stringify(SPOT)}, JSON.stringify(st)); process.exit(0); }
if (/set repeating/.test(script)) { st.repeat = !st.repeat; fs.writeFileSync(${JSON.stringify(SPOT)}, JSON.stringify(st)); process.exit(0); }
const v = /set sound volume to (\\d+)/.exec(script); if (v) { st.volume = Number(v[1]); fs.writeFileSync(${JSON.stringify(SPOT)}, JSON.stringify(st)); process.exit(0); }
if (/com\\.spotify\\.client/.test(script)) { console.log(['Late Night Drive', 'Sample Artist', 'Neon Roads', 238000, 84.2, 'playing', 'http://127.0.0.1:47933/cover.png', st.shuffle, st.repeat, st.volume].join(SP)); process.exit(0); }
// Brave: its tabs (one is a YouTube video), and loading another address in a tab, or going back
const tab = fs.existsSync(${JSON.stringify(TAB)}) ? fs.readFileSync(${JSON.stringify(TAB)}, 'utf8') : 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', a = process.argv.slice(4);
if (/set URL of tab/.test(script)) { if (a[0] !== '1' || a[1] !== '2') process.exit(1); fs.writeFileSync(${JSON.stringify(TAB)}, a[2]); process.exit(0); }
if (/go back tab/.test(script)) { fs.writeFileSync(${JSON.stringify(TAB)}, 'back'); process.exit(0); }
if (/com\\.brave\\.Browser/.test(script)) { console.log(['false\\t1\\t1\\thttps://example.com\\tExample', 'true\\t1\\t2\\t' + tab + '\\t(2) How pixel art animation works - YouTube', ''].join('\\n')); process.exit(0); }
process.exit(1);
`, { mode: 0o755 });
// a stand-in pmset: Brave holds Chromium's "Playing audio" assertion while the AUD file says 1
const AUD = path.join(dir, 'audible'), PMSET = path.join(dir, 'pmset');
fs.writeFileSync(PMSET, `#!/bin/sh\n[ "$(cat ${AUD} 2>/dev/null)" = 1 ] && echo '   pid 4242(Brave Browser): [0x1] 00:00:09 NoIdleSleepAssertion named: "Playing audio"'\necho '   pid 408(coreaudiod): [0x2] 00:10:00 PreventUserIdleSystemSleep named: "com.apple.audio.context"'\n`, { mode: 0o755 });
// the artwork servers: a red Spotify cover and a YouTube thumbnail
// real-looking artwork, made once Electron is ready: a square cover and a 16:9 thumbnail, in two colours each
let PNG = null, THUMB = null;
function art(w, h, a, b) {
  const { nativeImage } = require('electron'), px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = (x + y) / (w + h) < 0.5 ? a : b, i = (y * w + x) * 4; px[i] = c[2]; px[i + 1] = c[1]; px[i + 2] = c[0]; px[i + 3] = 255; }
  return nativeImage.createFromBitmap(px, { width: w, height: h }).toPNG();
}
http.createServer((req, res) => {
  // a stand-in YouTube watch page: just the part that says what plays next
  if (req.url.startsWith('/yt/watch')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<script>var ytInitialData = {"autoplay":{"autoplayVideo":{"commandMetadata":{"webCommandMetadata":{"url":"/watch?v=NeXtViDeO01\\u0026pp=QAFIAQ%3D%3D"}}}}};</script>'); }
  res.writeHead(200, { 'content-type': 'image/png' }); res.end(/\/vi\//.test(req.url) ? THUMB : PNG);
}).listen(47933, '127.0.0.1');
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47923';
process.env.CAPY_TEST_NP_STREAM = STREAM; process.env.CAPY_TEST_NP_LOG = LOG; process.env.CAPY_TEST_OSASCRIPT = OSA; process.env.CAPY_TEST_PMSET = PMSET;
process.env.CAPY_TEST_YT_THUMBS = 'http://127.0.0.1:47933/vi';
process.env.CAPY_TEST_YT = 'http://127.0.0.1:47933/yt';
fs.mkdirSync(process.env.CAPY_USER_DATA);
const sf = path.join(process.env.CAPY_USER_DATA, 'settings.json');
fs.writeFileSync(sf, JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, lives: 'desktop', sound: false, name: 'Tester' }));
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(50)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const state = () => js('window.__islandState()');
const txt = (sel) => js(`(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ''`);
const has = (sel) => js(`!!document.querySelector(${JSON.stringify(sel)})`);
const click = async (sel) => { await until(() => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`), 'button ' + sel); await wait(120); };
const play = (m) => fs.appendFileSync(STREAM, JSON.stringify({ at: Date.now(), rate: m.playing ? 1 : 0, elapsed: 0, duration: 0, title: '', artist: '', album: '', ...m }) + '\n');
const log = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n') : []);
let n = 0;
async function check(name) {
  await wait(650);
  const bad = await js(LINT);
  assert.deepEqual(bad, [], `${name}: ${bad.join('; ')}`);
  if (out) {
    const r = await js("(() => { const b = document.getElementById('isl').getBoundingClientRect(); return { x: Math.floor(b.left), width: Math.ceil(b.width), height: Math.ceil(b.bottom) + 2 }; })()");
    fs.writeFileSync(path.join(out, String(++n).padStart(2, '0') + '-' + name + '.png'), (await isl().webContents.capturePage({ x: r.x, y: 0, width: r.width, height: r.height })).toPNG());
  }
}
const openNow = async () => { isl().webContents.send('island-open', { tab: 'agents' }); await until(() => has('#tab-now'), 'Now tab'); await click('#tab-now'); await until(async () => (await state()).page === 'now', 'on Now'); };
const closeIsland = async () => { await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await until(async () => (await state()).view === 'closed', 'closed'); };

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  PNG = art(64, 64, [224, 64, 96], [40, 30, 80]); THUMB = art(128, 72, [255, 200, 60], [30, 120, 200]);
  const done = [];
  try {
    await until(() => isl(), 'island');
    await wait(1500);
    await js('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');
    isl().webContents.send('island-open', { tab: 'agents' });
    await wait(500);
    assert.equal(await has('#tab-now'), true, 'nothing playing: the Now tab is there anyway');
    await click('#tab-now'); await until(async () => /Nothing is playing/.test(await js("document.getElementById('isl').innerText")), 'and says nothing is playing');
    await closeIsland();

    /* any player: Music, with what the system shares */
    const cover = 'data:image/png;base64,' + PNG.toString('base64');
    play({ bundle: 'com.apple.Music', appName: 'Music', title: 'Sunday Morning Coffee', artist: 'The Capybaras', album: 'Hot Springs', duration: 200, elapsed: 30, playing: true, art: cover });
    await until(() => has('.bar .bars') && has('.bar .earart'), 'live activity: the cover and moving bars in the notch');
    await check('notch-music');
    await openNow();
    assert.equal(await txt('.nowtitle'), 'Sunday Morning Coffee');
    assert.equal(await txt('.nowsub'), 'The Capybaras · Hot Springs');
    assert.match(await txt('.nowsrc'), /Music/);
    assert.match(await txt('#now-t'), /^0:3\d$/, 'the clock runs from where it was');
    await check('now-music');
    // the clock moves by itself
    const t1 = await txt('#now-t'); await wait(1300); assert.notEqual(await txt('#now-t'), t1, 'it keeps time');
    await click('#now-toggle');
    await until(() => log().includes('toggle'), 'play/pause sent');
    assert.equal(await js("document.getElementById('now-toggle').getAttribute('aria-label')"), 'Play', 'paused at once');
    await click('#now-next');
    await until(() => log().includes('next'), 'next sent');
    // click the middle of the bar: seek to 100 s
    await js("(() => { const t = document.getElementById('now-track'), r = t.getBoundingClientRect(); t.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + 2 })); })()");
    await until(() => log().some((l) => /^seek:(99|100)\./.test(l)), 'seek to the middle');
    assert.equal(await has('#now-rew'), false, 'music: no 10-second skips');
    assert.equal(await has('#now-shuffle'), false, 'shuffle is Spotify\'s');
    done.push('any player: notch, card, clock, play/pause, next, seek');

    /* Spotify: the system says only "Spotify plays"; Spotify itself tells the rest */
    play({ bundle: 'com.spotify.client', appName: 'Spotify', playing: true });
    await until(async () => (await txt('.nowtitle')) === 'Late Night Drive', 'the track from Spotify');
    assert.equal(await txt('.nowsub'), 'Sample Artist · Neon Roads');
    assert.match(await txt('.nowsrc'), /Spotify/);
    await until(() => js("(document.querySelector('.nowart') || {}).src?.startsWith('data:image/png')"), 'the cover, fetched');
    assert.equal(await txt('#now-vol'), '60%');
    assert.equal(await js("document.getElementById('now-repeat').classList.contains('on')"), true);
    await check('now-spotify');
    await click('#now-shuffle');
    await until(() => js("document.getElementById('now-shuffle').classList.contains('on')"), 'shuffle on');
    await click('#now-vol-up');
    await until(async () => (await txt('#now-vol')) === '70%', 'louder');
    done.push('Spotify: track, cover, shuffle, repeat, volume');

    /* YouTube in Brave: the tab tells which video; its thumbnail; 10-second skips */
    play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', playing: true, duration: 600, elapsed: 120 });
    await until(async () => (await txt('.nowtitle')) === 'How pixel art animation works', 'the video title from the tab, tidied');
    assert.equal(await txt('.nowsrc').then((t) => /YouTube · Brave/.test(t)), true);
    assert.equal(await js("document.querySelector('.nowart').classList.contains('wide')"), true, 'a video thumbnail is wide');
    assert.equal(await has('#now-shuffle'), false);
    await check('now-youtube');
    await click('#now-fwd');
    await until(() => log().some((l) => /^seek:13\d\./.test(l)), 'forward 10 seconds');
    await click('#now-rew');
    await until(() => log().filter((l) => l.startsWith('seek:')).length >= 3, 'back 10 seconds');
    // YouTube gives the system no Next: the app loads YouTube's own up-next video in that tab
    const sent = log().length;
    await click('#now-next');
    await until(() => fs.existsSync(TAB) && fs.readFileSync(TAB, 'utf8') === 'https://www.youtube.com/watch?v=NeXtViDeO01', 'Next loads the up-next video in the same tab');
    assert.equal(log().length, sent, 'and sends no system Next (YouTube ignores it)');
    // Previous: back to the start first; from the start, the video before
    await click('#now-prev');
    await until(() => log().includes('seek:0'), 'Previous mid-video goes back to the start');
    play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', playing: true, duration: 600, elapsed: 1 });
    await wait(600);
    await click('#now-prev');
    await until(() => fs.readFileSync(TAB, 'utf8') === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'Previous at the start goes back to the video before');
    // a paused video: the browser still says "playing" to the system, but its speed is 0, and that decides
    play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', playing: true, rate: 0, duration: 600, elapsed: 30 });
    await until(async () => (await js("document.getElementById('now-toggle').getAttribute('aria-label')")) === 'Play', 'a paused video shows as paused');
    play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', playing: true, rate: 1, duration: 600, elapsed: 30 });
    await until(async () => (await js("document.getElementById('now-toggle').getAttribute('aria-label')")) === 'Pause', 'and as playing again');
    await closeIsland();
    await check('notch-youtube');
    done.push('YouTube: title, thumbnail, skips, next and previous videos, paused or playing');

    /* a browser the system tells nothing about (no title, no speed): whether it makes sound decides, the tab gives the video */
    play({ bundle: 'com.apple.Music', appName: 'Music', title: 'Between', artist: 'B', duration: 100, elapsed: 1, playing: false });
    await wait(400);
    fs.writeFileSync(AUD, '1');
    play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', playing: true, rate: 0, late: ['info'] });
    await until(async () => (await state()).now && (await state()).now.playing && /pixel art/.test((await state()).now.title), 'a silent-about-itself browser playing YouTube shows');
    fs.writeFileSync(AUD, '0');
    play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', playing: true, rate: 0, late: ['info'] });
    await until(async () => (await state()).now && !(await state()).now.playing, 'and pauses when its sound stops');
    done.push('a browser without details: its sound decides');
    // a browser that takes ages to answer about its tabs (busy, or a permission prompt nobody answered): what the system
    // says shows at once anyway; before, each new reading waited for its own lookup and nothing ever showed
    fs.writeFileSync(path.join(dir, 'slow'), '1');
    play({ bundle: 'com.apple.Music', appName: 'Music', title: 'Between', artist: 'B', duration: 100, elapsed: 1, playing: false });
    await wait(300);
    for (let i = 0; i < 4; i++) { play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', title: 'Lo-fi beats to code to', duration: 0, playing: true }); await wait(1500); }
    assert.equal((await state()).now && (await state()).now.title, 'Lo-fi beats to code to', 'shown while the lookup is still going');
    fs.rmSync(path.join(dir, 'slow'));
    done.push('a slow browser still shows at once');

    /* stopped and silent: it goes away */
    play({ bundle: 'com.brave.Browser', appName: 'Brave Browser', playing: false });
    // a paused video still shows (the tab is there); a player that says nothing and doesn't play goes away
    play({ bundle: 'org.videolan.vlc', appName: 'VLC', playing: false });
    await until(async () => !(await has('.bar .bars')), 'nothing playing: no live activity');
    isl().webContents.send('island-open', { tab: 'agents' });
    await click('#tab-now'); await until(async () => /Nothing is playing/.test(await js("document.getElementById('isl').innerText")), 'the Now tab says nothing is playing');
    done.push('goes away (the tab stays, saying so)');

    /* the setting turns it off */
    play({ bundle: 'com.apple.Music', appName: 'Music', title: 'Again', artist: 'A', duration: 100, elapsed: 1, playing: true, art: cover });
    await until(() => has('#tab-now'), 'back');
    await js("window.pet.saveSettings({ nowPlaying: false })");
    await until(async () => !(await has('#tab-now')) && !(await has('.bar .bars')), 'off: no tab, no live activity');
    done.push('setting');

    console.log('PASS now playing: ' + done.join('; '));
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 3).join('\n'));
  }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* temp */ }
  app.exit(0);
});
