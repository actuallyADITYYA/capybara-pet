/* Is anything playing sound right now? (music, YouTube, Reels, TikTok, calls…)
   macOS: `pmset -g assertions`: a native player holds a coreaudiod assertion with an "audio-out" resource; a Chromium
          browser holds a "Playing audio" assertion exactly while a tab is audible (see parsePmset).
   Windows: Core Audio session list of the default output device: a session that is Active and actually
            peaking above silence (so a paused tab doesn't count). Read by one long-running hidden PowerShell.
   No permissions needed on either, and nothing is recorded: only "is there sound, and from which process". */
const { execFile, spawn } = require('child_process');

// pmset output → pids currently producing audio. Two signals, because neither alone is right:
//  - a coreaudiod "audio-out" assertion: native players (Music, Spotify, VLC, QuickTime)
//  - a "Playing audio" assertion held by a Chromium browser/app (Chrome, Brave, Edge, Arc…) only while a tab is
//    audible and released ~5 s after you pause. Browsers' coreaudiod entries are useless: they have no "audio-out"
//    and linger long after the sound stopped.
function parsePmset(out) {
  const audioOut = out.split(/\n(?=\s+pid \d+\()/)
    .filter((b) => /\(coreaudiod\)/.test(b) && /Resources:.*\baudio-out\b/.test(b))
    .map((b) => +((b.match(/Created for PID: (\d+)/) || [])[1] || 0))
    .filter(Boolean);
  const audible = [...out.matchAll(/^\s*pid (\d+)\([^)]*\):.*"Playing audio"/gm)].map((m) => +m[1]);
  return [...new Set([...audioOut, ...audible])];
}

// "pid command" lines from `ps` → pids that are NOT Chromium child processes. An audio-out assertion created by a
// browser's/Electron app's helper (--type=utility audio service…) is held open after the sound stops, so it can't
// be trusted; the app's own "Playing audio" assertion (main process) covers the real case.
function dropHelpers(pids, psOut) {
  const helpers = new Set(psOut.split(/\r?\n/).filter((l) => /\s--type=/.test(l)).map((l) => +l.trim().split(/\s+/)[0]));
  return pids.filter((p) => !helpers.has(p));
}

// PowerShell probe lines "P <pid> <peak>" → pids that are audibly playing
function parseWin(block) {
  return block.split(/\r?\n/).map((l) => l.trim().split(/\s+/))
    .filter((p) => p[0] === 'P' && +p[2] > 0.001).map((p) => +p[1]);
}

// on after `on` positive polls in a row, off after `off` negative ones (rides out gaps between songs)
function debouncer(on = 2, off = 3) {
  let state = false, hits = 0, misses = 0;
  return (playing) => {
    if (playing) { hits++; misses = 0; } else { misses++; hits = 0; }
    if (!state && hits >= on) state = true;
    if (state && misses >= off) state = false;
    return state;
  };
}

const WIN_PROBE = String.raw`
$code = @'
using System; using System.Diagnostics; using System.Threading; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int _EnumAudioEndpoints(); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 { int _GetAudioSessionControl(); int _GetSimpleAudioVolume(); [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e); }
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s); }
[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
  [PreserveSig] int GetState(out int state);
  int _a(); int _b(); int _c(); int _d(); int _e(); int _f(); int _g(); int _h();
  int _GetSessionIdentifier(); int _GetSessionInstanceIdentifier();
  [PreserveSig] int GetProcessId(out uint pid);
}
[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float peak); }
public static class CapyProbe {
  public static void Run(int parent) {
    Guid iid = typeof(IAudioSessionManager2).GUID;
    while (true) {
      try { Process.GetProcessById(parent); } catch { return; }          // the pet quit → so do we
      try {
        IMMDevice dev; int hr = ((IMMDeviceEnumerator)new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out dev);
        if (hr != 0 || dev == null) { Console.WriteLine("X nodevice " + hr.ToString("x")); }      // no speakers/headphones
        else {
        object o; hr = dev.Activate(ref iid, 23, IntPtr.Zero, out o);
        if (hr != 0) throw new Exception("activate " + hr.ToString("x"));
        IAudioSessionEnumerator en; ((IAudioSessionManager2)o).GetSessionEnumerator(out en);
        int n; en.GetCount(out n);
        for (int i = 0; i < n; i++) {
          IAudioSessionControl2 s; en.GetSession(i, out s);
          int st; s.GetState(out st); if (st != 1) continue;                 // 1 = active
          uint pid; s.GetProcessId(out pid); float pk; ((IAudioMeterInformation)s).GetPeakValue(out pk);
          Console.WriteLine("P " + pid + " " + pk.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }
        Console.WriteLine("S " + n);                                       // sessions seen on the output device
        }
      } catch (Exception ex) { Console.WriteLine("X " + ex.GetType().Name + " " + ex.Message); }   // e.g. no output device
      Console.WriteLine("E"); Console.Out.Flush();
      Thread.Sleep(1500);
    }
  }
}
'@
Add-Type -TypeDefinition $code -Language CSharp
[CapyProbe]::Run(PARENT_PID)
`;

// powershell arguments: the script goes in as -EncodedCommand (stdin input is read line by line, which breaks
// multi-line blocks like the C# here-string)
function probeArgs(parentPid) {
  const script = WIN_PROBE.replace('PARENT_PID', String(parentPid));
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
}

// calls onChange(true/false) when sound starts/stops; ourPids() = our own processes (the pet's squeaks don't count)
function watch(onChange, ourPids) {
  const step = debouncer();
  let last = false;
  const report = (pids) => {
    const ours = new Set(ourPids());
    const now = step(pids.some((p) => !ours.has(p)));
    if (now !== last) { last = now; onChange(now); }
  };
  if (process.platform === 'darwin') {
    const t = setInterval(() => execFile('/usr/bin/pmset', ['-g', 'assertions'], { timeout: 1500 }, (err, out) => {
      if (err) return;
      const pids = parsePmset(out);
      if (!pids.length) return report(pids);
      execFile('/bin/ps', ['-o', 'pid=,command=', '-p', pids.join(',')], { timeout: 1500 }, (e2, ps) => report(e2 ? pids : dropHelpers(pids, ps)));
    }), 2000);
    return () => clearInterval(t);
  }
  if (process.platform === 'win32') {
    let child = null, stopped = false, buf = '', lines = [], fails = 0;
    const start = () => {
      child = spawn('powershell.exe', probeArgs(process.pid), { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => {                  // one report per "E" line
        const parts = (buf + d).split(/\r?\n/);
        buf = parts.pop();
        for (const l of parts) {
          if (l.trim() === 'E') { report(parseWin(lines.join('\n'))); lines = []; } else lines.push(l);
        }
      });
      const gone = () => { if (!stopped && ++fails < 5) setTimeout(start, 10000); };   // retry a few times, then give up quietly
      child.on('exit', gone); child.on('error', gone);   // (error: PowerShell can't start here)
    };
    start();
    return () => { stopped = true; if (child) child.kill(); };
  }
  return () => {};
}

module.exports = { parsePmset, dropHelpers, parseWin, debouncer, watch, WIN_PROBE, probeArgs };
