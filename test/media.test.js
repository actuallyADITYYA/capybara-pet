// Sound detection (headphones).  node test/media.test.js          → parsers + timing
//                                node test/media.test.js --live   → also runs the real detector on this OS
const assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const M = require('../media');

/* macOS: pmset -g assertions */
const PMSET = `Listed by owning process:
   pid 389(coreaudiod): [0x0003853a00018a51] 00:00:06 PreventUserIdleSystemSleep named: "com.apple.audio.F5:output.context.preventuseridlesleep"
	Created for PID: 1001.
	Resources: F5-F9-87-2E-02-E6:output
   pid 389(coreaudiod): [0x0003853300018a49] 00:00:13 PreventUserIdleSystemSleep named: "com.apple.audio.F5:output.context.preventuseridlesleep"
	Created for PID: 34809.
	Resources: audio-out F5-F9-87-2E-02-E6:output
   pid 389(coreaudiod): [0x0002f39f00018f74] 10:21:21 PreventUserIdleSystemSleep named: "com.apple.audio.AudioTap.context.preventuseridlesleep"
	Created for PID: 25503.
	Resources: audio-in CAD2FD80-5E3F-4747-95F3-9BDF06CCF0D1
   pid 318(powerd): [0x00035e61000195df] 02:45:51 PreventUserIdleSystemSleep named: "Powerd - Prevent sleep while display is on"
   pid 77(Music): [0x1] 00:00:01 NoIdleSleepAssertion named: "audio-out but not coreaudiod"
	Created for PID: 4242.
	Resources: audio-out`;
assert.deepStrictEqual(M.parsePmset(PMSET), [34809], 'only coreaudiod output that is actually playing');
assert.deepStrictEqual(M.parsePmset('Listed by owning process:\n   pid 318(powerd): x\n'), [], 'nothing playing');

/* real captures from macOS 15 (Chrome/Brave playing, Claude's audio helper lingering) */
const PMSET_BROWSER = `Listed by owning process:
   pid 16074(Google Chrome): [0x00051dc30001a1bf] 00:00:04 NoIdleSleepAssertion named: "Playing audio"
   pid 48391(Claude): [0x00051c810001a178] 00:00:19 NoIdleSleepAssertion named: "Electron"
   pid 389(coreaudiod): [0x00051dc30001a115] 00:00:04 PreventUserIdleSystemSleep named: "com.apple.audio.F5:output.context.preventuseridlesleep"
	Created for PID: 16153.
	Resources: F5-F9-87-2E-02-E6:output
   pid 389(coreaudiod): [0x00051c800001a121] 00:00:20 PreventUserIdleSystemSleep named: "com.apple.audio.F5:output.context.preventuseridlesleep"
	Created for PID: 48783.
	Resources: audio-out F5-F9-87-2E-02-E6:output`;
assert.deepStrictEqual(M.parsePmset(PMSET_BROWSER).sort(), [16074, 48783], 'a browser is caught by its "Playing audio" assertion; its helper entry is not trusted');
const PS = '16074 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n48783 /Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper --type=utility --utility-sub-type=audio.mojom.AudioService\n';
assert.deepStrictEqual(M.dropHelpers([16074, 48783], PS), [16074], 'audio helper processes are ignored, the app itself stays');
assert.deepStrictEqual(M.dropHelpers([4242], '4242 /Applications/Spotify.app/Contents/MacOS/Spotify\n'), [4242], 'a native player stays');
assert.deepStrictEqual(M.parsePmset(PMSET_BROWSER.replace(/^.*Playing audio.*\n/m, '')).filter((p) => p !== 48783), [], 'paused browser (assertion released) is silent');

/* Windows: probe lines */
assert.deepStrictEqual(M.parseWin('P 4100 0.31\r\nP 5200 0\r\nP 6300 0.0004\r\nX COMException'), [4100], 'silent / near-silent sessions ignored');
assert.deepStrictEqual(M.parseWin(''), []);

/* timing: on after 2 polls of sound, off after 3 of silence, gaps survive */
const d = M.debouncer();
assert.deepStrictEqual([1, 1, 0, 1, 0, 0, 0].map((x) => d(!!x)), [false, true, true, true, true, true, false]);
const d2 = M.debouncer();
assert.deepStrictEqual([1, 0, 1, 0].map((x) => d2(!!x)), [false, false, false, false], 'a single blip (notification) never triggers');

/* the probe script stays a single valid PowerShell here-string with the parent pid placeholder */
assert(M.WIN_PROBE.includes("@'") && M.WIN_PROBE.includes("'@") && M.WIN_PROBE.includes('PARENT_PID'));
const enc = M.probeArgs(1234).pop();
assert(Buffer.from(enc, 'base64').toString('utf16le').includes('[CapyProbe]::Run(1234)'), 'encoded command round-trips');
assert(enc.length < 30000, 'fits the Windows command-line limit');

console.log('media tests OK');

if (process.argv.includes('--live')) {
  if (process.platform === 'darwin') {
    const pids = M.parsePmset(execFileSync('/usr/bin/pmset', ['-g', 'assertions'], { encoding: 'utf8' }));
    console.log('live macOS: pmset parsed, pids playing now:', pids);
  } else if (process.platform === 'win32') {
    // run the real Core Audio probe for a few seconds: it must compile and report at least twice
    const ps = spawn('powershell.exe', M.probeArgs(process.pid), { windowsHide: true });
    let out = '', err = '';
    ps.stdout.on('data', (x) => { out += x; });
    ps.stderr.on('data', (x) => { err += x; });
    setTimeout(() => {
      ps.kill();
      const reports = (out.match(/^E\r?$/gm) || []).length;
      console.log('live Windows probe output:\n' + out.trim().split(/\r?\n/).slice(0, 8).join('\n'));
      if (err.trim()) console.log('stderr:', err.trim().slice(0, 500));
      assert(reports >= 2, 'probe compiled and reported (got ' + reports + ')');
      console.log('live Windows probe OK, playing pids:', M.parseWin(out));
      if (process.env.EXPECT_SOUND) assert(M.parseWin(out).length > 0, 'a sound is playing but the probe did not see it');
      process.exit(0);
    }, 20000);
  }
}
