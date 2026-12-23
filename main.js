const Sprite = { G: 96, GROUND: 90, MID: 48 };   // the sprite's grid (src/sprite.js): window size, floor line, middle
// a window position Electron accepts: finite numbers (a bad one throws in the main process and takes the app down)
const place = (x, y) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < 1e6 && Math.abs(y) < 1e6;
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, systemPreferences, shell, dialog, protocol, powerMonitor, safeStorage, Notification } = require('electron');
// Electron only takes whole numbers for window positions and sizes, and throws in the main process (taking the app down)
// on anything else, -0 included (what Math.round(-0.3) gives just above the top of a screen). Every window's moves come
// through here: rounded, -0 made 0, and one that isn't a real place (NaN, Infinity, miles off) is skipped.
for (const fn of ['setBounds', 'setPosition', 'setSize']) {
  const real = BrowserWindow.prototype[fn];
  const r = (v) => (typeof v === 'number' ? Math.round(v) + 0 : v);
  BrowserWindow.prototype[fn] = function (...a) {
    if (fn === 'setBounds') a[0] = Object.fromEntries(Object.entries(a[0] || {}).map(([k, v]) => [k, r(v)]));
    else a = a.map((v) => (typeof v === 'boolean' ? v : r(v)));
    const nums = (fn === 'setBounds' ? Object.values(a[0]) : a).filter((v) => typeof v !== 'boolean');
    if (nums.every((v) => Number.isFinite(v) && Math.abs(v) < 1e6)) return real.apply(this, a);
  };
}
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const pages = require('./pages');
const fs = require('fs');
const http = require('http');

const GRID = 96;                 // logical sprite grid (see src/sprite.js)
const AGENT_PORT = (!app.isPackaged && Number(process.env.CAPY_AGENT_PORT)) || 47831;   // local-only port for AI-agent hooks (dev can move it)

// release builds refuse remote debugging (fuses already block --inspect / NODE_OPTIONS / run-as-node)
if (app.isPackaged && process.argv.some((a) => /^--(remote-debugging|inspect|js-flags)/i.test(a))) app.exit(1);

// the app's own pages load from capy://app/ (see pages.js)
protocol.registerSchemesAsPrivileged([{ scheme: 'capy', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// dev only: CAPY_USER_DATA=/some/dir runs a second, separate capybara (e.g. to test friends on one computer)
if (!app.isPackaged && process.env.CAPY_USER_DATA) app.setPath('userData', process.env.CAPY_USER_DATA);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

/* ───────────── settings ───────────── */
const DEFAULTS = {
  name: '',
  furColor: '#a76c4c',
  blushColor: '#eca8a8',
  pattern: 'classic',         // classic | plain | freckles
  accessory: 'carrot',        // what he wears on his head: carrot, none, mandarin, duckling, ... (see Sprite.ACCESSORIES)
  scale: 3,                   // screen pixels per logical pixel (2 / 3 / 4)
  sound: true,
  agentReactions: true,
  hopToIsland: true,           // when Claude needs you he hops up into the notch, and back down once it's answered
  lives: 'island',             // island | desktop: new installs start in the island; drag him out of Home to the desktop
  nowPlaying: true,            // the Now tab and the island's live activity: what's playing (Spotify, YouTube, any player)
  stretchEvery: 45,           // minutes, 0 = off
  waterEvery: 60,
  pomodoro: { focus: 25, rest: 5 },
  messages: [],               // [{ time: '09:30', text: 'Standup!' }]
  fixedMessage: '',
  peek: false,
  launchAtLogin: false,
  position: null,
  firstRun: true,
  friendsEnabled: false,       // v2 friends: off until turned on in Settings (see friends.js)
  friendAnimations: true,      // snacks, greetings and visits play as animations (off: they only show in the chat)
  island: true,                // v2: the island at the top of the screen (island.js, src/island.html)
  islandStyle: process.platform === 'darwin' ? 'pill' : 'line',   // off the notch, Windows/Linux: line (a thin line that opens) | pill
  islandDisplay: 'auto',       // auto (the screen with a notch, else the main one) | menubar | mouse (follows the pointer) | display:<name>
  islandHideIdle: false,       // nothing happening: shrink to the bare notch; hovering makes the capybara peek out
  islandAutoClose: 60,         // seconds without activity before an open island folds (0 = never)
  islandAway: 3,               // minutes without keyboard or mouse before the island hides (0 = never); requests still show
  approvals: true,             // answer Claude Code's permission requests in the island
  usageLimits: false,          // show Claude plan limits in the island (reads Claude Code's own sign-in); off until the user asks
  statusMode: 'auto',          // what friends see: auto | available | coding | focusing | away | invisible
  shareActivity: true,         // auto status may say Coding / Focusing; off: friends only ever see Online or Away
  agentToken: '',              // secret in every Claude Code hook call, so no other program can answer for you
  askProvider: 'anthropic',    // Ask tab: which AI answers (keys live encrypted in ask-keys.json, never in here)
  askModel: '',                // '' = the provider's first model
  askWeb: true,                // Claude may search the web for an answer
};

let settings = { ...DEFAULTS, pomodoro: { ...DEFAULTS.pomodoro } };
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    settings = { ...DEFAULTS, ...saved, pomodoro: { ...DEFAULTS.pomodoro, ...(saved.pomodoro || {}) } };
    if (!('lives' in saved)) settings.lives = 'desktop';   // upgrading from v1: he stays on the desktop he's always lived on
    delete settings.usedIslandHome; delete settings.license; delete settings.coreKey;   // (from when the app was sold)
    if (!['classic', 'plain', 'freckles'].includes(settings.pattern)) settings.pattern = 'classic';
    if (!/^[a-z]{2,12}$/.test(String(settings.accessory))) settings.accessory = 'carrot';   // the sprite draws the carrot for anything it doesn't know
    if (![2, 3, 4].includes(Number(settings.scale))) settings.scale = 3;
    delete settings.bellyColor; delete settings.orange;
  } catch (e) { /* first run */ }
}
function saveSettings() {
  // whole file or nothing: on a full disk, writing straight over it left it empty
  const f = settingsFile(), tmp = f + '.tmp', text = JSON.stringify(settings, null, 2);
  try {
    fs.writeFileSync(tmp, text);
    try { fs.renameSync(tmp, f); } catch (e) { fs.writeFileSync(f, text); }   // Windows: something has the file open for a moment
  } catch (e) { console.warn('save failed', e.message); }
}
const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

/* ───────────── windows ───────────── */
let petWin = null, settingsWin = null, tray = null;
let home = { x: 0, y: 0 };      // where the pet "lives" (peek mode slides it down from here)
let popped = false;              // peek mode: temporarily out for a reminder
const size = () => GRID * settings.scale;

function send(channel, ...args) {
  if (petWin && !petWin.isDestroyed()) petWin.webContents.send(channel, ...args);
}
function broadcast(channel, ...args) {
  BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.webContents.send(channel, ...args); });
}

function defaultHome() {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - size() - 40, y: wa.y + wa.height - size() + 6 };
}
function validHome(p) {
  if (!p) return false;
  const d = screen.getDisplayMatching({ x: p.x, y: p.y, width: size(), height: size() });
  const wa = d.workArea;
  return p.x + size() > wa.x + 20 && p.x < wa.x + wa.width - 20 && p.y + size() > wa.y + 20 && p.y < wa.y + wa.height - 20;
}

// peek: his window sits fully on screen, on the bottom edge of the usable area (above the Dock), and he sinks inside
// it (src/renderer.js), so the edge cuts him off. A window pushed partly off screen is handled differently from Mac to
// Mac (a screen arranged below takes it, macOS moves it), which is why peek used to look different on other Macs
function peekPos() {
  const d = screen.getDisplayNearestPoint({ x: home.x + size() / 2, y: home.y + size() / 2 });
  const wa = d.workArea;
  return { x: Math.min(Math.max(home.x, wa.x), wa.x + wa.width - size()), y: wa.y + wa.height - size() };
}
const peeking = () => !!(settings.peek && !popped);
const targetPos = () => (peeking() ? peekPos() : home);
const syncPeek = () => send('peek', peeking());   // tell him whether to sink below the edge

let anim = null;   // a move in progress (null once it's done: friends moments wait for it)
const stopAnim = () => { clearInterval(anim); anim = null; };
function animateTo(pos, ms = 380) {
  stopAnim();
  if (!petWin || petWin.isDestroyed()) return;
  const b = petWin.getBounds(), t0 = Date.now();
  anim = setInterval(() => {
    if (!petWin || petWin.isDestroyed()) return stopAnim();
    const k = Math.min(1, (Date.now() - t0) / ms), e = 1 - Math.pow(1 - k, 3);
    petWin.setBounds({
      x: Math.round(b.x + (pos.x - b.x) * e),
      y: Math.round(b.y + (pos.y - b.y) * e),
      width: size(), height: size(),
    });
    if (k >= 1) stopAnim();
  }, 16);
}

function createPetWindow() {
  home = placeFor();
  const start = targetPos();
  petWin = new BrowserWindow({
    x: start.x, y: start.y, width: size(), height: size(),
    transparent: true, frame: false, hasShadow: false, resizable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  watchDisplays();
  petWin.setAlwaysOnTop(true, 'screen-saver');
  petWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  petWin.setIgnoreMouseEvents(true, { forward: true });
  petWin.loadURL('capy://app/index.html');
  petWin.on('move', () => { if (cardNow) placeCard(); });   // the card follows him while he's dragged
  petWin.once('ready-to-show', () => {
    syncPeek();
    if (!inIsland()) petWin.showInactive();
    if (settings.firstRun) {
      settings.firstRun = false; saveSettings();
      // first meeting: in the island he says hello from the notch (once the island is up); on the desktop, in his bubble
      // (it slides out of the island itself, so "up here" is right on any screen: a notch, a menu bar, the Windows line)
      if (inIsland()) setTimeout(() => fire('hello', 'Hi, I\'m your capybara! I live up here. Hover to find me, or drag me out onto your desktop.'), 2500);
      else setTimeout(() => fire('message', 'Hi! I\'m your capybara. Right-click me for settings.'), 1500);
    }
  });
}

// his spot is remembered as a place on a screen (which screen, how far across and down its usable area), so when
// screens are plugged in, unplugged, rearranged or change resolution he stays in the same place on the same screen,
// and goes back to it when that screen returns. settings.position (absolute) is kept for older versions
function remember(b) {
  const d = screen.getDisplayMatching({ ...b, width: size(), height: size() }), wa = d.workArea;
  const f = (v, lo, span) => (span > 0 ? Math.max(0, Math.min(1.05, (v - lo) / span)) : 0);
  settings.positionScreen = { id: d.id, fx: f(b.x, wa.x, wa.width - size()), fy: f(b.y, wa.y, wa.height - size()) };
  settings.position = { x: b.x, y: b.y };
}
function placeFor() {
  const s = size(), P = settings.positionScreen, ds = screen.getAllDisplays();
  const at = (d, fx, fy) => { const wa = d.workArea; return { x: Math.round(wa.x + fx * (wa.width - s)), y: Math.round(wa.y + Math.min(fy, 1.05) * (wa.height - s)) }; };
  const d = P && ds.find((x) => x.id === P.id);
  if (d) return at(d, P.fx, P.fy);
  if (validHome(settings.position)) return { ...settings.position };
  if (!settings.position) return defaultHome();
  // his screen is gone: the same place on the nearest screen
  const near = screen.getDisplayNearestPoint(settings.position), wa = near.workArea;
  return { x: Math.min(Math.max(settings.position.x, wa.x), wa.x + wa.width - s), y: Math.min(Math.max(settings.position.y, wa.y), wa.y + wa.height - s + 6) };
}
let displayTimer = null;
function watchDisplays() {
  const check = () => {
    clearTimeout(displayTimer);
    displayTimer = setTimeout(() => {
      if (!petWin || petWin.isDestroyed()) return;
      if (drag || flight) return check();   // never move him while you hold him or while he flies; try again after
      home = placeFor();
      petWin.setBounds({ ...targetPos(), width: size(), height: size() });
    }, 500);
  };
  ['display-added', 'display-removed', 'display-metrics-changed'].forEach((e) => screen.on(e, check));
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 500, height: 800, title: 'Capybara settings', backgroundColor: '#f2ead6',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  settingsWin.setMenu(null);
  settingsWin.loadURL('capy://app/settings.html');
}

/* ───────────── applying settings ───────────── */
function applySettings(patch) {
  const prev = settings;
  const next = { ...prev, ...patch };
  if (patch.pomodoro) next.pomodoro = { ...prev.pomodoro, ...patch.pomodoro };
  next.scale = [2, 3, 4].includes(Number(next.scale)) ? Number(next.scale) : 3;
  if (!['classic', 'plain', 'freckles'].includes(next.pattern)) next.pattern = 'classic';
  if (!/^[a-z]{2,12}$/.test(String(next.accessory))) next.accessory = 'carrot';
  next.stretchEvery = num(next.stretchEvery, 0, 600, 45);
  next.waterEvery = num(next.waterEvery, 0, 600, 60);
  next.pomodoro.focus = num(next.pomodoro.focus, 1, 180, 25);
  next.pomodoro.rest = num(next.pomodoro.rest, 1, 60, 5);
  next.messages = (Array.isArray(next.messages) ? next.messages : [])
    .filter((m) => m && /^\d{2}:\d{2}$/.test(m.time) && String(m.text || '').trim())
    .map((m) => ({ time: m.time, text: String(m.text).slice(0, 120) }));
  next.name = String(next.name || '').slice(0, 24);
  next.fixedMessage = String(next.fixedMessage || '').slice(0, 80);
  if (!['auto', 'mouse', 'menubar'].includes(next.islandDisplay) && !/^display:.{1,80}$/.test(String(next.islandDisplay))) next.islandDisplay = 'auto';
  next.islandHideIdle = !!next.islandHideIdle;
  next.friendAnimations = next.friendAnimations !== false;
  if (!['line', 'pill'].includes(next.islandStyle)) next.islandStyle = process.platform === 'darwin' ? 'pill' : 'line';
  next.islandAutoClose = next.islandAutoClose === 0 ? 0 : num(next.islandAutoClose, 15, 600, 60);
  next.islandAway = num(next.islandAway, 0, 60, 3);
  next.island = !!next.island; next.approvals = !!next.approvals; next.hopToIsland = !!next.hopToIsland; next.nowPlaying = !!next.nowPlaying;
  if (next.lives !== 'island' || !next.island) next.lives = 'desktop';   // no island, nowhere to live but the desktop
  if (!['anthropic', 'openai', 'google', 'openrouter', 'ollama', 'lmstudio'].includes(next.askProvider)) next.askProvider = 'anthropic';   // ask.js PROVIDERS 
  next.askModel = String(next.askModel || '').slice(0, 200); next.askWeb = !!next.askWeb;
  settings = next;
  saveSettings();

  if (prev.scale !== settings.scale && petWin) {            // resize, keeping the feet in place
    const old = GRID * prev.scale, nw = size();
    home = { x: Math.round(home.x + (old - nw) / 2), y: home.y + old - nw };
    remember(home);
    petWin.setBounds({ ...targetPos(), width: nw, height: nw });
    saveSettings();
  }
  if (prev.peek !== settings.peek) { animateTo(targetPos()); syncPeek(); }
  if (prev.name !== settings.name && friends && friendsState.connected && settings.name) friends.rename(settings.name);
  if (['furColor', 'blushColor', 'pattern', 'accessory'].some((k) => prev[k] !== settings[k]) && friends && friendsState.connected) friends.profile({ look: myLook() });
  if (prev.shareActivity !== settings.shareActivity) updateStatus();
  if (prev.island !== settings.island) { if (settings.island && started) startIsland(); else stopIsland(); }
  if ((prev.islandDisplay !== settings.islandDisplay || prev.islandStyle !== settings.islandStyle) && island) island.replace();
  if (prev.nowPlaying !== settings.nowPlaying || prev.island !== settings.island) syncNowPlaying();
  if (prev.lives !== settings.lives) { if (settings.lives === 'island') goHome(); else comeOut(); refreshTray(); }
  pushIsland();
  if (prev.stretchEvery !== settings.stretchEvery || prev.waterEvery !== settings.waterEvery) resetSchedules();
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!settings.launchAtLogin });   // a dev run must never add Electron to login items
  broadcast('settings', publicSettings());
  refreshTray();
}
// every connected screen by name, for the island's screen picker (names stay the same across restarts; ids may not)
const displayNames = () => (app.isReady() ? screen.getAllDisplays().map((d, i) => d.label || `Screen ${i + 1}`) : []);
const publicSettings = () => {
  const { agentToken, ...rest } = settings;  // the key never goes to a page
  return { ...rest, _agentPort: AGENT_PORT, _platform: process.platform, _displays: displayNames() };
};

/* ───────────── reminders & pomodoro ───────────── */
const sched = { nextStretch: 0, nextWater: 0, lastMinute: '' };
const pomo = { running: false, phase: 'focus', endsAt: 0 };

function resetSchedules() {
  const n = Date.now();
  sched.nextStretch = settings.stretchEvery > 0 ? n + settings.stretchEvery * 60000 : 0;
  sched.nextWater = settings.waterEvery > 0 ? n + settings.waterEvery * 60000 : 0;
}
function fire(kind, text, title) {
  if (inIsland() && island) {   // he's in the island: it slides out of the notch (once the island's page is up)
    const w = island.win();
    if (w && w.webContents.isLoading()) { w.webContents.once('did-finish-load', () => setTimeout(() => fire(kind, text), 900)); return; }
    island.send('island-reminder', { kind, text: reminderText(kind, text) });
    return;
  }
  send('reminder', { kind, text });   // he reacts (a stretch, a chirp); the words go on the card beside him
  showCard({ title: title || CARD_TITLE[kind] || 'Your capybara', text: reminderText(kind, text), look: myCfg(), pose: { eyeMode: 'happy', mouth: 'smile', blush: true }, act: 'Done', ms: kind === 'stretch' ? 9000 : 8000 });
  if (settings.peek) { popped = true; animateTo(targetPos(), 300); syncPeek(); }
}
const CARD_TITLE = { stretch: 'Stretch break', water: 'Water break', pomo: 'Focus', hello: 'Your capybara', message: 'Your capybara' };
function pushPomo() {
  broadcast('pomodoro', {
    running: pomo.running, phase: pomo.phase,
    remaining: Math.max(0, Math.ceil((pomo.endsAt - Date.now()) / 1000)),
  });
}
function pomoStart() {
  pomo.running = true; pomo.phase = 'focus';
  pomo.endsAt = Date.now() + settings.pomodoro.focus * 60000;
  fire('pomo', `Focus time! ${settings.pomodoro.focus} minutes.`);
  pushPomo(); refreshTray();
}
function pomoStop() { pomo.running = false; pushPomo(); refreshTray(); }

function tick() {
  const n = Date.now();
  if (sched.nextStretch && n >= sched.nextStretch) { fire('stretch'); sched.nextStretch = n + settings.stretchEvery * 60000; }
  if (sched.nextWater && n >= sched.nextWater) { fire('water'); sched.nextWater = n + settings.waterEvery * 60000; }

  const d = new Date();
  const hhmm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const key = d.toDateString() + hhmm;
  if (key !== sched.lastMinute) {
    sched.lastMinute = key;
    settings.messages.filter((m) => m.time === hhmm).forEach((m) => fire('message', m.text, 'Reminder'));
  }

  if (pomo.running && n >= pomo.endsAt) {
    if (pomo.phase === 'focus') {
      pomo.phase = 'rest'; pomo.endsAt = n + settings.pomodoro.rest * 60000;
      fire('pomo', `Focus round done! Take a ${settings.pomodoro.rest} minute break.`);
    } else {
      pomo.phase = 'focus'; pomo.endsAt = n + settings.pomodoro.focus * 60000;
      fire('pomo', 'Break is over. Back to focus!');
    }
  }
  if (pomo.running) pushPomo();
}

/* ───────────── sound playing → headphones (see media.js) ───────────── */
let stopMediaWatch = () => {};
function startMediaWatch() {
  stopMediaWatch = require('./media.js').watch((on) => send('media', on), () => app.getAppMetrics().map((x) => x.pid));
}
app.on('will-quit', () => stopMediaWatch());

/* ───────────── dragging & cursor tracking ───────────── */
let drag = null;
const last = { gx: null, gy: null, bx: null, by: null };

function startCursorLoop() {
  setInterval(() => {
    if (!petWin || petWin.isDestroyed()) return;
    // living in the island his window is hidden and its page asleep: anything sent there would only pile up, for hours
    if (!drag && !petWin.isVisible()) { last.gx = null; return; }
    const p = screen.getCursorScreenPoint();
    if (drag) {
      petWin.setBounds({
        x: drag.x + p.x - drag.cx, y: drag.y + p.y - drag.cy, width: size(), height: size(),
      });
    }
    const b = petWin.getBounds();
    if (p.x !== last.gx || p.y !== last.gy || b.x !== last.bx || b.y !== last.by) {
      Object.assign(last, { gx: p.x, gy: p.y, bx: b.x, by: b.y });
      send('cursor', { x: p.x - b.x, y: p.y - b.y, gx: p.x, gy: p.y });
    }
  }, 16);
}
function endDrag() {
  if (!drag) return;
  drag = null;
  const b = petWin.getBounds();
  home = { x: b.x, y: b.y };
  remember(home);
  saveSettings();
  if (settings.peek && !popped) animateTo(targetPos());
  syncPeek();
  send('drag-ended');
}

/* ───────────── global keyboard / scroll (no key contents are ever read) ───────────── */
let uIOhook = null;
let hooksOn = false;
const trusted = (prompt) => process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(prompt);
let accessHint = null;
function startInputHooks() {
  // macOS: wait until Accessibility is granted, then start, so no restart is needed after granting
  if (!trusted(true)) {
    // after an update macOS can keep showing the old toggle as ON while no longer trusting the new build: say how to fix it
    if (!accessHint) accessHint = setTimeout(() => { if (!hooksOn) fire('message', 'I can\'t see your typing. In Settings > Accessibility remove me with -, then add me again.'); }, 20000);
    const id = setInterval(() => { if (trusted(false)) { clearInterval(id); startInputHooks(); } }, 2000);
    return;
  }
  clearTimeout(accessHint);
  try {
    ({ uIOhook } = require('uiohook-napi'));
    const seen = () => petWin && !petWin.isDestroyed() && petWin.isVisible();   // (hidden: see startCursorLoop)
    uIOhook.on('keydown', () => { if (seen()) send('key'); });
    uIOhook.on('wheel', (e) => { if (seen()) send('wheel', e.rotation); });
    uIOhook.on('mouseup', () => { endDrag(); pressWatch(false); });
    uIOhook.on('mousedown', () => pressWatch(true));
    uIOhook.start();
    hooksOn = true;
  } catch (e) {
    console.warn('Global input hook unavailable — typing/scroll reactions disabled.', e.message);
  }
  refreshTray();
}
function openAccessibilitySettings() {
  shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
}

/* ───────────── one-click Claude Code hooks (merged into ~/.claude/settings.json) ───────────── */
const claudeFile = (!app.isPackaged && process.env.CAPY_CLAUDE_SETTINGS) || path.join(os.homedir(), '.claude', 'settings.json');
// every event goes to POST /hook (agents.js). curl passes the hook's JSON through and prints our answer; if the app
// isn't running it fails silently and Claude Code carries on as if there were no hook. The X-Capy-Term header says
// which terminal the session runs in (program, iTerm session, tty, app bundle, Claude entry point) for "Open terminal".
const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Notification',
  'SubagentStart', 'SubagentStop', 'Stop', 'StopFailure', 'SessionEnd'];
const TERM_HEADER = `-H "X-Capy-Term: $TERM_PROGRAM|$ITERM_SESSION_ID|$(ps -o tty= -p $PPID 2>/dev/null)|$__CFBundleIdentifier|$CLAUDE_CODE_ENTRYPOINT"`;
const hookCmd = (ev) => {
  const wait = ev === 'PermissionRequest' ? 118 : ev === 'ask' ? 128 : 2;
  return `curl -s -m ${wait} -X POST -H 'Content-Type: application/json' -H 'X-Capy-Token: ${settings.agentToken}' ${TERM_HEADER} --data-binary @- 'http://127.0.0.1:${AGENT_PORT}/hook${ev === 'ask' ? '?ask=1' : ''}' 2>/dev/null || true`;
};
// Claude's multiple-choice questions arrive on PreToolUse; this hook may wait for the answer (Claude Code 2.1.85+)
const askHook = () => ({ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: hookCmd('ask'), timeout: 130 }] });
// plan limits come with every reply on Claude Code's status line; the relay passes them on and still runs (and prints)
// the status line you had before
const prevStatusFile = () => path.join(app.getPath('userData'), 'statusline-previous.sh');
const statusCmd = () => `sh -c 'i=$(cat); printf "%s" "$i" | curl -s -m 1 -X POST -H "X-Capy-Token: ${settings.agentToken}" --data-binary @- http://127.0.0.1:${AGENT_PORT}/statusline >/dev/null 2>&1; [ -f "${prevStatusFile()}" ] && printf "%s" "$i" | sh "${prevStatusFile()}"; true'`;
const ours = (entry) => JSON.stringify(entry).includes(`127.0.0.1:${AGENT_PORT}`);
function readClaudeRaw() {
  try { return fs.readFileSync(claudeFile, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? '' : null; }
}
function readClaude() {
  const raw = readClaudeRaw();
  if (raw === null) return null;
  if (!raw.trim()) return {};
  try { return JSON.parse(raw); } catch (e) { return null; }
}
function claudeConnected() {
  const c = readClaude();
  const has = (k, test) => ((c && c.hooks && c.hooks[k]) || []).some((e) => ours(e) && JSON.stringify(e).includes(settings.agentToken) && (!test || test(e)));
  return !!(c && c.hooks && settings.agentToken && HOOK_EVENTS.every((k) => has(k)) && has('PreToolUse', (e) => e.matcher === 'AskUserQuestion'));
}
// what Connect would write, and a plain list of the changes, for the preview
function plannedClaude(c) {
  const next = JSON.parse(JSON.stringify(c)), changes = [];
  next.hooks = next.hooks || {};
  const had = Object.keys(next.hooks).some((k) => (next.hooks[k] || []).some(ours));
  for (const k of Object.keys(next.hooks)) next.hooks[k] = (next.hooks[k] || []).filter((e) => !ours(e));
  for (const k of HOOK_EVENTS) (next.hooks[k] = next.hooks[k] || []).push({ hooks: [{ type: 'command', command: hookCmd(k), ...(k === 'PermissionRequest' ? { timeout: 125 } : {}) }] });
  next.hooks.PreToolUse.push(askHook());
  for (const k of Object.keys(next.hooks)) if (!next.hooks[k].length) delete next.hooks[k];
  changes.push(`${had ? 'Update' : 'Add'} Capybara Pet's hooks for ${HOOK_EVENTS.length} events (your other hooks stay as they are)`);
  changes.push('Add a hook that brings Claude\'s questions to the island');
  const sl = c.statusLine;
  if (!sl || !ours(sl)) {
    next.statusLine = { ...(sl && typeof sl === 'object' ? sl : {}), type: 'command', command: statusCmd() };
    changes.push(sl && sl.command ? 'Pass your plan limits to the island through your status line (your current status line keeps showing)' : 'Add a status line that passes your plan limits to the island (it prints nothing)');
  } else next.statusLine = { ...sl, command: statusCmd() };
  return { next, changes, prevStatus: sl && !ours(sl) && sl.command ? String(sl.command) : null };
}
let claudeOn = false;
async function connectClaude() {
  const raw = readClaudeRaw(), c = readClaude();
  if (raw === null || !c) {
    dialog.showErrorBox('Capybara', `Couldn't read ${claudeFile} (it isn't valid JSON), so nothing was changed.`);
    return;
  }
  ensureToken();
  const plan = plannedClaude(c);
  // someone else (another notch app) already answers permission requests: two cards would show for one request
  const others = ((c.hooks && c.hooks.PermissionRequest) || []).filter((e) => !ours(e));
  if (island) island.mouse(false);   // the island's window sits above the dialog; make sure it lets clicks through
  app.focus({ steal: true });
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: ['Connect', 'Cancel'], defaultId: 0, cancelId: 1, message: claudeConnected() ? 'Update Capybara Pet\'s Claude Code hooks?' : 'Connect Claude Code to Capybara Pet?',
    detail: `This changes ${claudeFile.replace(os.homedir(), '~')} (a backup is saved next to it first):\n\n• ${plan.changes.join('\n• ')}\n\nYour capybara will show what each session is doing; permission requests and Claude's questions appear in the island. Anything you don't answer within 2 minutes goes back to the terminal as usual.`
      + (others.length ? `\n\nNote: another app already handles Claude Code permission requests (${others.length} hook${others.length > 1 ? 's' : ''}). You may see two approval prompts for the same request; remove one of them if so.` : ''),
  });
  if (response !== 0) return;
  // nothing is written if the file changed while the preview was open, or if the backup can't be made
  if (readClaudeRaw() !== raw) { dialog.showErrorBox('Capybara', `${claudeFile.replace(os.homedir(), '~')} changed while you were deciding, so nothing was written. Click Connect again to see the new changes.`); return; }
  try {
    fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
    if (raw) fs.writeFileSync(claudeFile + '.capybara-backup', raw);
    if (plan.prevStatus) fs.writeFileSync(prevStatusFile(), plan.prevStatus + '\n', { mode: 0o600 });
    let real = claudeFile;   // a link (people keep their settings in a dotfiles folder): write the file it points to
    try { real = fs.realpathSync(claudeFile); } catch (e) { /* a new file */ }
    const tmp = real + '.capybara-tmp';
    fs.writeFileSync(tmp, JSON.stringify(plan.next, null, 2) + '\n');
    fs.renameSync(tmp, real);
  } catch (e) {
    dialog.showErrorBox('Capybara', `Couldn't save the change (${e.message}). Your settings file was left as it was.`);
    return;
  }
  claudeOn = claudeConnected();
  refreshTray();
  pushIsland();
  send('agent', 'done');                                   // a happy hop to confirm
}

// "Open terminal": bring forward the exact tab or window a session runs in
function openTerminal(sessionId) {
  const info = agents.terminal(sessionId);
  if (!info) return;
  const [program = '', itermId = '', tty = '', bundle = '', entry = ''] = String((info.term && info.term.raw) || '').split('|').map((x) => x.trim());
  const run = (script) => execFile('/usr/bin/osascript', ['-e', script], { timeout: 5000 }, () => {});
  const openB = (b, ...args) => execFile('/usr/bin/open', ['-b', b, ...args], { timeout: 5000 }, () => {});
  if (process.platform !== 'darwin') { if (info.cwd) shell.openPath(info.cwd); return; }
  const uuid = /([0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})/i.exec(itermId);
  if (entry === 'claude-desktop') return openB('com.anthropic.claudefordesktop');
  if (program === 'iTerm.app' && uuid) {
    return run(`tell application "iTerm2"
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if unique id of s is "${uuid[1]}" then
              select w
              tell t to select
              tell s to select
            end if
          end repeat
        end repeat
      end repeat
      activate
    end tell`);
  }
  if (program === 'Apple_Terminal' && /^ttys?\d+$/.test(tty)) {
    return run(`tell application "Terminal"
      repeat with w in windows
        repeat with t in tabs of w
          if tty of t is "/dev/${tty}" then
            set selected of t to true
            set index of w to 1
          end if
        end repeat
      end repeat
      activate
    end tell`);
  }
  if (/^[\w.-]+$/.test(bundle) && program === 'vscode' && info.cwd) return openB(bundle, info.cwd);   // VS Code or Cursor, on that folder
  if (/^[\w.-]+$/.test(bundle)) return openB(bundle);
  if (info.cwd) shell.openPath(info.cwd);
}
function ensureToken() { if (!settings.agentToken) { settings.agentToken = crypto.randomBytes(18).toString('hex'); saveSettings(); } }

/* ───────────── AI-agent hooks: http://127.0.0.1:47831/event/{thinking|done|idle} ───────────── */
// loaded on first use
let agentsMod = null;
const agents = new Proxy({}, { get: (_t, k) => { if (!agentsMod) agentsMod = require('./agents.js').create({ onChange: () => pushIsland() }); return agentsMod[k]; } });
const tokenOk = (t) => {
  const a = Buffer.from(String(t || '')), b = Buffer.from(settings.agentToken || '');
  return b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
};
function startAgentServer() {
  ensureToken();
  const srv = http.createServer((req, res) => {
    if (req.method === 'POST' && (req.url || '').split('?')[0] === '/statusline') {   // plan limits from Claude Code's status line
      if (!tokenOk(req.headers['x-capy-token'])) { res.writeHead(403); return res.end(); }
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => { body += c; if (body.length > 2e5) req.destroy(); });
      req.on('end', () => { try { const j = JSON.parse(body); if (j && j.rate_limits) { usageApi().setLive(j.rate_limits); if (island) island.send('island-usage'); } } catch (e) { /* not JSON */ } res.writeHead(204); res.end(); });
      return;
    }
    if (req.method === 'POST' && (req.url || '').split('?')[0] === '/hook') {
      if (!tokenOk(req.headers['x-capy-token'])) { res.writeHead(403); return res.end(); }
      let body = '';
      req.setEncoding('utf8');   // (a letter split between two packets stays whole)
      req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        let p;
        try { p = JSON.parse(body); } catch (e) { res.writeHead(400); return res.end(); }
        const respond = (out) => { if (res.writableEnded) return; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(out ? JSON.stringify(out) : ''); };
        res.on('close', () => { if (!res.writableEnded) agents.goneFor(respond); });   // answered in the terminal, or the session went away
        const q = new URL(req.url, 'http://x').searchParams;
        // which terminal it runs in, and which agent it is (any tool can say "agent": "my-tool" or ?agent=my-tool)
        const term = String(req.headers['x-capy-term'] || '').slice(0, 400);
        if (term.replace(/\|/g, '').trim()) p.term = { raw: term, program: term.split('|')[0].trim(), tty: (term.split('|')[2] || '').trim(), entry: (term.split('|')[4] || '').trim() };
        const agent = String(q.get('agent') || p.agent || p.capy_agent || '').toLowerCase();
        p.agent = /^[a-z0-9-]{1,24}$/.test(agent) ? agent : (p.term && p.term.entry === 'claude-desktop' ? 'claude-desktop' : undefined);
        const r = agents.hook(p, respond, { approvals: settings.approvals && !!(island && island.win()), ask: q.get('ask') === '1' });
        if (r && settings.agentReactions) send('agent', r);
      });
      return;
    }
    const m = /^\/event\/(thinking|done|idle)\/?$/.exec(req.url || '');
    if (m && settings.agentReactions) send('agent', m[1]);
    res.writeHead(m ? 200 : 404, { 'Content-Type': 'text/plain' });
    res.end(m ? 'ok' : 'not found');
  });
  srv.on('error', (e) => console.warn('agent server:', e.message));
  srv.listen(AGENT_PORT, '127.0.0.1');
}

/* ───────────── tray & menu ───────────── */
function buildMenu() {
  return Menu.buildFromTemplate([
    ...(!update ? [] : update.phase === 'ready' ? [{ label: `Restart to update to ${update.version}`, click: () => installUpdate(true) }, { type: 'separator' }]
      : update.phase === 'downloading' ? [{ label: `Downloading ${update.version}… ${update.progress}%`, enabled: false }, { type: 'separator' }]
      : [{ label: `Version ${update.version} is out: download…`, click: () => shell.openExternal(DOWNLOAD_URL) }, { type: 'separator' }]),
    { label: 'Settings…', click: () => showSettings() },
    { type: 'separator' },
    claudeConnected()
      ? { label: 'Claude Code connected', type: 'checkbox', checked: true, enabled: false }
      : { label: 'Connect Claude Code', click: connectClaude },
    { label: 'Show island', type: 'checkbox', checked: !!settings.island, click: () => applySettings({ island: !settings.island }) },
    ...(settings.island ? [inIsland()
      ? { label: 'Bring him out to the desktop', click: () => applySettings({ lives: 'desktop' }) }
      : { label: 'Put back in the island', click: () => applySettings({ lives: 'island' }) }] : []),
    ...(!hooksOn && process.platform === 'darwin' ? [{ label: 'Enable typing reactions…', click: openAccessibilitySettings }] : []),
    { type: 'separator' },
    pomo.running
      ? { label: 'Stop Pomodoro', click: pomoStop }
      : { label: `Start Pomodoro (${settings.pomodoro.focus} min)`, click: pomoStart },
    {
      label: 'Peek mode', type: 'checkbox', checked: !!settings.peek,
      click: (item) => applySettings({ peek: item.checked }),
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
}
function refreshTray() { if (tray) tray.setContextMenu(buildMenu()); }
function createTray() {
  let img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  if (!img.isEmpty()) img = img.resize({ width: 18, height: 18 });
  tray = new Tray(img);
  tray.setToolTip('Capybara');
  tray.on('click', () => showSettings());
  refreshTray();
}

/* ───────────── IPC ───────────── */
ipcMain.handle('get-settings', () => publicSettings());
ipcMain.handle('save-settings', (_e, patch) => {
  const { firstRun, position, friendsEnabled, agentToken, statusMode, ...safe } = patch && typeof patch === 'object' ? patch : {};   // never writable from a page
  applySettings(safe);
  return publicSettings();
});
ipcMain.on('set-ignore', (e, v) => { const w = BrowserWindow.fromWebContents(e.sender); if (w && !w.isDestroyed() && (w === petWin || w === cardWin)) w.setIgnoreMouseEvents(!!v, { forward: true }); });
ipcMain.on('drag-start', () => {
  if (flight) return;   // no grabbing him mid-air
  const c = screen.getCursorScreenPoint(), b = petWin.getBounds();
  drag = { cx: c.x, cy: c.y, x: b.x, y: b.y };
  send('peek', false);   // picked up: all of him comes out
});
ipcMain.on('drag-end', endDrag);
ipcMain.on('reminder-done', () => { if (popped) { popped = false; animateTo(targetPos()); syncPeek(); } });
ipcMain.on('open-menu', () => buildMenu().popup());
ipcMain.on('pomodoro', (_e, action) => {
  if (action === 'start') pomoStart();
  else if (action === 'stop') pomoStop();
});

/* ───────────── friends (v2): mutual friends' capybaras can wave, poke and message yours ───────────── */
let friends = null;
let friendsState = { me: null, friends: [], requests: [], sent: [], connected: false };
const FRIEND_TEXT = {
  wave: (n) => `${n} waved at you!`, poke: (n) => `${n} poked you!`,
  snack: (n) => `${n} threw you a snack!`, hearts: (n) => `${n} sent you hearts!`, visit: (n) => `${n} came to visit!`,
  message: (n, t) => `${n}: ${t}`,
};
// everything that decides how the capybara is drawn: friends draw exactly this
const myLook = () => ({ v: 1, fur: settings.furColor, blush: settings.blushColor, pattern: settings.pattern, acc: settings.accessory });
function friendsApi() {
  if (!friends) {
    friends = require('./friends.js').create({
      dir: app.getPath('userData'),
      name: () => settings.name || 'Capybara friend',
      // keys and chats on disk are sealed with a key the system keychain keeps
      vault: safeStorage.isEncryptionAvailable() ? { seal: (b) => safeStorage.encryptString(b.toString('base64')), open: (b) => Buffer.from(safeStorage.decryptString(b), 'base64') } : undefined,
      onState: (s) => {
        const was = friendsState.connected;
        friendsState = s;
        if (s.connected && !was) { sentStatus = null; friends.profile({ name: settings.name || undefined, look: myLook() });   // (the name too: it may have changed while offline)
          updateStatus(); }
        broadcast('friends', { ...s, enabled: !!settings.friendsEnabled });
        pushIsland();
      },
      onEvent: onFriendEvent,
      onInfo: (msg, kind) => broadcast('friends-info', { msg, kind }),
    });
    friends.status(effectiveStatus());   // known before connecting, so "appear offline" never shows online for a moment
  }
  return friends;
}
// something from a friend arrived: on his bubble, in the island, and maybe a moment
function onFriendEvent(e) {
  if (e.muted || e.quiet) return;   // kept in the chat, nothing pops up (muted, or more than the cooldowns allow)
  const ask = e.kind === 'visit' && !e.visits;   // a visit from someone not allowed yet: ask first
  if (ask && !e.late) visitAsks[e.from.id] = Date.now();   // at once, so "Let him in" works however quickly it's clicked
  const text = ask ? `${e.from.name} wants to visit!` : (FRIEND_TEXT[e.kind] || FRIEND_TEXT.wave)(e.from.name, e.text);
  // his own bubble only when he's out on the desktop: in the island it shows there, and his hidden window would
  // keep every one queued and play them all, minutes late, the moment he came out
  const f = friendsState.friends.find((x) => x.id === e.from.id) || {};
  const carded = !inIsland();
  if (carded) {
    send('friend', { kind: e.kind, text });   // he reacts; the words go on the card beside him
    showCard({ title: e.from.name, color: tint(f.fur), text: e.kind === 'message' ? e.text : ask ? 'wants to come over' : CARD_DID[e.kind] || 'said hi', look: lookFor(f), when: 'now', act: 'Reply', friendId: e.from.id, ms: 6000 });
  }
  // living in the island, an animation plays there with its own caption, so no text slide-out first
  const inIslandAnim = settings.lives === 'island' && animates(e) && !(pomo.running && pomo.phase === 'focus');
  if (island && !inIslandAnim) island.send('island-msg', { from: { id: e.from.id, name: e.from.name, fur: f.fur, look: f.look }, kind: e.kind, text: e.text, ask, quiet: (carded && !ask) || (pomo.running && pomo.phase === 'focus') });   // (on the desktop the card shows it: the island only counts it)
  if (settings.peek) { popped = true; animateTo(targetPos(), 300); syncPeek(); }
  setTimeout(() => friendMoment(e), settings.peek ? 400 : 0);   // after he's popped up
}
const FRIEND_ACTIONS = ['add', 'accept', 'decline', 'remove', 'block', 'send', 'react', 'newCode', 'verify', 'mute', 'clear', 'allowVisits'];
ipcMain.handle('friends', (_e, action, ...args) => {
  if (action === 'enable') { settings.friendsEnabled = true; saveSettings(); const f = friendsApi(); if (f.state().moved) f.takeOver(); else f.start(); }
  else if (action === 'takeover') { settings.friendsEnabled = true; saveSettings(); friendsApi().takeOver(); }
  else if (action === 'disable') { settings.friendsEnabled = false; saveSettings(); if (friends) friends.stop(); pushIsland(); }
  else if (action === 'deleteAccount' && friends && settings.friendsEnabled) { if (friends.deleteAccount()) { settings.friendsEnabled = false; saveSettings(); } }
  else if (action === 'visitNow') {   // "Let him in": the visit that was just asked
    const id = String(args[0]), at = visitAsks[id];
    delete visitAsks[id];
    if (at && Date.now() - at < 120000) tryMoment('visit', id);
  } else if (FRIEND_ACTIONS.includes(action) && friends && settings.friendsEnabled) {
    const r = friends[action](...args.map((a) => (typeof a === 'boolean' ? a : String(a).slice(0, 200))));
    if (action === 'send') emote('wink');   // a wink when you send a friend something
    if (action === 'send' && args[1] === 'wave' && r) waved(String(args[0]), r);
  }
  return { ...(friends ? friends.state() : friendsState), enabled: !!settings.friendsEnabled };
});
app.on('will-quit', () => { if (friends) friends.stop(); });
// back from sleep the friends connection is usually dead without having closed: a new one at once, not after the next ping
app.whenReady().then(() => powerMonitor.on('resume', () => { if (friends && settings.friendsEnabled) friends.wake(); }));

/* ───────────── the card: friends' messages and reminders beside him on the desktop (src/card.html) ─────────────
   One at a time, in its own see-through window on the side of him with room, following him if he's dragged. Clicks
   pass through except on the card; Reply opens that chat in the island. One that waited over a minute is dropped. */
let cardWin = null, cardNow = null;
const cardQueue = [];
const CARD_W = 360, CARD_H = 150;   // the card (330 wide) and room for its shadow and tail
const CARD_DID = { wave: 'waved at you', poke: 'poked you', snack: 'threw you a snack', hearts: 'sent you hearts', visit: 'came to visit' };
const tint = (hex) => { const n = parseInt(String(hex || '#a76c4c').slice(1), 16) || 0; const m = (c) => Math.round(c + (255 - c) * 0.55); return `rgb(${m(n >> 16)}, ${m((n >> 8) & 255)}, ${m(n & 255)})`; };   // a light version of their fur, for the name
function cardWindow() {
  if (cardWin && !cardWin.isDestroyed()) return cardWin;
  cardWin = new BrowserWindow({
    width: CARD_W, height: CARD_H, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, show: false,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  cardWin.setAlwaysOnTop(true, 'screen-saver');
  cardWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  cardWin.setIgnoreMouseEvents(true, { forward: true });
  cardWin.loadURL('capy://app/card.html');
  cardWin.on('closed', () => { cardWin = null; cardNow = null; });
  return cardWin;
}
// beside him, its tail at his head; on his left when there's room (he usually sits bottom right), else his right
function placeCard() {
  if (!cardNow || !cardWin || cardWin.isDestroyed() || !petWin || petWin.isDestroyed()) return 'left';
  const b = petWin.getBounds(), wa = screen.getDisplayMatching(b).workArea;
  const left = b.x + b.width * 0.42 - CARD_W >= wa.x;
  const x = left ? b.x + b.width * 0.42 - CARD_W : b.x + b.width * 0.58;
  const y = b.y + b.height * 0.32 - (CARD_H - 30);
  cardWin.setBounds({ x: Math.min(Math.max(x, wa.x), wa.x + wa.width - CARD_W), y: Math.min(Math.max(y, wa.y), wa.y + wa.height - CARD_H), width: CARD_W, height: CARD_H });
  return left ? 'left' : 'right';
}
function showCard(c) {
  cardQueue.push({ ...c, id: crypto.randomBytes(4).toString('hex'), queuedAt: Date.now() });
  if (cardQueue.length > 4) cardQueue.shift();
  nextCard();
}
function nextCard() {
  if (cardNow) return;
  while (cardQueue.length && Date.now() - cardQueue[0].queuedAt > 60000) cardQueue.shift();   // old news: it's in the chat
  if (!cardQueue.length || inIsland()) { cardQueue.length = 0; return; }
  const win = cardWindow();
  if (win.webContents.isLoading()) { win.webContents.once('did-finish-load', () => setTimeout(nextCard, 50)); return; }
  cardNow = cardQueue.shift();
  const side = placeCard();
  win.showInactive();
  win.webContents.send('card', { ...cardNow, side });
}
function hideCard() { cardQueue.length = 0; if (cardWin && !cardWin.isDestroyed() && cardNow) cardWin.webContents.send('card-hide'); }
ipcMain.on('card-done', (e) => {
  if (!cardWin || e.sender !== cardWin.webContents) return;
  cardWin.hide(); cardNow = null;
  setTimeout(nextCard, 400);
});
ipcMain.on('card-action', (e) => {
  if (!cardWin || e.sender !== cardWin.webContents || !cardNow) return;
  if (cardNow.friendId && island) island.send('island-open', { tab: 'friends', friend: cardNow.friendId });   // Reply: that chat, in the island
});

/* ───────────── friends moments (src/moments.js): a snack, a greeting when you both wave, a visit ───────────── */
let MomentsMod = null;
const moments = () => MomentsMod || (MomentsMod = require('./src/moments.js'));
let moment = null;                         // the one playing on the desktop: { win, name, end, timer }
const waves = { sent: {}, got: {} };       // friend id -> the last wave each way: { at, id }
const visitAsks = {};                      // friend id -> when they asked to visit (until "Let him in")
const BOTH_WAVED = 15000;                  // two waves this close together make a greeting
const queue = [];                          // animations waiting their turn: one plays at a time, none is dropped
const WAIT_MAX = 30000;                    // one that couldn't start within 30 s (he's being dragged...) is let go
const WHAT = { snack: 'snack', bonk: 'snack', visit: 'visit', paw: 'wave', bump: 'poke', boop: 'hearts' };
// what the island says under an animation (it shows instead of the text slide-out)
const CAPTION = { snack: 'threw you a snack', bonk: 'threw you a snack', paw: 'waved at you', bump: 'poked you', boop: 'sent you hearts', visit: 'came to visit', dance: 'You both waved', clink: 'You both waved' };
const animates = (e) => settings.friendAnimations !== false && !e.late && (e.kind === 'snack' || (e.kind === 'visit' && e.visits) || !!moments().FOR[e.kind]);
const lookFor = (f) => { const l = (f && f.look) || {}; return { furColor: l.fur || (f && f.fur) || '#a76c4c', blushColor: l.blush || '#eca8a8', pattern: l.pattern || 'classic', accessory: l.acc || 'carrot' }; };
const myCfg = () => ({ furColor: settings.furColor, blushColor: settings.blushColor, pattern: settings.pattern, accessory: settings.accessory });

function friendMoment(e) {
  if (e.late) return;   // it waited on the server while we were offline: in the chat only (the server says so; no clocks involved)
  const id = e.from.id;
  if (e.kind === 'snack') tryMoment(moments().snack(e.id), id);
  else if (e.kind === 'wave') {
    const now = Date.now(), mine = waves.sent[id];
    waves.got[id] = { at: now, id: e.id };
    if (mine && now - mine.at < BOTH_WAVED) { delete waves.sent[id]; delete waves.got[id]; tryMoment(moments().together(mine.id, e.id), id); }
    else tryMoment('paw', id);   // their capybara pops up and touches paws with yours
  } else if (e.kind === 'visit') { if (e.visits) tryMoment('visit', id); else visitAsks[id] = Date.now(); }
  else if (moments().FOR[e.kind]) tryMoment(moments().FOR[e.kind], id);   // a poke is the bump, hearts the boop
}
// in line: each animation waits its turn and plays after the one before. One that can't start for 30 s (he's being
// dragged, flying...) is let go with a note; at most 4 wait (the cooldowns already keep it to a trickle)
let pumping = null;
function tryMoment(name, id) {
  if (settings.friendAnimations === false || queue.length >= 4) return;
  if (queue.some((q) => q.name === name && q.id === id)) return;   // the same one already waiting
  queue.push({ name, id, at: Date.now() });
  pump();
}
function pump() {
  clearTimeout(pumping); pumping = null;
  while (queue.length && Date.now() - queue[0].at > WAIT_MAX) {
    const q = queue.shift(), f = friendsState.friends.find((x) => x.id === q.id);
    if (f) broadcast('friends-info', { msg: `${f.name}'s ${WHAT[q.name] || 'greeting'} came while he was busy.`, kind: 'info' });
  }
  if (!queue.length || moment) return;
  if (playMoment(queue[0].name, queue[0].id)) queue.shift();
  else pumping = setTimeout(pump, 700);
}
function waved(id, waveId) {
  const now = Date.now(), theirs = waves.got[id];
  waves.sent[id] = { at: now, id: waveId };
  if (theirs && now - theirs.at < BOTH_WAVED) { delete waves.sent[id]; delete waves.got[id]; tryMoment(moments().together(waveId, theirs.id), id); }
}

// where on his screen it plays: his spot, the side with room for the friend, the notch, the screen's bottom edge
function momentLayout(name, f) {
  const b = petWin.getBounds(), disp = screen.getDisplayMatching(b), D = disp.bounds, A = disp.workArea, S = settings.scale;
  const x = b.x - D.x + 48 * S, floor = b.y - D.y + 90 * S;   // the sprite's middle and floor (Sprite.MID, Sprite.GROUND)
  const need = (moments().room(name) * S) / 2;
  return { D, L: { S, x, floor, dir: D.width - x >= need || x < need ? 1 : -1, notch: { x: D.width / 2, y: A.y - D.y }, bottom: A.y - D.y + A.height, me: myCfg(), friend: lookFor(f) } };
}
// a see-through, click-through window over his screen draws both capybaras; the real one hides under it meanwhile
function playMoment(name, friendId) {
  const f = friendsState.friends.find((x) => x.id === friendId);
  if (!f || moment || !moments().duration(name)) return false;
  if (settings.lives === 'island') {   // he lives in the island: it plays there
    if (!island || !island.win()) return false;
    island.send('island-moment', { name, me: myCfg(), friend: lookFor(f), from: { id: f.id, name: f.name, fur: f.fur, look: f.look }, caption: CAPTION[name] || '' });
    return true;
  }
  if (!petWin || petWin.isDestroyed() || !petWin.isVisible() || drag || flight || anim) return false;
  const { L, D } = momentLayout(name, f);
  const win = new BrowserWindow({
    x: D.x, y: D.y, width: D.width, height: D.height, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, show: false, enableLargerThanScreen: true, ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true);
  const end = () => {
    if (!moment || moment.win !== win) return;
    clearTimeout(moment.timer); moment = null;
    petShown(true);
    setTimeout(pump, 400);   // the next one waiting, after a breath
    setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 80);   // he's back before the overlay goes
  };
  moment = { win, name, end, timer: setTimeout(end, (moments().duration(name) + 4) * 1000) };
  win.on('closed', () => { if (moment && moment.win === win) { moment = null; petShown(true); } });
  win.webContents.once('did-finish-load', () => { win.setBounds(D); win.showInactive(); win.webContents.send('moment', { name, L }); });
  win.loadURL('capy://app/moment.html');
  return true;
}
ipcMain.on('moment-ready', (e) => { if (moment && e.sender === moment.win.webContents) petShown(false); });
// while a moment draws him on the overlay, his own window goes fully see-through, not only its drawing: Windows can
// keep showing the last frame of a see-through window whose page stopped drawing, and he was there three times
function petShown(on) { send('moment-hide', !on); if (petWin && !petWin.isDestroyed()) petWin.setOpacity(on ? 1 : 0); }
ipcMain.on('moment-done', (e) => { if (moment && e.sender === moment.win.webContents) moment.end(); });
if (!app.isPackaged) global.__capyMoment = { resetCooldowns: () => {}, queue: () => queue.map((q) => q.name), layout: (name, id) => momentLayout(name, friendsState.friends.find((x) => x.id === id)), play: playMoment, event: onFriendEvent, waved, now: () => moment && { name: moment.name, win: moment.win }, friends: (s) => { friendsState = s; } };   // for tests

/* ───────────── the island (v2): agents and friends at the top of the screen ───────────── */
let island = null;
// Claude Code usage for the island's Usage tab (usage.js): local logs, and plan limits when turned on
let usage = null;
const usageApi = () => usage || (usage = require('./usage.js').create());
function startIsland() {
  if (island || !settings.island) return;
  island = require('./island.js').create({
    url: 'capy://app/island.html', preload: path.join(__dirname, 'preload.js'),
    getMode: () => settings.islandDisplay, getStyle: () => settings.islandStyle, forced: app.isPackaged ? undefined : process.env.CAPY_ISLAND_MODE,
    store: path.join(app.getPath('userData'), 'notches.json'),   // the notch, remembered between launches
  });
  island.open();
  syncNowPlaying();
  if (!app.isPackaged) Object.assign(global, { __capyIsland: island, __capyFire: fire, __capyMenu: () => buildMenu().items });   // for tests
}
function stopIsland() { syncNowPlaying(false); if (island) island.close(); island = null; if (flight) landNow(); if (petWin && !petWin.isDestroyed() && !petWin.isVisible() && settings.lives === 'island') { petWin.setBounds({ ...targetPos(), width: size(), height: size() }); petWin.showInactive(); } }

/* ───────────── now playing (nowplaying.js): Spotify, YouTube, any player, in the island ───────────── */
let np = null, nowState = null;
const npApi = () => np || (np = require('./nowplaying.js').create({ appRoot: app.getAppPath(), send: (s) => { nowState = s; if (island) island.send('island-now', s); }, test: npTest() }));
function npTest() {   // dev and tests only: a stand-in stream (JSON lines appended to a file), a command log, a stand-in osascript
  if (app.isPackaged || !process.env.CAPY_TEST_NP_STREAM) return {};
  const file = process.env.CAPY_TEST_NP_STREAM, log = process.env.CAPY_TEST_NP_LOG;
  return {
    osascript: process.env.CAPY_TEST_OSASCRIPT, pmset: process.env.CAPY_TEST_PMSET, thumbs: process.env.CAPY_TEST_YT_THUMBS, youtube: process.env.CAPY_TEST_YT,
    command: (mode) => { if (log) fs.appendFileSync(log, mode + '\n'); },
    stream: (onLine) => { let pos = 0; const t = setInterval(() => { let b; try { b = fs.readFileSync(file); } catch (e) { return; } const s = b.subarray(pos).toString(); pos = b.length; s.split('\n').filter(Boolean).forEach(onLine); }, 100); return { kill: () => clearInterval(t) }; },
  };
}
function syncNowPlaying(on = settings.nowPlaying && !!island && (process.platform === 'darwin' || process.platform === 'win32')) {
  if (on) npApi().start(); else if (np) { np.stop(); nowState = null; }
}

/* ───────────── where he lives: on the desktop, or in the island until you drag him out of Home ───────────── */
const inIsland = () => settings.lives === 'island' && settings.island;
function reminderText(kind, text) {   // the same words his speech bubble uses (src/renderer.js buildText)
  const n = (settings.name || '').trim();
  if (kind === 'stretch') return n ? `${n}, time to stretch! Reach for the sky.` : 'Time to stretch! Reach for the sky.';
  if (kind === 'water') return n ? `${n}, have a sip of water!` : 'Have a sip of water!';
  return String(text || '');
}
// put back: the island opens on Home with his spot empty, and he flies along an arc into that spot, above the island,
// shrinking to the stage's size; where he lands is where the stage draws him, so the island takes over without a
// jump. (settings.lives is already 'island'.) If Home can't be shown (full screen, another screen), he hops into the notch
async function goHome() {
  hideCard();   // into the island: the island shows things from now on
  if (moment) moment.end();   // an animation was playing over the desktop: it's him who goes home, not a see-through window
  if (!petWin || petWin.isDestroyed()) return;
  if (!petWin.isVisible() || !island || !island.win() || flight) { if (petWin.isVisible() && !flight) petWin.hide(); pushIsland(); if (island && !flight) island.send('island-docked'); return; }
  if (drag) { drag = null; send('drag-ended'); }
  flight = { phase: 'dock' };
  pushIsland();
  island.send('island-open', { tab: 'agents', dock: true });
  await new Promise((r) => setTimeout(r, 50));   // one frame for Home to lay out; he takes off while it opens
  const w = island && island.win();
  const spot = w && await w.webContents.executeJavaScript('window.__dockSpot && window.__dockSpot()').catch(() => null);
  if (!flight || flight.phase !== 'dock') return;
  const ok = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!spot || !spot.w || ![spot.x, spot.y, spot.w, spot.h].every(ok)) return hopIn();   // Home isn't laid out right now
  const ib = w.getBounds(), S = settings.scale, s = size();
  const feet = { x: ib.x + spot.x + spot.w / 2, y: ib.y + spot.y + (spot.h * Sprite.GROUND) / Sprite.G };   // where the stage draws his feet
  const top = screen.getDisplayNearestPoint(feet).workArea.y;   // macOS keeps ordinary windows below the menu bar
  // his window as high as allowed; whatever is left he rises inside it (whole sprite pixels, so it lines up exactly)
  const wx = Math.round(feet.x - Sprite.MID * S);
  const jump = Math.max(0, Math.ceil((Sprite.GROUND * S - (feet.y - top)) / S));
  const wy = Math.round(feet.y - (Sprite.GROUND - jump) * S);
  if (!ok(wx) || !ok(wy)) return hopIn();
  petWin.setAlwaysOnTop(true, 'screen-saver', 1);   // over the island for the way in
  send('dock', { ms: 760, scale: 1 / S, jump });
  arcTo({ x: wx, y: wy }, 760, () => {
    send('dock', null);
    petWin.setAlwaysOnTop(true);
    flight = null;
    if (!inIsland()) { send('fly', 'land'); petWin.setBounds({ ...targetPos(), width: s, height: s }); pushIsland(); return; }   // brought out again on the way
    petWin.hide();
    pushIsland();
    if (island) island.send('island-docked');
  });
}
// the arc for flying in: both ways eased, a little lift in the middle
function arcTo(to, ms, done) {
  stopAnim();
  if (!to || !place(to.x, to.y)) { anim = null; return done(); }
  const b = petWin.getBounds(), t0 = Date.now(), lift = Math.min(160, 60 + Math.abs(to.x - b.x) * 0.12);
  anim = setInterval(() => {
    if (!petWin || petWin.isDestroyed()) return stopAnim();
    const k = Math.min(1, (Date.now() - t0) / ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const x = Math.round(b.x + (to.x - b.x) * e), y = Math.round(b.y + (to.y - b.y) * e - Math.sin(Math.PI * k) * lift);
    if (place(x, y)) petWin.setPosition(x, y);
    if (k >= 1) { stopAnim(); done(); }
  }, 16);
}
function hopIn() {   // no Home to land in: the hop into the notch, and he stays
  flight = { phase: 'up', staying: true };
  send('fly', 'up');
  setTimeout(() => {
    if (!flight || !island || !island.win()) return landNow();
    arc(notchSpot(), 620, true, () => { petWin.hide(); flight = null; send('fly', 'land'); pushIsland(); if (island) island.send('island-docked'); });
  }, 220);
  pushIsland();
}
// out without a drag (Settings, or the island went away): he drops back onto his spot on the desktop
function comeOut() {
  if (!petWin || petWin.isDestroyed() || petWin.isVisible()) return;
  if (island && island.win()) {
    petWin.setBounds({ ...notchSpot(), width: size(), height: size() });
    flight = { phase: 'down' }; send('fly', 'down'); petWin.showInactive();
    arc(targetPos(), 720, false, () => { flight = null; send('fly', 'land'); pushIsland(); if (inIsland()) setTimeout(goHome, 200); });   // put back again while he fell
  } else { petWin.setBounds({ ...targetPos(), width: size(), height: size() }); petWin.showInactive(); }
  pushIsland();
}
// dragged out of the island's Home card: he appears under the pointer, held where you grabbed, and the usual drag
// (main's cursor loop) carries him; letting go anywhere ends it and he lives on the desktop from then on
function dragOut(gx, gy) {
  if (!inIsland() || !petWin || petWin.isDestroyed() || flight) return false;
  const c = screen.getCursorScreenPoint(), s = size();
  const grab = { x: Math.round(s * (gx == null ? 0.5 : Math.min(0.9, Math.max(0.1, gx)))), y: Math.round(s * (gy == null ? 0.5 : Math.min(0.85, Math.max(0.3, gy)))) };
  const b = { x: c.x - grab.x, y: c.y - grab.y };
  petWin.setBounds({ ...b, width: s, height: s });
  petWin.showInactive();
  drag = { cx: c.x, cy: c.y, x: b.x, y: b.y };
  send('drag-begin', { grabY: grab.y / settings.scale });
  settings.lives = 'desktop'; saveSettings();
  broadcast('settings', publicSettings());
  refreshTray(); pushIsland();
  return true;
}

/* ───────────── his reactions to agents: a mood that lasts, short emotes, and the hop into the notch ───────────── */
const SEARCH_TOOLS = /^(WebSearch|WebFetch|Grep|Glob|ToolSearch)$/;
function moodOf(a) {   // what he looks like on the desktop while it lasts (the island shows its own cards)
  if (a.pending.length) return 'approval';
  if ((a.questions || []).length) return 'question';
  if (a.sessions.some((s) => s.state === 'error')) return 'error';
  if (a.sessions.some((s) => s.state === 'limited')) return 'limited';
  if (a.sessions.some((s) => s.state === 'working' && SEARCH_TOOLS.test(s.tool || ''))) return 'searching';
  return null;
}
let sentMood;
function emote(kind) { if (settings.agentReactions) send('emote', kind); }
function petFollows(a) {
  const m = settings.agentReactions ? moodOf(a) : null;
  if (m !== sentMood) { sentMood = m; send('mood', m); }
  const want = !!(a.pending.length || (a.questions || []).length);
  if (want && !flight && canFly()) flyUp();
  else if (!want && flight && flight.phase === 'there') flyDown();
}
// he only goes if he can be seen going: on the same screen as the island, not hidden, not held
let flight = null;   // { phase: 'up' | 'there' | 'down' }
function canFly() {
  const w = island && island.win();
  if (!settings.hopToIsland || !settings.agentReactions || !w || !petWin || petWin.isDestroyed() || !petWin.isVisible() || drag) return false;
  return screen.getDisplayMatching(petWin.getBounds()).id === screen.getDisplayMatching(w.getBounds()).id;
}
const notchSpot = () => { const b = island.win().getBounds(); return { x: Math.round(b.x + b.width / 2 - size() / 2), y: b.y }; };
const wantsHim = () => { const a = agents.snapshot(); return !!(a.pending.length || a.questions.length); };
// a flight along an arc; up: fast at first (a jump), down: faster and faster (a fall)
function arc(to, ms, up, done) {
  stopAnim();
  if (!to || !place(to.x, to.y)) { anim = null; return done(); }
  const b = petWin.getBounds(), t0 = Date.now(), lift = up ? 70 : 40;
  anim = setInterval(() => {
    if (!petWin || petWin.isDestroyed()) return stopAnim();
    const k = Math.min(1, (Date.now() - t0) / ms);
    const ey = up ? 1 - Math.pow(1 - k, 2.2) : k * k, ex = up ? k : 1 - Math.pow(1 - k, 2);
    const x = Math.round(b.x + (to.x - b.x) * ex), y = Math.round(b.y + (to.y - b.y) * ey - Math.sin(Math.PI * k) * lift);
    if (place(x, y)) petWin.setBounds({ x, y, width: size(), height: size() });
    if (k >= 1) { stopAnim(); done(); }
  }, 16);
}
function flyUp() {
  flight = { phase: 'up' };
  send('fly', 'up');
  pushIsland();
  setTimeout(() => {   // a crouch first, then off he goes
    if (!flight || flight.phase !== 'up' || !island || !island.win()) return landNow();
    arc(notchSpot(), 620, true, () => {
      if (!flight) return;
      petWin.hide();
      flight.phase = 'there';
      pushIsland();
      if (!wantsHim()) flyDown();   // answered while he was on the way
    });
  }, 220);
}
function flyDown() {
  if (!flight || !petWin || petWin.isDestroyed()) return;
  if (inIsland()) { flight = null; pushIsland(); return; }   // put back while he was up here: he stays
  flight.phase = 'down';
  pushIsland();
  if (island && island.win()) petWin.setBounds({ ...notchSpot(), width: size(), height: size() });
  send('fly', 'down');
  petWin.showInactive();
  arc(targetPos(), 720, false, () => {
    send('fly', 'land');
    flight = null;
    pushIsland();
    if (inIsland()) return setTimeout(goHome, 200);   // put back while he fell
    if (wantsHim() && canFly()) setTimeout(() => { if (!flight && wantsHim() && canFly()) flyUp(); }, 500);   // the next request came in while he fell
  });
}
function landNow() {   // straight home, no show (the island went away, or the app is quitting)
  stopAnim();
  flight = null;
  if (petWin && !petWin.isDestroyed()) { petWin.setAlwaysOnTop(true); send('dock', null); petWin.setBounds({ ...targetPos(), width: size(), height: size() }); petWin.showInactive(); send('fly', 'land'); }
}
// something dragged up to the notch: while the button is down and the pointer is over the notch, the island takes the
// mouse so a file can be dropped on it (it is click-through otherwise). The island only reacts to a real file drag
let pressTimer = null, pressOver = false;
function pressWatch(down) {
  clearInterval(pressTimer); pressTimer = null;
  if (pressOver && island) { pressOver = false; island.hold(false); island.send('island-drag', false); }
  if (!down || !island) return;
  pressTimer = setInterval(() => {
    const over = !!island && island.over(screen.getCursorScreenPoint());
    if (over === pressOver) return;
    pressOver = over;
    island.hold(over);
    island.send('island-drag', over);
  }, 80);
}
let ask = null;
const askApi = () => ask || (ask = require('./ask.js').create({ userData: app.getPath('userData'), safeStorage, appRoot: app.getAppPath(), send: (m) => { if (island) island.send('island-ask', m); if (m.done && !m.error && m.error !== null && m.sources) emote('proud'); },   // a whole answer came back
  thumbnail: (p) => nativeImage.createThumbnailFromPath(p, { width: 160, height: 160 }).then((i) => (i.isEmpty() ? '' : i.toDataURL())),
  test: app.isPackaged ? {} : { anthropic: process.env.CAPY_ANTHROPIC_URL, helper: process.env.CAPY_DICTATION_APP,
    bases: { openai: process.env.CAPY_OPENAI_URL, ollama: process.env.CAPY_OLLAMA_URL, lmstudio: process.env.CAPY_LMSTUDIO_URL },
    mail: process.env.CAPY_TEST_MAIL_LOG ? (p, n) => fs.appendFileSync(process.env.CAPY_TEST_MAIL_LOG, JSON.stringify({ p, n }) + '\n') : undefined } }));
const askInfo = async () => {
  const A = askApi();
  return { providers: Object.entries(A.PROVIDERS).map(([id, p]) => ({ id, name: p.name, key: p.key, hasKey: A.hasKey(id) })), dictation: A.canDictate(), shelf: await A.shelf() };
};
// settings live in the island; the old window is only the fallback when the island is switched off
function showSettings(section) {
  if (island && island.win()) { island.send('island-open', { tab: 'settings', section }); return; }
  openSettings();
}
function islandState() {
  return {
    me: { name: settings.name, fur: settings.furColor, status: effectiveStatus(), statusMode: settings.statusMode },
    agents: agents.snapshot(), friends: { ...friendsState, enabled: !!settings.friendsEnabled }, claude: claudeOn, approvals: settings.approvals,
    pet: flight ? flight.phase : 'home',   // up: on his way into the notch, there: in it, down: on his way home
    update, version: APP_VERSION,
  };
}
let islandPush = null, shownSessions = 0;   // shownSessions: how many the island was last told about
/* ───────────── updates (updater.js): found, downloaded and checked in the background; installed when you say, when you
   quit, or when you've been away a while. Only the latest version number is read; nothing about you is sent ───────────── */
const RELEASES = process.env.CAPY_TEST_RELEASES || 'https://api.github.com/repos/actuallyADITYYA/capybara-pet-releases/releases/latest';
const DOWNLOAD_URL = 'https://capybarapet.app/#download';
const SOURCE_URL = 'https://github.com/actuallyADITYYA/capybara-pet';
const APP_VERSION = require('./package.json').version;   // (app.getVersion() is Electron's own when run from a script)
let update = null;   // { version, phase: 'available' | 'downloading' | 'ready' | 'failed', progress } when a newer one is out
let updater = null, installing = false;
function updaterApi() {
  if (updater) return updater;
  updater = require('./updater.js').create({
    version: APP_VERSION, releases: RELEASES, dir: path.join(app.getPath('userData'), 'updates'),
    appBundle: process.platform === 'darwin' ? path.resolve(process.execPath, '..', '..', '..') : null,
    download: app.isPackaged || !!process.env.CAPY_TEST_UPDATE_INSTALL,   // a dev copy only says it's out
    onState: (s) => {
      const was = update;
      update = s && { version: s.version, phase: s.phase, progress: s.progress || 0 };
      pushIsland(); refreshTray();
      if (s && s.phase === 'ready' && !(was && was.phase === 'ready')) {   // ready: tell them once, at once
        try {
          const n = new Notification({ title: `Capybara Pet ${s.version} is ready`, body: 'Click to restart and update now. It also updates by itself when you quit.', silent: true });
          n.on('click', () => installUpdate(true)); n.show();
        } catch (e) { /* no notifications here */ }
      }
    },
    log: (m) => console.log(m),
  });
  return updater;
}
const checkUpdate = () => updaterApi().check();
function installUpdate(relaunch) {
  if (installing || !updater) return false;
  const how = updater.install({ relaunch, openFile: (f) => shell.openPath(f), opener: process.env.CAPY_TEST_UPDATE_OPENER });
  if (how === 'opened') { shell.openExternal(DOWNLOAD_URL); return false; }   // couldn't replace this copy: the installer opens, with how-to on the site
  if (how !== 'quit') return false;
  installing = true;
  app.quit();
  return true;
}
app.whenReady().then(() => {
  setTimeout(checkUpdate, Number(process.env.CAPY_TEST_UPDATE_DELAY || 20000));
  setInterval(checkUpdate, 4 * 3600 * 1000);
  powerMonitor.on('resume', () => setTimeout(checkUpdate, 15000));
  // ready and you've been away 15 minutes with nothing waiting on you: it updates and opens again
  setInterval(() => {
    // (a copy that can't be replaced where it is only opens the installer: never by itself, it did that every minute)
    if (started && update && update.phase === 'ready' && updater.canReplace() && powerMonitor.getSystemIdleTime() >= 900 && !agents.snapshot().pending.length && !(pomo && pomo.running)) installUpdate(true);
  }, 60000);
});
// quitting with an update ready: it's installed now, so the next start is the new version
app.on('before-quit', () => { if (!installing && update && update.phase === 'ready') { installing = true; updater.install({ relaunch: false, opener: process.env.CAPY_TEST_UPDATE_OPENER }); } });
ipcMain.on('update-install', () => { if (update && update.phase === 'ready') installUpdate(true); else shell.openExternal(DOWNLOAD_URL); });
function pushIsland() {   // coalesce bursts of hook calls into one update
  if (!island || islandPush) return;
  islandPush = setTimeout(() => { islandPush = null; if (!island) return; const st = islandState(); shownSessions = st.agents.sessions.length; island.send('island', st); petFollows(st.agents); }, 30);
}
function effectiveStatus() {
  if (settings.statusMode !== 'auto') return settings.statusMode;
  if (settings.shareActivity && pomo.running && pomo.phase === 'focus') return 'focusing';
  if (settings.shareActivity && agents.snapshot().sessions.some((s) => s.state !== 'done')) return 'coding';
  if (powerMonitor.getSystemIdleTime() > 600) return 'away';
  return 'available';
}
let sentStatus = null;
function updateStatus() {
  const s = effectiveStatus();
  if (friends && friendsState.connected && s !== sentStatus) { friends.status(s); sentStatus = s; pushIsland(); }
}
ipcMain.handle('island', (e, action, ...a) => {
  const w = island && island.win();
  if (!w || e.sender !== w.webContents) return;   // only the island page itself
  if (action === 'ready') { claudeOn = claudeConnected(); pushIsland(); pushPomo(); island.replace(); island.send('island-now', nowState); if (pendingInvite) { island.send('island-open', { tab: 'friends', invite: pendingInvite }); pendingInvite = null; } }
  else if (action === 'mouse') island.mouse(!!a[0]);
  else if (action === 'focus') island.focus();
  else if (action === 'blur') island.blur();
  else if (action === 'settle' && [null, 'allow', 'always', 'deny'].includes(a[1])) { if (agents.settle(String(a[0]), a[1], String(a[2])) && a[1]) emote('wink'); }
  else if (action === 'status' && ['auto', 'available', 'coding', 'focusing', 'away', 'invisible'].includes(a[0])) { settings.statusMode = a[0]; saveSettings(); updateStatus(); pushIsland(); }
  else if (action === 'settings') openSettings();
  else if (action === 'connect-claude') connectClaude();
  else if (action === 'answer' && typeof a[0] === 'string' && (a[1] === null || (a[1] && typeof a[1] === 'object'))) { const ok = agents.answer(a[0], a[1]); if (ok && a[1]) emote('wink'); return ok; }
  else if (action === 'diff') return agents.diff(String(a[0]), String(a[1]));
  else if (action === 'open-terminal') openTerminal(String(a[0]));
  else if (action === 'usage') return usageApi().snapshot({ limits: !!settings.usageLimits, force: !!a[0] }).catch(() => null);
  else if (action === 'drag-out') return dragOut(Number(a[0]), Number(a[1]));
  else if (action === 'drag-end') endDrag();
  else if (action === 'put-back') applySettings({ lives: 'island' });
  else if (action === 'now-get') return nowState ? { ...nowState, extras: npApi().extras() } : null;
  else if (action === 'now-cmd' && ['toggle', 'play', 'pause', 'next', 'previous', 'seek'].includes(a[0])) return npApi().command(a[0], Number(a[1]) || 0);
  else if (action === 'now-extra' && ['shuffle', 'repeat', 'volume'].includes(a[0])) return npApi().spotifyExtra(a[0], a[1]);
  else if (action === 'now-open') npApi().open();
  else if (action === 'ask-info') return askInfo();
  else if (action === 'ask-key' && typeof a[0] === 'string') return askApi().setKey(a[0], a[1]) ? askInfo() : null;
  else if (action === 'ask-shelf') return askApi().shelf();
  else if (action === 'ask-models' && typeof a[0] === 'string') return askApi().listModels(a[0]);
  else if (action === 'ask' && a[0] && typeof a[0] === 'object') { emote('wink'); askApi().ask({ id: String(a[0].id), text: a[0].text, file: a[0].file || null, provider: settings.askProvider, model: settings.askModel, web: settings.askWeb }); }
  else if (action === 'ask-stop') askApi().stop();
  else if (action === 'ask-new') askApi().reset();
  else if (action === 'drop') return askApi().drop(a[0]);
  else if (action === 'shelf-remove') return askApi().remove(String(a[0]));
  else if (action === 'shelf-open') askApi().open(String(a[0]), shell);
  else if (action === 'shelf-email') return askApi().email(String(a[0]), shell);
  else if (action === 'dictate') return askApi().dictate(!!a[0], (m) => { if (island) island.send('island-dictation', m); });
  else if (action === 'open-url' && /^https?:\/\/[^\s]{1,2000}$/.test(String(a[0]))) shell.openExternal(String(a[0]));
});
app.on('will-quit', () => stopIsland());

let started = false;

ipcMain.on('open-link', (_e, which) => {
  const url = { download: DOWNLOAD_URL, source: SOURCE_URL }[which];
  if (url) shell.openExternal(url);
});
ipcMain.on('quit', () => app.quit());

/* ───────────── hardening: windows only ever show the app's own pages ───────────── */
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => { if (!/^(file|capy):\/\//.test(url)) e.preventDefault(); });
});

/* ───────────── lifecycle ───────────── */
// invite links: https://capybarapet.app/f/?c=<code> opens capybara-pet://add/<code>, which lands here
const inviteCode = (url) => { const m = /^capybara-pet:\/\/add\/(?:CAPY-)?([2-9A-Z]{6})\/?$/i.exec(String(url || '')); return m ? 'CAPY-' + m[1].toUpperCase() : null; };
let pendingInvite = null;
function openInvite(url) {
  const code = inviteCode(url);
  if (!code) return false;
  if (!started || !island || !island.win()) { pendingInvite = code; return true; }   // once the island is up
  island.send('island-open', { tab: 'friends', invite: code });
  return true;
}
if (app.isPackaged) app.setAsDefaultProtocolClient('capybara-pet');   // a dev run would register the bare Electron app
app.on('open-url', (e, url) => { e.preventDefault(); openInvite(url); });
app.on('second-instance', (_e, argv) => {
  if ((argv || []).some((a) => openInvite(a))) return;   // Windows passes the link as an argument
  if (started) showSettings();
});
app.on('window-all-closed', () => { /* keep living in the tray */ });
app.on('will-quit', () => {
  try { if (uIOhook) uIOhook.stop(); } catch (e) { /* ignore */ }
});

function startApp() {
  if (started && petWin) return;
  started = true;
  createPetWindow();
  createTray();
  startCursorLoop();
  startMediaWatch();
  startInputHooks();
  startAgentServer();
  if (settings.friendsEnabled) friendsApi().start();
  claudeOn = claudeConnected();
  startIsland();
  setInterval(() => {
    updateStatus();
    const c = claudeConnected();
    // finished, failed and abandoned sessions lapse by themselves: without this the island kept showing them until the next event
    if (c !== claudeOn || agents.snapshot().sessions.length !== shownSessions) { claudeOn = c; pushIsland(); }
  }, 5000);
  // away from the computer: the island hides until you're back (requests still show)
  let away = false;
  setInterval(() => {
    const now = settings.islandAway > 0 && powerMonitor.getSystemIdleTime() >= settings.islandAway * 60;
    if (now !== away && island) { away = now; island.send('island-away', away); }
  }, 2000);
  screen.on('display-added', () => broadcast('settings', publicSettings()));
  screen.on('display-removed', () => broadcast('settings', publicSettings()));
  resetSchedules();
  setInterval(tick, 1000);
}

if (gotLock) app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  protocol.handle('capy', pages.handler);
  loadSettings();
  startApp();
});
