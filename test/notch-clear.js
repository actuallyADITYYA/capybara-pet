// Nothing is ever drawn behind the camera. On a Mac with a notch the island sits around the hardware notch; anything
// inside the notch's rectangle can't be seen. Every closed state (his head and what's going on, either side), the
// open island's header, a message and an animation are checked for two notch widths: no text, icon, picture or
// canvas may overlap the notch.   npx electron test/notch-clear.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-notch-'));
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: '47948', CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json') });
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, lives: 'island', name: 'Josh' }));
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const send = (ch, m) => isl().webContents.send(ch, m);

const session = (st, extra = {}) => ({ id: 's1', project: 'shop', step: 'Edit cart.ts', state: st, started: Date.now() - 74000, updated: Date.now(), steps: [{ text: 'Edit cart.ts' }], ...extra });
const F = [{ id: 'm', name: 'Meera', online: true, status: 'coding', fur: '#a76c4c', ready: true }];
const state = (o = {}) => ({ me: { name: 'Josh', fur: '#a76c4c', status: 'coding', statusMode: 'auto' }, claude: true, approvals: true, version: '9.9.9',
  agents: { sessions: [], pending: [] }, friends: { enabled: true, connected: true, me: { id: 'me', code: 'CAPY-AAAAAA', name: 'Josh' }, friends: F, requests: [], sent: [], chats: {} }, ...o });
const pending = [{ id: 'p1', fp: 'x', project: 'shop', tool: 'Bash', title: 'Run a command?', detail: 'npm test', canAlways: true }];
const CLOSED = {
  idle: state(),
  working: state({ agents: { sessions: [session('working')], pending: [] } }),
  approval: state({ agents: { sessions: [session('waiting')], pending } }),
  done: state({ agents: { sessions: [session('done', { final: 'All good.' })], pending: [] } }),
  error: state({ agents: { sessions: [session('error', { error: 'It broke' })], pending: [] } }),
  update: state({ update: { version: '9.9.9' }, agents: { sessions: [session('waiting')], pending } }),
};
// every visible thing inside the island that overlaps the notch: [what, its rectangle]
const OVER = (nw, nh) => `(() => {
  const L = innerWidth / 2 - ${nw} / 2 + 1, R = innerWidth / 2 + ${nw} / 2 - 1, B = ${nh} - 1, out = [];
  const hit = (r) => r.width > 0 && r.height > 0 && r.right > L && r.left < R && r.top < B && r.bottom > 0;
  const root = document.getElementById('isl'), walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) { if (!n.textContent.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const r of rg.getClientRects()) if (hit(r)) out.push(JSON.stringify(n.textContent.trim().slice(0, 20)) + ' ' + Math.round(r.left) + '-' + Math.round(r.right)); }
  for (const e of root.querySelectorAll('img, canvas, svg, .ico, .head, .dot, .bars, input, button')) { const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.opacity === '0') continue; const r = e.getBoundingClientRect(); if (hit(r) && !(e.tagName === 'BUTTON' && !e.textContent.trim() && !e.querySelector('*'))) out.push(e.tagName.toLowerCase() + '.' + e.className + ' ' + Math.round(r.left) + '-' + Math.round(r.right)); }
  // the gap left for the camera lines up with it, in the closed island and in the open header
  for (const g of root.querySelectorAll('.bar .gap, .hdr .gap')) { const r = g.getBoundingClientRect(); if (Math.abs(r.left - (innerWidth / 2 - ${nw} / 2)) > 1 || Math.abs(r.width - ${nw}) > 1) out.push('gap ' + Math.round(r.left) + '-' + Math.round(r.right) + ', notch ' + Math.round(innerWidth / 2 - ${nw} / 2) + '-' + Math.round(innerWidth / 2 + ${nw} / 2)); }
  if (!root.querySelector('.bar .gap, .hdr .gap, .msgcard, .momentcv') && root.getBoundingClientRect().width <= ${nw} + 2) out.push('nothing beside the camera: the island is only the notch');
  return [...new Set(out)];
})()`;

app.whenReady().then(async () => {
  const bad = [];
  try {
    for (let i = 0; i < 80 && !isl(); i++) await wait(100);
    await wait(2500);
    await js('window.__keepOpenOnBlur = true; window.__syntheticOnly = true');
    for (const nw of [179, 200]) {   // the 14" and 16" MacBook notches (in points), and a wider one
      const nh = 32;
      send('island-env', { mode: 'notch', notchW: nw, notchH: nh, fullscreen: false, platform: 'darwin' });
      for (const hide of [false, true]) {
        send('settings', { ...(await js('pet.getSettings()')), islandHideIdle: hide });
        for (const [name, st] of Object.entries(CLOSED)) {
          send('island', st); await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(450);
          for (const o of await js(OVER(nw, nh))) bad.push(`closed ${name}${hide ? ' (hide when idle)' : ''}, notch ${nw}: ${o}`);
        }
      }
      for (const [name, st] of Object.entries({ open: CLOSED.working, 'open, needs you + update': CLOSED.update })) {
        send('island', st); send('island-open', { tab: 'home' }); await wait(700);
        for (const o of await js(OVER(nw, nh))) bad.push(`${name}, notch ${nw}: ${o}`);
        await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await wait(400);
      }
      send('island', CLOSED.idle);
      send('island-msg', { from: { id: 'm', name: 'Meera', fur: '#a76c4c' }, kind: 'message', text: 'lunch at 1? the new dosa place' }); await wait(600);
      for (const o of await js(OVER(nw, nh))) bad.push(`a message, notch ${nw}: ${o}`);
      await wait(6500);
    }
    if (bad.length) throw new Error('behind the camera:\n  ' + bad.join('\n  '));
    console.log('PASS notch: nothing behind the camera, closed (every state, hidden when idle too), open, a message; two notch widths');
  } catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
