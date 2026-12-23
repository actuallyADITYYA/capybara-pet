// Records the island for the website: short loops of Home, an approval, a chat, now playing and usage, captured
// from the real island with sample data (the user is "Josh"). Frames go to <out>/<scene>/NNNN.png with transparency;
// tools/compose-site-videos.py puts them over a desktop wallpaper and encodes them.
//   npx electron tools/record-site-videos.js <out dir>
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const out = path.resolve(process.argv.at(-1));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-site-rec-'));
const DAY = 86400000, now = Date.now();
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: '47961', CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json') });
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, name: 'Josh', usageLimits: true, lives: 'island', sound: false, friendsEnabled: false }));
// sample Claude Code usage (as in test/island-shots.js)
{
  const home = path.join(dir, 'claude'), proj = path.join(home, 'projects', 'p'); fs.mkdirSync(proj, { recursive: true });
  const rows = []; let n = 0;
  const add = (t, model, cwd) => rows.push(JSON.stringify({ type: 'assistant', timestamp: new Date(t).toISOString(), sessionId: 's' + (n % 5), cwd, requestId: 'r' + n, message: { id: 'm' + (n++), model, usage: { input_tokens: 20000, output_tokens: 30000, cache_read_input_tokens: 2000000, cache_creation_input_tokens: 0 } } }));
  [3, 9, 6, 12, 4, 10, 8].forEach((k, d) => { for (let j = 0; j < k; j++) add(now - (6 - d) * DAY - j * 60000, j % 3 ? 'claude-opus-5-5' : 'claude-sonnet-5-5', ['/u/shop', '/u/blog', '/u/api'][j % 3]); });
  fs.writeFileSync(path.join(proj, 'a.jsonl'), rows.join('\n') + '\n');
  fs.writeFileSync(path.join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'sample', expiresAt: now + DAY, subscriptionType: 'max' } }));
  Object.assign(process.env, { CAPY_CLAUDE_HOME: home, CAPY_USAGE_URL: 'http://127.0.0.1:47962/', CAPY_CLAUDE_BIN: '/usr/bin/false' });
}
// now playing from stand-ins (never this Mac's own player): a Spotify track with a cover
const STREAM = path.join(dir, 'stream.jsonl'), OSA = path.join(dir, 'osascript');
fs.writeFileSync(STREAM, '');
fs.writeFileSync(OSA, `#!/usr/bin/env node
const s = process.argv[3] || '';
if (/com\\.spotify\\.client/.test(s)) { console.log(['Golden Hour Walk', 'The Lazy Rivers', 'Warm Water', 214000, 61.5, 'playing', 'http://127.0.0.1:47962/cover.png', 'false', 'true', 70].join('\\u241E')); process.exit(0); }
process.exit(1);
`, { mode: 0o755 });
Object.assign(process.env, { CAPY_TEST_NP_STREAM: STREAM, CAPY_TEST_NP_LOG: path.join(dir, 'np.log'), CAPY_TEST_OSASCRIPT: OSA });
let COVER = null;
http.createServer((q, r) => {
  if (q.url.startsWith('/cover')) { r.writeHead(200, { 'Content-Type': 'image/png' }); return r.end(COVER); }
  r.writeHead(200, { 'Content-Type': 'application/json' });
  r.end(JSON.stringify({ five_hour: { utilization: 46, resets_at: new Date(now + 2.4 * 3600000).toISOString() }, seven_day: { utilization: 31, resets_at: new Date(now + 4.6 * DAY).toISOString() }, seven_day_opus: { utilization: 18, resets_at: new Date(now + 4.6 * DAY).toISOString() } }));
}).listen(47962, '127.0.0.1');
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const click = (sel) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].pop(); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const clickText = (t) => js(`(() => { const b = [...document.querySelectorAll('#isl button')].find((x) => x.textContent.trim() === ${JSON.stringify(t)}); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const move = (x, y) => js(`document.dispatchEvent(new MouseEvent('mousemove', { clientX: ${x}, clientY: ${y}, bubbles: true }))`);

const look = (fur, blush, pattern, acc) => ({ v: 1, fur, blush, pattern, acc });
const FRIENDS = [
  { id: 'meera', name: 'Meera', online: true, status: 'coding', look: look('#a76c4c', '#eca8a8', 'classic', 'carrot'), fur: '#a76c4c', ready: true, verified: true, safety: '4821 0937 5512 7740 2068', visits: true },
  { id: 'kabir', name: 'Kabir', online: true, status: 'focusing', look: look('#6d6a72', '#f0b7c8', 'freckles', 'duckling'), fur: '#6d6a72', ready: true, safety: '1180 2290 4471 0098 3321', visits: true },
  { id: 'sam', name: 'Sam', online: true, status: 'available', look: look('#c99a6b', '#eca8a8', 'plain', 'crown'), fur: '#c99a6b', ready: true, safety: '', visits: true },
];
const line = (me, k, x, ago, extra = {}) => ({ id: 'l' + Math.random().toString(16).slice(2, 8), me, k, x, at: Date.now() - ago * 60000, ...extra });
const CHAT = [line(false, 'wave', '', 30), line(false, 'message', 'is the new build up?', 8), line(true, 'message', 'yes, just shipped it', 7), line(true, 'message', 'the island is so much nicer now', 6, { rx: { them: 'heart' }, st: 'sent' })];
const session = (state, extra = {}) => ({ id: 's1', project: 'shop', step: 'Edit cart.ts', state, started: Date.now() - 74000, updated: Date.now(), steps: [{ text: 'Fix the cart totals', kind: 'prompt' }, { text: 'Read cart.ts' }, { text: 'Edit cart.ts', diff: 'd1', add: 12, del: 3 }], ...extra });
const state = (o = {}) => ({
  me: { name: 'Josh', fur: '#a76c4c', status: 'coding', statusMode: 'auto' }, claude: true, approvals: true, version: '2.0.3',
  agents: { sessions: [session('working')], pending: [] },
  friends: { enabled: true, connected: true, me: { id: 'me', code: 'CAPY-7KQ2MX', name: 'Josh' }, friends: FRIENDS, requests: [], sent: [], chats: { meera: CHAT } },
  ...o,
});

// capture the island window at 20 frames a second for `secs`, running the timed steps along the way
async function scene(name, secs, steps) {
  const d = path.join(out, name); fs.mkdirSync(d, { recursive: true });
  const t0 = Date.now(); let i = 0, s = 0;
  const todo = [...steps].sort((a, b) => a[0] - b[0]);
  while (Date.now() - t0 < secs * 1000) {
    const t = (Date.now() - t0) / 1000;
    while (s < todo.length && todo[s][0] <= t) { await todo[s][1](); s++; }
    const img = await isl().webContents.capturePage();
    fs.writeFileSync(path.join(d, String(i++).padStart(4, '0') + '.png'), img.toPNG());
    const next = t0 + i * 50; if (next > Date.now()) await wait(next - Date.now());
  }
  fs.writeFileSync(path.join(d, 'fps.txt'), String(i / secs));
  console.log('scene', name, i, 'frames');
}
const closeIsland = async () => { await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await move(380, 600); await wait(700); };
const send = (ch, m) => isl().webContents.send(ch, m);

app.whenReady().then(async () => {
  try {
    const { nativeImage } = require('electron'), W = 256, px = Buffer.alloc(W * W * 4);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, u = x / W, v = y / W; px[i] = Math.round(90 + 120 * v); px[i + 1] = Math.round(120 + 80 * (1 - u)); px[i + 2] = Math.round(235 - 60 * u * v); px[i + 3] = 255; }   // BGRA: a warm sunset
    COVER = nativeImage.createFromBitmap(px, { width: W, height: W }).toPNG();
    for (let i = 0; i < 80 && !isl(); i++) await wait(100);
    await wait(2500);
    await js('window.__keepOpenOnBlur = true; window.__syntheticOnly = true');
    send('island', state());
    await wait(600);

    // 1. Home: closed with an agent working, the pointer comes to the notch, the island opens on Home
    await closeIsland();
    await scene('home', 6.5, [
      [1.2, () => move(380, 10)],
    ]);
    await closeIsland();

    // 2. An approval: Claude Code asks, the island opens by itself, Allow is clicked, the session finishes
    const pending = [{ id: 'p1', fp: 'x1', project: 'shop', tool: 'Bash', title: 'Run a command?', detail: 'npm test -- cart', canAlways: true }];
    await scene('approval', 7.5, [
      [1.0, () => send('island', state({ agents: { sessions: [session('waiting')], pending } }))],
      [4.6, () => clickText('Allow')],
      [4.8, () => send('island', state({ agents: { sessions: [session('working', { step: 'npm test -- cart' })], pending: [] } }))],
      [6.0, () => send('island', state({ agents: { sessions: [session('done', { final: 'Fixed the cart totals: all 42 tests pass.' })], pending: [] } }))],
    ]);
    send('island', state()); await closeIsland();

    // 3. Friends: the chat with Meera, a new message arrives, Josh reacts with a heart
    send('island-open', { tab: 'friends' }); await wait(600);
    await click('.pal[aria-label^="Meera"]'); await wait(400);
    const incoming = line(false, 'message', 'send me a snack', 0);
    await scene('friends', 7.5, [
      [1.6, () => send('island', state({ friends: { ...state().friends, chats: { meera: [...CHAT, incoming] } } }))],
      [3.6, () => js(`[...document.querySelectorAll('.cmsgs button.bub')].pop() && [...document.querySelectorAll('.cmsgs button.bub')].pop().click()`)],
      [5.0, () => send('island', state({ friends: { ...state().friends, chats: { meera: [...CHAT, { ...incoming, rx: { me: 'heart' } }] } } }))],
    ]);
    await closeIsland();

    // 4. Now playing: a Spotify song, the clock running, the live activity in the notch first
    fs.appendFileSync(STREAM, JSON.stringify({ bundle: 'com.spotify.client', appName: 'Spotify', playing: true, rate: 1, title: 'Golden Hour Walk', artist: 'The Lazy Rivers', album: 'Warm Water', duration: 214, elapsed: 61, at: Date.now() }) + '\n');
    await wait(2500);
    await scene('now', 7, [
      [1.4, () => move(380, 10)],
      [2.0, () => click('#tab-now')],
    ]);
    await closeIsland();

    // 5. Usage: plan limits and the week
    await scene('usage', 5.5, [
      [0.6, () => send('island-open', { tab: 'usage' })],
    ]);
    console.log('DONE');
  } catch (e) { console.log('FAIL', e.stack); process.exitCode = 1; }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
