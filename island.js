// The island window: a transparent window at the top centre of a screen. On a Mac with a notch it sits exactly over
// the notch (enableLargerThanScreen lets Electron go above the menu bar); on a Mac without one it sits on the menu
// bar; on Windows it's a thin line on the top edge (or, if chosen, a pill floating just below it). The black shape itself is drawn by src/island.html, and the
// window ignores the mouse everywhere except over that shape.
const { BrowserWindow, screen } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');

const W = 760;   // room for the open panel (wide and short, like the notch itself); everything outside the shape is transparent and click-through
const H = 440;   // the open island tops out near 300pt; a little room for the status menu

// notch rectangles for every screen, read through macOS scripting (no native code): { x, width, height, notchX, notchW, notchH }
// cb(list), or cb(null) when the reading failed (a slow or busy Mac): a failure is not "no notch"
function readNotches(cb) {
  if (process.platform !== 'darwin') return cb([]);
  const js = `ObjC.import('AppKit'); const out = []; const s = $.NSScreen.screens;
    for (let i = 0; i < s.count; i++) { const sc = s.objectAtIndex(i), f = sc.frame; let L = null, R = null, top = 0;
      try { L = sc.auxiliaryTopLeftArea; R = sc.auxiliaryTopRightArea; top = sc.safeAreaInsets.top; } catch (e) {}
      out.push({ x: f.origin.x, width: f.size.width, height: f.size.height, notchX: L ? L.size.width : 0, notchW: L && R ? R.origin.x - L.size.width : 0, notchH: top || 0 }); }
    JSON.stringify(out)`;
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', js], { timeout: 10000 }, (err, out) => {   // slow at login
    if (err) return cb(null);
    try { cb(JSON.parse(out).filter((n) => n.notchW > 40 && n.notchH > 10)); } catch (e) { cb(null); }
  });
}

function create({ url, preload, getMode, getStyle = () => 'pill', forced, store }) {
  let notches = [], win = null, place = null, timer = null, cur = null;
  // every notch ever read, by screen size: hardware doesn't change, so a screen once seen with a notch keeps it (a new
  // resolution is a new size, read afresh). Without this, one failed or odd reading (waking up, a display change) put
  // the island into its no-notch shape and its width changed until the next good reading
  // They're kept on disk too (`store`), so even the first moment after launch, before macOS answers, is right: without
  // the notch the island takes the menu bar's shape, centred, which on a Mac with a notch is behind the camera
  const seen = new Map(), barH = new Map();
  try { for (const [k, n] of Object.entries(JSON.parse(fs.readFileSync(store, 'utf8')))) seen.set(k, n); } catch (e) { /* none yet */ }
  // the window takes the mouse when the page wants it (pointer over the island), while a press is carried over the
  // notch (a drag, see main's pressWatch), or while the pointer is on the hardware notch itself. That last one needs
  // no permission and blocks nothing (nothing on screen is clickable under the notch), and it's what lets a file
  // dragged from Finder land on the island: during a drag the page hears no pointer moves
  let wants = false, held = false, onNotch = false, applied = false, poll = null;
  function applyMouse() {
    const on = wants || held || onNotch;
    if (on !== applied && win && !win.isDestroyed()) { applied = on; win.setIgnoreMouseEvents(!on, { forward: true }); }
  }
  function onTheNotch(p) {
    if (!cur || cur.fullscreen) return false;
    const half = (cur.notchW || 180) / 2;
    return Math.abs(p.x - cur.cx) <= half && p.y >= cur.y && p.y <= cur.y + cur.notchH;
  }
  const sizeKey = (n) => `${Math.round(n.width)}x${Math.round(n.height)}`;
  // a failed reading (a busy Mac) is tried again until one works: 2 s, 4 s, ... then every 30 s
  let tries = 0, again = null;
  function learn(list) {
    clearTimeout(again);
    if (!list) { again = setTimeout(() => readNotches(learn), Math.min(30000, 2000 * 2 ** Math.min(tries++, 4))); return; }
    tries = 0;
    for (const n of list) seen.set(sizeKey(n), n);
    if (store && list.length) try { fs.writeFileSync(store, JSON.stringify(Object.fromEntries(seen))); } catch (e) { /* next time */ }
    learnSeen();
  }
  function learnSeen() {
    notches = screen.getAllDisplays().map((d) => { const n = seen.get(`${d.bounds.width}x${d.bounds.height}`); return n && { ...n, x: d.bounds.x }; }).filter(Boolean);
    place = null; apply();
  }

  // where the island goes on a given display
  function geometry(d) {
    const b = d.bounds;
    const n = notches.find((x) => Math.round(x.x) === b.x && Math.round(x.width) === b.width && Math.round(x.height) === b.height);
    if (forced !== 'pill' && forced !== 'bar' && n) return { mode: 'notch', cx: b.x + n.notchX + n.notchW / 2, y: b.y, notchW: Math.round(n.notchW), notchH: Math.round(n.notchH), display: d.id };
    if (process.platform === 'darwin' && forced !== 'pill') {
      // the menu bar's height; while it's hidden (full screen) it reads as 0, so keep the last real one
      const mb = d.workArea.y - b.y;
      if (mb >= 22) barH.set(d.id, mb);
      return { mode: 'bar', cx: b.x + b.width / 2, y: b.y, notchW: 0, notchH: barH.get(d.id) || 24, display: d.id };
    }
    // Windows (and Linux): a thin line at the very top by default, which grows into a chip, then the island; or the pill
    if (forced === 'line' || (process.platform !== 'darwin' && forced !== 'pill' && getStyle() === 'line')) return { mode: 'line', cx: b.x + b.width / 2, y: b.y, notchW: 0, notchH: 30, display: d.id };
    return { mode: 'pill', cx: b.x + b.width / 2, y: b.y + 6, notchW: 0, notchH: 32, display: d.id };
  }

  function target() {
    const ds = screen.getAllDisplays();
    const mode = getMode();
    if (mode === 'mouse') return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    if (mode === 'menubar') return screen.getPrimaryDisplay();   // macOS: the screen with the menu bar
    if (String(mode).startsWith('display:')) {   // a named screen; while it's unplugged, the usual choice
      const name = mode.slice(8), i = ds.findIndex((d, k) => (d.label || `Screen ${k + 1}`) === name);
      if (i >= 0) return ds[i];
    }
    const withNotch = ds.find((d) => notches.some((n) => Math.round(n.x) === d.bounds.x && Math.round(n.width) === d.bounds.width));
    return withNotch || screen.getPrimaryDisplay();
  }

  function apply() {
    if (!win || win.isDestroyed()) return;
    const d = target(), g = geometry(d);
    // the menu bar is hidden: a full-screen app (or auto-hide). The island stays out of the way unless something needs you
    g.fullscreen = process.platform === 'darwin' && d.workArea.y === d.bounds.y;
    const key = JSON.stringify(g);
    if (key === place) return;
    place = key; cur = g;
    win.setBounds({ x: Math.round(g.cx - W / 2), y: g.y, width: W, height: H });
    win.webContents.send('island-env', { ...g, platform: process.platform });
  }

  function open() {
    win = new BrowserWindow({
      width: W, height: H, x: 0, y: 0, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
      skipTaskbar: true, show: false, alwaysOnTop: true, enableLargerThanScreen: true, focusable: true, fullscreenable: false,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      // backgroundThrottling off: a see-through window can count as covered, and its clocks and countdowns would stop
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });
    win.loadURL(url);
    win.once('ready-to-show', () => { place = null; apply(); win.showInactive(); });
    win.on('closed', () => { win = null; });
    learnSeen();
    readNotches(learn);
    timer = setInterval(apply, 1500);   // follows the mouse (if chosen) and notices full screen
    poll = setInterval(() => { const n = onTheNotch(screen.getCursorScreenPoint()); if (n !== onNotch) { onNotch = n; applyMouse(); } }, 90);
    ['display-added', 'display-removed', 'display-metrics-changed'].forEach((e) => screen.on(e, onDisplays));
    return win;
  }
  function onDisplays() { readNotches(learn); }

  function close() {
    clearInterval(timer); clearInterval(poll); clearTimeout(again);
    ['display-added', 'display-removed', 'display-metrics-changed'].forEach((e) => screen.removeListener(e, onDisplays));
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  return {
    open, close,
    win: () => (win && !win.isDestroyed() ? win : null),
    send: (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); },
    mouse: (inside) => { wants = !!inside; applyMouse(); },
    hold: (on) => { held = !!on; applyMouse(); },   // a press carried over the notch
    onTheNotch, mouseTaken: () => applied,   // for tests
    focus: () => { if (win && !win.isDestroyed()) win.focus(); },
    blur: () => { if (win && !win.isDestroyed() && win.isFocused()) win.blur(); },
    replace: () => { place = null; apply(); },
    // is a screen point over the notch (or the collapsed island), with a little room around it
    over: (pt) => {
      if (!cur || !win || win.isDestroyed()) return false;
      const half = Math.max(cur.notchW, 200) / 2 + 60;
      return Math.abs(pt.x - cur.cx) <= half && pt.y >= cur.y - 2 && pt.y <= cur.y + cur.notchH + 36;
    },
  };
}

module.exports = { create, readNotches };
