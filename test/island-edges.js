// Edge cases rendered for a visual check: long names, long commands, many friends/sessions, a long message.
//   [CAPY_ISLAND_MODE=pill] npx electron test/island-edges.js <out dir>
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const out = path.resolve(process.argv[process.argv.length - 1]); fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-edges-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data'); process.env.CAPY_AGENT_PORT = '47913'; process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'c.json');
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, name: 'Maximilian-Alexander-X' }));
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
async function shot(name) {
  await wait(500);
  const r = await js("(() => { const b = document.getElementById('isl').getBoundingClientRect(); return { x: Math.floor(b.left), width: Math.ceil(b.width), height: Math.ceil(b.bottom) + 2, h: Math.round(b.height) }; })()");
  fs.writeFileSync(path.join(out, name + '.png'), (await isl().webContents.capturePage({ x: r.x, y: 0, width: r.width, height: r.height })).toPNG());
  return r.h;
}
const now = Date.now();
const friends = ['Maya', 'Sam', 'Priya-Ramaswamy-Long', 'Leo', 'Jun', 'Aleksandra Wójcik', 'Kai', 'Noor', '😀 emoji name'].map((n, i) => ({ id: 'f' + i, name: n, code: 'CAPY-AAAAA' + i, fur: ['#c9a06b', '#6e4a38', '#8f8a80', '#d98c6a', '#a76c4c'][i % 5], online: i % 3 !== 2, status: ['coding', 'focusing', 'available', 'away'][i % 4], look: { v: 1, fur: ['#c9a06b', '#6e4a38', '#8f8a80', '#d98c6a', '#a76c4c'][i % 5], blush: ['#eca8a8', '#d9a0d0', '#f5c09a'][i % 3], pattern: ['classic', 'freckles', 'plain'][i % 3] }, seen: i % 3 === 2 ? now - 3 * 3600000 : 0, safety: '0412 9981 3307 5520 1846' }));
const state = (pending) => ({
  me: { name: 'Maximilian', fur: '#a76c4c', status: 'coding', statusMode: 'auto' }, claude: true, approvals: true,
  agents: { sessions: ['capybara-pet', 'a-very-long-project-name-that-goes-on', 'api', 'web', 'infra', 'mobile', 'docs'].map((p, i) => ({ id: 's' + i, project: p, step: i === 1 ? 'npm run build -- --watch --verbose --some-really-long-flag=value' : 'Edit src/file' + i + '.ts', state: i === 6 ? 'done' : i === 2 ? 'waiting' : 'working', started: now - i * 61000, updated: now })), pending },
  friends: { enabled: true, connected: true, me: { code: 'CAPY-7Q4K2M', name: 'Maximilian' }, friends, requests: [{ id: 'r1', name: 'A-Twenty-Four-Char-Name!', code: 'CAPY-BBBBBB', fur: '#c9a06b' }], sent: [] },
});
const longCmd = 'docker compose -f docker-compose.prod.yml run --rm migrate npx prisma migrate deploy && curl -X POST https://hooks.example.com/notify?with=a&very=long&query=string ' + 'x'.repeat(200);
app.whenReady().then(async () => {
  for (let i = 0; i < 60 && !isl(); i++) await wait(100);
  await wait(1500);
  const w = isl().webContents, H = {};
  await js('window.__keepOpenOnBlur = true');
  w.send('island', state([])); await wait(200);
  H.collapsed = await shot('e0-collapsed-working');
  w.send('island-open', { tab: 'agents' }); H.agents = await shot('e1-many-sessions');
  w.send('island-open', { tab: 'friends' }); await wait(100); await js("document.getElementById('tab-friends').click()"); H.friends = await shot('e2-many-friends');
  await js("document.querySelectorAll('.pal')[1].click()"); H.card = await shot('e3-friend-chat');
  await js("document.getElementById('friends-add').click()"); H.add = await shot('e4-add-long-request');
  w.send('island', state([{ id: 'p1', fp: 'x', project: 'a-very-long-project-name-that-goes-on', tool: 'Bash', title: 'Run a command?', detail: longCmd, canAlways: true }, { id: 'p2', fp: 'y', project: 'api', tool: 'Edit', title: 'Edit a file?', detail: '/x/y.ts', canAlways: true }]));
  H.approval = await shot('e5-long-approval');
  w.send('island', state([]));
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(400);
  w.send('island-msg', { from: { id: 'f0', name: 'Priya-Ramaswamy-Long', fur: '#c9a06b' }, kind: 'message', text: 'This is an eighty character message to check that wrapping works well enough ok!' });
  H.msg = await shot('e6-long-message');
  // agents: a question, a session with steps, the finished card
  const st2 = state([]);
  st2.agents.sessions[0] = { ...st2.agents.sessions[0], project: 'shop', state: 'working', step: 'Edit cart.ts', canJump: true, steps: [
    { text: 'Fix the cart totals', kind: 'prompt' }, { text: 'Read cart.ts' }, { text: 'npm test -- cart' }, { text: 'Edit cart.ts', diff: 'd1', add: 12, del: 3 }] };
  st2.agents.questions = [{ id: 'q1', project: 'shop', questions: [{ question: 'Which database should the shop use?', header: 'Database', multiSelect: false, options: [{ label: 'Postgres' }, { label: 'SQLite' }, { label: 'MySQL' }] }] }];
  w.send('island', st2); H.question = await shot('e7-question');
  st2.agents.questions = []; w.send('island', st2); await wait(200);
  w.send('island-open', { tab: 'agents' }); await wait(300);
  await js("[...document.querySelectorAll('.agent')][0].click()"); H.session = await shot('e8-session');
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(400);
  const st3 = JSON.parse(JSON.stringify(st2)); st3.agents.sessions[0].state = 'done'; st3.agents.sessions[0].final = 'Fixed the cart totals: they now add price times quantity, and all 42 tests pass.';
  w.send('island', st3); H.finished = await shot('e9-finished');
  console.log('HEIGHTS ' + JSON.stringify(H));
  fs.rmSync(dir, { recursive: true, force: true }); app.exit(0);
});
