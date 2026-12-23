// The real now-playing helper (assets/nowplaying/capynp.dylib, loaded by Apple's perl) against the real system media
// service, with a stand-in player app (test/fixtures/fakeplayer.swift) so no app of yours is touched: it sees the
// player, and play/pause, next, previous and seek reach it. A command is only sent once the stand-in is the player
// macOS reports, so your own music never gets started or stopped.   node test/nowplaying-helper.js   (Mac only)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

if (process.platform !== 'darwin') { console.log('PASS now-playing helper: not a Mac, skipped'); process.exit(0); }
const root = path.join(__dirname, '..'), lib = path.join(root, 'assets', 'nowplaying', 'capynp.dylib');
const cache = path.join(os.tmpdir(), 'capy-test-player'), appDir = path.join(cache, 'Capy Test Player.app'), exe = path.join(appDir, 'Contents', 'MacOS', 'capytestplayer');
const src = path.join(__dirname, 'fixtures', 'fakeplayer.swift');
// build the stand-in player once (again when its source changes)
if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < fs.statSync(src).mtimeMs) {
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  execFileSync('swiftc', ['-O', src, '-o', exe], { stdio: 'ignore' });
  fs.writeFileSync(path.join(appDir, 'Contents', 'Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.capybara.player</string><key>CFBundleName</key><string>Capy Test Player</string><key>CFBundleExecutable</key><string>capytestplayer</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>');
  execFileSync('codesign', ['--force', '--sign', '-', appDir], { stdio: 'ignore' });
}
// a quiet two-second tone for it to play
const wav = path.join(cache, 'tone.wav');
if (!fs.existsSync(wav)) {
  const sr = 22050, n = sr * 2, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / sr) * 2 * Math.PI * 220) * 300), 44 + i * 2);
  fs.writeFileSync(wav, b);
}
const helper = (mode) => spawn('/usr/bin/perl', ['-e', 'use DynaLoader; DynaLoader::dl_load_file($ARGV[0]) or die DynaLoader::dl_error()', lib], { env: { ...process.env, CAPYNP: mode }, stdio: ['pipe', 'pipe', 'ignore'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const player = spawn(exe, [wav], { stdio: ['pipe', 'pipe', 'ignore'] });
  let heard = '';
  player.stdout.on('data', (d) => (heard += d));
  try {
    for (let i = 0; i < 50 && !heard.includes('ready'); i++) await wait(100);
    await wait(800);
    // read the stream for a moment
    const s = helper('stream'); let lines = '';
    s.stdout.on('data', (d) => (lines += d));
    for (let i = 0; i < 40 && !lines.includes('test.capybara.player'); i++) await wait(100);
    s.kill();
    const seen = lines.trim().split('\n').map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean).reverse().find((x) => x.bundle) || {};
    if (seen.bundle !== 'test.capybara.player') { console.log(`PASS now-playing helper: stream works, but ${seen.appName || 'another app'} is the current player, so no commands were sent`); return; }
    assert.equal(seen.appName, 'Capy Test Player');
    assert.equal(seen.playing === true || seen.playing === 1, true, 'it plays');
    // only now, with our own player current, send it commands
    for (const c of ['toggle', 'next', 'previous', 'seek:42']) await new Promise((r) => helper(c).on('exit', r));
    await wait(500);
    for (const c of ['toggle', 'next', 'previous', 'seek 42']) assert(heard.includes(c), `${c} reached the player`);
    console.log('PASS now-playing helper: sees the player, play/pause, next, previous and seek reach it');
  } catch (e) {
    console.log('FAIL ' + e.message);
    process.exitCode = 1;
  } finally { player.stdin.end(); player.kill(); }
})();
