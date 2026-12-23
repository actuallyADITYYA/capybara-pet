// The first launch, as a new user sees it: a fresh profile (no settings at all), the real screen photographed every
// 0.4 s for 20 s, with what each window was doing. For finding glitches on the first run (Windows and Mac).
//   npx electron test/first-run-watch.js <out dir>      (writes shot-NNN.png and log.json)
const { app, BrowserWindow, screen } = require('electron');
if (process.env.SCALE) app.commandLine.appendSwitch('force-device-scale-factor', process.env.SCALE);   // a laptop at 125 % / 150 %
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const out = path.resolve(process.argv.at(-1)); fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-firstrun-'));
Object.assign(process.env, { CAPY_USER_DATA: path.join(dir, 'data'), CAPY_AGENT_PORT: '47974', CAPY_CLAUDE_SETTINGS: path.join(dir, 'c.json') });
const t0 = Date.now();
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function shot(file) {
  try {
    if (process.platform === 'win32') {
      const f = file.replace(/'/g, "''");
      execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save('${f}')`], { timeout: 20000 });
    } else if (process.platform === 'darwin') execFileSync('screencapture', ['-x', '-C', file]);
  } catch (e) { /* skip a frame */ }
}
app.whenReady().then(async () => {
  const log = [];
  for (let i = 0; Date.now() - t0 < 20000; i++) {
    const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => ({ title: w.getTitle(), visible: w.isVisible(), bounds: w.getBounds(), opacity: w.getOpacity() }));
    let island = null;
    const isl = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
    if (isl) island = await isl.webContents.executeJavaScript("window.__islandState ? (() => { const s = window.__islandState(), r = document.getElementById('isl').getBoundingClientRect(); return { view: s.view, page: s.page, mode: s.mode, w: Math.round(r.width), h: Math.round(r.height), cls: document.getElementById('isl').className }; })() : null").catch(() => null);
    const pet = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara');
    const petState = pet ? await pet.webContents.executeJavaScript('window.__petState ? window.__petState() : null').catch(() => null) : null;
    log.push({ t: ((Date.now() - t0) / 1000).toFixed(1), wins, island, pet: petState && { fly: petState.fly, docking: petState.docking, bubble: petState.bubble }, display: screen.getPrimaryDisplay().bounds });
    shot(path.join(out, `shot-${String(i).padStart(3, '0')}.png`));
    await wait(400);
  }
  fs.writeFileSync(path.join(out, 'log.json'), JSON.stringify(log, null, 1));
  console.log('PASS first-run watch: ' + log.length + ' frames in ' + out);
  app.exit(0);
});
