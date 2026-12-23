// Windows: what's playing is read from the system's media controls (nowplaying.js, PowerShell + WinRT). A stand-in
// player (Windows' own MediaPlayer, in PowerShell) plays a tone as "Capy Test Song": the reader sees it playing,
// pausing from the app reaches it, and the reader stops when asked.   node test/nowplaying-win.js   (Windows only)
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
if (process.platform !== 'win32') { console.log('PASS now playing (Windows): skipped, not Windows'); process.exit(0); }
const NP = require('../nowplaying.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-npwin-'));
// a quiet two-second tone
const wav = path.join(dir, 'tone.wav'), sr = 22050, n = sr * 2, b = Buffer.alloc(44 + n * 2);
b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / sr) * 2 * Math.PI * 220) * 300), 44 + i * 2);
fs.writeFileSync(wav, b);
const PLAYER = `Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Playback.MediaPlayer, Windows.Media.Playback, ContentType = WindowsRuntime]
$null = [Windows.Media.Core.MediaSource, Windows.Media.Core, ContentType = WindowsRuntime]
$p = New-Object Windows.Media.Playback.MediaPlayer
$p.Source = [Windows.Media.Core.MediaSource]::CreateFromUri([Uri]'${'file:///' + wav.replace(/\\/g, '/')}')
$p.IsLoopingEnabled = $true
$u = $p.SystemMediaTransportControls.DisplayUpdater
$u.Type = [Windows.Media.MediaPlaybackType]::Music; $u.MusicProperties.Title = 'Capy Test Song'; $u.MusicProperties.Artist = 'Capy Band'; $u.Update()
$p.Play()
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
Start-Sleep -Seconds 60`;

(async () => {
  const player = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PLAYER], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let said = ''; player.stdout.on('data', (d) => (said += d)); player.stderr.on('data', (d) => (said += d));
  const states = [];
  const np = NP.create({ appRoot: path.join(__dirname, '..'), send: (s) => states.push(s) });
  try {
    for (let i = 0; i < 100 && !/ready/.test(said); i++) await wait(100);
    if (!/ready/.test(said)) throw new Error('the stand-in player did not start: ' + said.slice(0, 300));
    await wait(1500);
    np.start();
    const t0 = Date.now(), seen = () => states.filter(Boolean).reverse().find((s) => s.title === 'Capy Test Song');
    while (!seen() && Date.now() - t0 < 25000) await wait(250);
    const s = seen();
    if (!s) {   // what the reader itself says, errors included, and the player's own output
      const src = require('fs').readFileSync(path.join(__dirname, '..', 'nowplaying.js'), 'utf8');
      const enc = /const WIN_ENCODED = /.test(src) ? NP.__winEncoded : null;
      let out = '';
      if (enc) { const r = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc], { env: { ...process.env, CAPYNP: 'stream' }, windowsHide: true }); r.stdout.on('data', (d) => (out += d)); r.stderr.on('data', (d) => (out += 'ERR ' + d)); await wait(9000); r.kill(); }
      throw new Error('never saw the song; last: ' + JSON.stringify(states.slice(-3)).slice(0, 300) + ' | reader: ' + out.slice(0, 1500) + ' | player: ' + said.slice(0, 800));
    }
    assert.equal(s.artist, 'Capy Band');
    // a machine without a sound device (GitHub's) can't actually play, so "playing" is only checked where it can be
    const sound = Number(require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_SoundDevice | Measure-Object).Count'], { encoding: 'utf8' }).trim()) > 0;
    if (sound) {
      assert.equal(s.playing, true, 'it plays');
      assert(np.command('toggle'), 'pause accepted');
      const t1 = Date.now();
      while (!(states.at(-1) && states.at(-1).title === 'Capy Test Song' && states.at(-1).playing === false) && Date.now() - t1 < 15000) await wait(250);
      assert.equal(states.at(-1).playing, false, 'paused from the app');
    } else assert(np.command('toggle'), 'commands reach the player');
    np.stop();
    console.log('PASS now playing (Windows): reads the system media controls (title, artist' + (sound ? ', playing), pauses from the app' : '); no sound device here, so playing and pausing are not checked'));
  } catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  try { np.stop(); } catch (e) { /* stopped */ }
  player.kill();
  setTimeout(() => process.exit(process.exitCode || 0), 500);
})();
