// What the island really looks like on a Windows screen (run by .github/workflows/windows-island.yml on GitHub's
// Windows machines; also runs on a Mac). Captures, into <out dir>:
//   pane-<name>.png     what the island page drew (Home, Friends, Now, every Settings pane)
//   desk-<name>.png     the real screen at the same moment (Windows only): shows anything Windows failed to paint
//   frame-NNN.png       the real screen every 5 s while idle for 3 minutes (the island hiding and coming back)
//   log.json            the island window's visibility, size and state for every frame
//   moment-NN.png       the real screen while a friends animation plays on the desktop
//   npx electron test/windows-check.js <out dir>
const { app, BrowserWindow } = require('electron');
if (process.env.SCALE) app.commandLine.appendSwitch('force-device-scale-factor', process.env.SCALE);   // a laptop at 125 % / 150 %
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const out = path.resolve(process.argv.at(-1)); fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-wincheck-'));
process.env.CAPY_USER_DATA = path.join(dir, 'data'); process.env.CAPY_AGENT_PORT = '47941'; process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'c.json');
fs.mkdirSync(process.env.CAPY_USER_DATA);
fs.writeFileSync(path.join(process.env.CAPY_USER_DATA, 'settings.json'), JSON.stringify({ firstRun: false, islandAway: 1, name: 'Josh', sound: false }));
require('../main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
// the whole screen as Windows composited it (PowerShell + .NET); elsewhere nothing
function desk(name) {
  if (process.platform !== 'win32') return;
  const file = path.join(out, name + '.png').replace(/'/g, "''");
  try {
    execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save('${file}')`], { timeout: 20000 });
  } catch (e) { console.log('desktop capture failed:', e.message); }
}
async function pane(name) {
  await wait(900);
  fs.writeFileSync(path.join(out, 'pane-' + name + '.png'), (await isl().webContents.capturePage()).toPNG());
  desk('desk-' + name);
}
const state = async () => { const w = isl(); return { visible: w && w.isVisible(), bounds: w && w.getBounds(), island: await js('window.__islandState && window.__islandState()').catch((e) => e.message), html: await js("(() => { const r = document.getElementById('isl').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), cls: document.getElementById('isl').className, body: document.body.className }; })()").catch((e) => e.message) }; };

app.whenReady().then(async () => {
  try {
    for (let i = 0; i < 100 && !isl(); i++) await wait(100);
    await wait(3000);
    console.log('platform', process.platform, 'screen', JSON.stringify(require('electron').screen.getPrimaryDisplay().bounds), 'scale', require('electron').screen.getPrimaryDisplay().scaleFactor);
    await js('window.__keepOpenOnBlur = true');
    desk('desk-00-start');
    isl().webContents.send('island-open', { tab: 'agents' }); await pane('home');
    isl().webContents.send('island-open', { tab: 'friends' }); await pane('friends');
    for (const s of ['look', 'reminders', 'focus', 'claude', 'island', 'general']) { isl().webContents.send('island-open', { tab: 'settings', section: s }); await pane('settings-' + s); }
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await js('window.__keepOpenOnBlur = false');
    await wait(1500);
    desk('desk-line');   // closed: on Windows the thin line
    // a friends animation on the desktop: the overlay over the screen, the real capybara hidden under it
    const H = global.__capyMoment;
    H.friends({ connected: true, friends: [{ id: 'kabir', name: 'Kabir', online: true, status: 'available', look: { v: 1, fur: '#6d6a72', blush: '#f0b7c8', pattern: 'freckles', acc: 'duckling' }, fur: '#6d6a72', ready: true }], requests: [], sent: [] });
    console.log('moment started:', H.play('paw', 'kabir'));
    for (let i = 0; i < 12; i++) { await wait(250); desk('moment-' + String(i).padStart(2, '0')); }
    await wait(1500);
    console.log('moment over, overlay gone:', !H.now());
    // idle for 3 minutes: "away" is 1 minute here, so it should hide and the log shows when
    const log = [];
    for (let i = 0; i < 36; i++) {
      desk('frame-' + String(i).padStart(3, '0'));
      log.push({ t: i * 5, ...(await state()) });
      await wait(5000);
    }
    fs.writeFileSync(path.join(out, 'log.json'), JSON.stringify(log, null, 1));
    console.log('PASS windows check: captures in ' + out);
  } catch (e) {
    console.log('FAIL ' + e.stack);
    process.exitCode = 1;
  }
  app.exit(process.exitCode || 0);
});
