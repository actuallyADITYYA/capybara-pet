// Renders every island screen to PNGs for a visual check (no mouse needed).
//   npx electron test/island-shots.js <out dir>
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const out = path.resolve(process.argv[process.argv.length - 1]);
fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-shots-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47911';
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, name: 'Josh', usageLimits: true,
  messages: [{ time: '09:30', text: 'Standup!' }, { time: '13:00', text: 'Lunch' }], fixedMessage: 'Ship v2' }));
// sample Claude Code usage: a week of logs and a stand-in for Anthropic's limits endpoint
{
  const home = path.join(dir, 'claude'), DAY = 86400000, now = Date.now();
  const proj = path.join(home, 'projects', 'p'); fs.mkdirSync(proj, { recursive: true });
  const rows = []; let n = 0;
  const add = (t, model, cwd, i, o, cr) => rows.push(JSON.stringify({ type: 'assistant', timestamp: new Date(t).toISOString(), sessionId: 's' + (n % 5), cwd, requestId: 'r' + n, message: { id: 'm' + (n++), model, usage: { input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: 0 } } }));
  [3, 9, 6, 12, 4, 10, 8].forEach((k, d) => { for (let j = 0; j < k; j++) add(now - (6 - d) * DAY - j * 60000, j % 3 ? 'claude-opus-5-5' : 'claude-sonnet-5-5', ['/u/shop', '/u/blog', '/u/api'][j % 3], 20000, 30000, 2000000); });
  fs.writeFileSync(path.join(proj, 'a.jsonl'), rows.join('\n') + '\n');
  fs.writeFileSync(path.join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'sample', expiresAt: now + DAY, subscriptionType: 'max' } }));
  const srv = require('http').createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ five_hour: { utilization: 74, resets_at: new Date(now + 2.4 * 3600000).toISOString() }, seven_day: { utilization: 64, resets_at: new Date(now + 4.6 * DAY).toISOString() }, seven_day_opus: { utilization: 38, resets_at: new Date(now + 4.6 * DAY).toISOString() } })); }).listen(47919);
  process.env.CAPY_CLAUDE_HOME = home; process.env.CAPY_USAGE_URL = 'http://127.0.0.1:47919/'; process.env.CAPY_CLAUDE_BIN = '/usr/bin/false';
}
require('../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const { LINT } = require('./layout-lint.js');
const problems = [];
async function shot(name) {
  await wait(650);
  for (const p of await js(LINT)) problems.push(name + ': ' + p);   // the same layout rules as the Ask test, on every screen
  const r = await js("(() => { const b = document.getElementById('isl').getBoundingClientRect(); return { x: Math.floor(b.left), y: 0, width: Math.ceil(b.width), height: Math.ceil(b.bottom) + 2, h: Math.round(b.height) }; })()");
  const img = await isl().webContents.capturePage({ x: r.x, y: 0, width: r.width, height: r.height });
  fs.writeFileSync(path.join(out, name + '.png'), img.toPNG());
  return r.h;
}

app.whenReady().then(async () => {
  for (let i = 0; i < 60 && !isl(); i++) await wait(100);
  await wait(1500);
  await js('window.__keepOpenOnBlur = true; window.__syntheticOnly = true');   // ignore the real mouse and focus on this Mac
  const heights = {};
  heights.closed = await shot('00-closed');
  app.emit('second-instance');                                     // "Settings…": opens the island on Settings
  await wait(600);
  await click('#tab-usage'); await wait(1500); heights.usage = await shot('04-usage');
  await click('#tab-home'); heights.home = await shot('01-home');
  await click('#tab-friends'); heights.friends = await shot('02-friends');
  await click('#tab-settings');
  for (const k of ['look', 'reminders', 'focus', 'claude', 'island', 'general']) { await click('#sec-' + k); heights[k] = await shot('settings-' + k); }
  await click('#sec-look'); await click('#furColor-any'); heights.picker = await shot('settings-look-picker');
  await click('#cp-swatch ~ .btn'); await click('#set-accessory'); heights.accessories = await shot('settings-look-accessories');
  await click('#acc-duckling'); await click('.rows .row .btn.primary'); heights.lookDuck = await shot('settings-look-duckling');
  await click('#tab-home'); await click('.pillbtn[aria-haspopup=menu]'); heights.menu = await shot('03-status-menu');
  console.log('HEIGHTS ' + JSON.stringify(heights));
  console.log(problems.length ? 'FAIL layout\n' + problems.join('\n') : 'PASS layout: ' + Object.keys(heights).length + ' screens');
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(0);
});
