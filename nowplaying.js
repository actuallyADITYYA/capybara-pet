// Now playing: what's playing on this Mac (Spotify, YouTube in a browser, Music, any player) and its controls, for the
// island's Now tab and its live activity. Three sources, combined:
//   1. the system's media service, through a small helper Apple's own perl loads (assets/nowplaying, see
//      tools/nowplaying/capynp.m): which app is playing, whether it plays, the track when the system shares it, and
//      play/pause/next/previous/seek for any player
//   2. Spotify's own scripting: the track, its artwork and position, shuffle, repeat and volume
//   3. the browser's tabs (titles and addresses): which YouTube video it is, and its thumbnail. YouTube doesn't give
//      the system a Next or Previous for its videos, so for those the app loads YouTube's own "up next" video (or the
//      one before) in that same tab
// macOS asks once before the app may read Spotify or a browser ("Capybara Pet wants to control ..."), and only when that
// app is the one playing. Mac only.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const BROWSERS = {   // Chromium-style scripting (tabs have URL and title)
  'com.google.Chrome': 'Chrome', 'com.brave.Browser': 'Brave', 'com.microsoft.edgemac': 'Edge', 'company.thebrowser.Browser': 'Arc',
  'com.vivaldi.Vivaldi': 'Vivaldi', 'com.operasoftware.Opera': 'Opera', 'com.google.Chrome.canary': 'Chrome Canary', 'com.google.chrome.for.testing': 'Chrome',
};
const SAFARI = { 'com.apple.Safari': 'Safari', 'com.apple.SafariTechnologyPreview': 'Safari' };
const SPOTIFY = 'com.spotify.client';
const ytId = (url) => { const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(url || ''); return m ? m[1] : null; };

// Windows: the system's media controls (the panel by the volume keys), read through PowerShell's WinRT bridge, so
// nothing is installed. `stream` prints a JSON line when something changes (and every few seconds); any other mode
// is one command (toggle, play, pause, next, previous, seek:<seconds>) and exits.
const WIN_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$mode = $env:CAPYNP
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' } | Select-Object -First 1
function Wait-Op($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); [void]$task.Wait(5000); $task.Result }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$M = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$mgr = Wait-Op ($M::RequestAsync()) $M
if ($mode -ne 'stream') {
  $s = $mgr.GetCurrentSession(); if (-not $s) { exit 1 }
  $op = $null
  if ($mode -eq 'toggle') { $op = $s.TryTogglePlayPauseAsync() } elseif ($mode -eq 'play') { $op = $s.TryPlayAsync() } elseif ($mode -eq 'pause') { $op = $s.TryPauseAsync() }
  elseif ($mode -eq 'next') { $op = $s.TrySkipNextAsync() } elseif ($mode -eq 'previous') { $op = $s.TrySkipPreviousAsync() }
  elseif ($mode -like 'seek:*') { $op = $s.TryChangePlaybackPositionAsync([long]([double]$mode.Substring(5) * 10000000)) }
  if ($op) { $null = Wait-Op $op ([bool]) }
  exit 0
}
$last = ''; $lastArt = ''; $beat = 0
while ($true) {
  if ($env:CAPY_PPID -and -not (Get-Process -Id ([int]$env:CAPY_PPID) -ErrorAction SilentlyContinue)) { exit 0 }
  try {
    $s = $mgr.GetCurrentSession()
    if ($s) {
      $p = Wait-Op ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $info = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties()
      $o = [ordered]@{ aumid = "$($s.SourceAppUserModelId)"; title = "$($p.Title)"; artist = "$($p.Artist)"; album = "$($p.AlbumTitle)"; playing = ("$($info.PlaybackStatus)" -eq 'Playing'); duration = $tl.EndTime.TotalSeconds; elapsed = $tl.Position.TotalSeconds; updated = $tl.LastUpdatedTime.ToUnixTimeMilliseconds() }
      $key = "$($o.aumid)|$($o.title)|$($o.artist)"
      if ($key -ne $lastArt) {
        $lastArt = $key; $o.art = ''
        if ($p.Thumbnail) { try { $st = Wait-Op ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType]); $n = [uint32]$st.Size; $dr = New-Object Windows.Storage.Streams.DataReader($st.GetInputStreamAt(0)); $null = Wait-Op ($dr.LoadAsync($n)) ([uint32]); $b = New-Object byte[] $n; $dr.ReadBytes($b); $o.art = 'data:' + $st.ContentType + ';base64,' + [Convert]::ToBase64String($b) } catch { } }
      }
    } else { $o = [ordered]@{ none = $true } }
    $line = $o | ConvertTo-Json -Compress
    $cmp = "$($o.aumid)|$($o.title)|$($o.artist)|$($o.playing)|$([math]::Round([double]$o.duration))|$($o.updated)"
    if ($cmp -ne $last -or $o.Contains('art') -or (++$beat % 5) -eq 0) { [Console]::Out.WriteLine($line); [Console]::Out.Flush(); $last = $cmp }
  } catch { }
  Start-Sleep -Milliseconds 1000
}`;
const WIN_ENCODED = Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64');
// Windows apps by their app id, as the Mac ids the rest of this file knows (so Spotify, browsers... read the same)
const WIN_APPS = [[/spotify/i, 'com.spotify.client', 'Spotify'], [/msedge|microsoftedge/i, 'com.microsoft.edgemac', 'Microsoft Edge'], [/brave/i, 'com.brave.Browser', 'Brave Browser'],
  [/chrome/i, 'com.google.Chrome', 'Google Chrome'], [/vivaldi/i, 'com.vivaldi.Vivaldi', 'Vivaldi'], [/opera/i, 'com.operasoftware.Opera', 'Opera'], [/firefox/i, 'org.mozilla.firefox', 'Firefox'],
  [/zunemusic|mediaplayer/i, 'win.mediaplayer', 'Media Player']];
function fromWindows(o) {   // a Windows reading, as a Mac one
  if (o.none) return { bundle: '', appName: '', title: '', playing: false };
  const id = String(o.aumid || ''), hit = WIN_APPS.find(([re]) => re.test(id));
  const name = hit ? hit[2] : id.replace(/!.*$/, '').replace(/\.exe$/i, '').split(/[\\/._]/).filter(Boolean).pop() || 'An app';
  const at = Number(o.updated) > 0 ? Number(o.updated) : Date.now();
  const m = { bundle: hit ? hit[1] : 'win:' + id, appName: name, title: o.title || '', artist: o.artist || '', album: o.album || '', duration: Number(o.duration) || 0, elapsed: Number(o.elapsed) || 0, at, playing: !!o.playing, rate: o.playing ? 1 : 0 };
  if (o.art !== undefined) m.art = o.art;
  return m;
}

function create({ appRoot, send, test = {} }) {
  const lib = test.lib || path.join(appRoot.replace('app.asar', 'app.asar.unpacked'), 'assets', 'nowplaying', 'capynp.dylib');
  const osa = (script, args = []) => new Promise((res) => execFile(test.osascript || '/usr/bin/osascript', ['-e', script, ...args], { timeout: 4000 }, (err, out) => res(err ? null : String(out).trim())));
  const WIN = process.platform === 'win32';
  const helper = (mode) => (WIN
    ? spawn(test.powershell || 'powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', WIN_ENCODED], { env: { ...process.env, CAPYNP: mode, CAPY_PPID: String(process.pid) }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    : spawn('/usr/bin/perl', ['-e', 'use DynaLoader; DynaLoader::dl_load_file($ARGV[0]) or die DynaLoader::dl_error()', lib], { env: { ...process.env, CAPYNP: mode }, stdio: ['pipe', 'pipe', 'ignore'] }));

  let child = null, sys = null, extra = null, state = null, sent = '', stopped = true, restarts = 0, enrichTimer = null, freshTimer = null, again = null;
  // which browsers are making sound: Chromium holds a "Playing audio" power assertion exactly while a tab is audible
  // (gone a few seconds after a pause). It decides for a browser the system gives no track details for (it happens:
  // YouTube in Chrome, the details never come), which otherwise looked stopped and so never showed
  let audible = new Set();
  const readAudible = () => process.platform === 'darwin' && execFile(test.pmset || '/usr/bin/pmset', ['-g', 'assertions'], { timeout: 3000 }, (err, out) => {
    if (err) return;
    const now = new Set();
    for (const x of String(out).matchAll(/pid \d+\(([^)]+)\):.*named: "Playing audio"/g)) now.add(x[1]);
    audible = now;
    // a browser shown without details: it started or stopped making sound since its last reading
    if (sys && BROWSERS[sys.bundle] && (sys.late || []).includes('info') && audible.has(sys.appName) !== !!sys.playing) { sys = { ...sys, playing: audible.has(sys.appName) }; compose(); }
  });
  const arts = new Map();   // url -> data URL (Spotify covers, YouTube thumbnails), a few kept
  async function fetchArt(url) {
    if (!url) return '';
    if (arts.has(url)) return arts.get(url);
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(String(r.status));
      const type = r.headers.get('content-type') || 'image/jpeg';
      const data = `data:${type};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
      if (arts.size > 20) arts.delete(arts.keys().next().value);
      arts.set(url, data);
      return data;
    } catch (e) { return ''; }
  }

  // Spotify, from its own scripting: one line, fields split by a character no title has
  const SP = '␞';
  async function spotify() {
    const out = await osa(`if application id "${SPOTIFY}" is running then
  tell application id "${SPOTIFY}"
    set t to current track
    return (name of t) & "${SP}" & (artist of t) & "${SP}" & (album of t) & "${SP}" & (duration of t) & "${SP}" & (player position) & "${SP}" & (player state as text) & "${SP}" & (artwork url of t) & "${SP}" & (shuffling as text) & "${SP}" & (repeating as text) & "${SP}" & (sound volume)
  end tell
end if`);
    if (!out) return null;
    const [title, artist, album, ms, pos, st, art, shuffle, repeat, volume] = out.split(SP);
    return { title, artist, album, duration: Number(ms) / 1000 || 0, elapsed: Number(pos) || 0, at: Date.now(), playing: st === 'playing', artUrl: art, extras: { shuffle: shuffle === 'true', repeat: repeat === 'true', volume: Number(volume) || 0 } };
  }
  // a browser's YouTube tab: the active tab of the front window if it's a video, else the first video tab
  async function browserVideo(bundle) {
    const safari = !!SAFARI[bundle];
    // one line per tab: front-window-and-active, window number, tab number, address, title (split by a tab character)
    const out = await osa(`set sep to (ASCII character 9)
tell application id "${bundle}"
  set out to ""
  set wi to 0
  repeat with w in windows
    set wi to wi + 1
    ${safari ? 'set cur to current tab of w' : 'set a to active tab index of w'}
    set i to 0
    repeat with t in tabs of w
      set i to i + 1
      set isCur to ${safari ? '(t is cur)' : '(i = a)'}
      set out to out & (((wi = 1) and isCur) as text) & sep & wi & sep & i & sep & (URL of t) & sep & (${safari ? 'name' : 'title'} of t) & linefeed
    end repeat
  end repeat
  return out
end tell`);
    if (!out) return null;
    const tabs = out.split('\n').map((l) => l.split('\t')).filter((x) => x.length >= 5 && ytId(x[3]));
    const tab = tabs.find((x) => x[0] === 'true') || tabs[0];
    if (!tab) return null;
    const id = ytId(tab[3]);
    return { title: tab.slice(4).join('\t').replace(/^\(\d+\)\s+/, '').replace(/\s+-\s+YouTube( Music)?$/, ''), url: tab[3], tab: { w: Number(tab[1]), i: Number(tab[2]) },
      artUrl: `${test.thumbs || 'https://i.ytimg.com/vi'}/${id}/hqdefault.jpg`, music: /music\.youtube\.com/.test(tab[3]) };
  }

  // the three sources, merged into what the island shows. Lookups can be slow (a browser's tabs), so only the newest
  // one may publish: an older lookup finishing late never puts back a player that's gone
  let turn = 0;
  const looked = {};   // bundle -> its last lookup (Spotify's track, a browser's video): used at once while a new one runs
  async function compose() {
    const mine = ++turn, publish = (s) => { if (mine === turn) show(s); };
    if (!sys || !sys.bundle || (!sys.playing && !sys.title && !state)) return publish(null);
    const b = sys.bundle;
    let s = {
      bundle: b, app: sys.appName || '', source: b === SPOTIFY ? 'spotify' : b === 'com.apple.Music' ? 'music' : BROWSERS[b] || SAFARI[b] ? 'browser' : 'app',
      title: sys.title, artist: sys.artist, album: sys.album, duration: sys.duration, elapsed: sys.elapsed, at: sys.at, playing: !!sys.playing, art: sys.art || '', canSeek: sys.duration > 0,
    };
    const browser = BROWSERS[b] || SAFARI[b];
    if (browser) s.browser = browser;
    const withVideo = (x, v) => { if (!v) return x; const y = { ...x, source: 'youtube', ytMusic: v.music, url: v.url }; if (!y.title) y.title = v.title; if (!y.art) y.art = v.art || ''; return y; };
    const withTrack = (x, sp) => (sp ? { ...x, ...sp, art: sp.art || x.art, canSeek: sp.duration > 0 } : x);
    // what the system says shows straight away: a lookup can take seconds (a busy browser, a permission prompt nobody
    // answered), and while each new reading waited for its own, nothing was ever shown
    const same = looked[b] && (!s.title || looked[b].title === s.title);   // (not the last track's, after a change)
    const early = !same ? s : b === SPOTIFY ? withTrack(s, looked[b]) : browser ? withVideo(s, looked[b]) : s;
    if (early.title || early.playing) publish(early);
    if (b === SPOTIFY) {
      const sp = await spotify();
      if (sp) { const art = (await fetchArt(sp.artUrl)) || ''; const t = { ...sp, art }; delete t.artUrl; looked[b] = t; s = withTrack(s, t); extra = sp.extras; }
    } else if (browser) {
      const v = await browserVideo(b);
      if (v) v.art = s.art || (await fetchArt(v.artUrl));
      looked[b] = v;
      s = withVideo(s, v);
    }
    if (!s.title && !s.playing) return publish(null);   // a player that's stopped and says nothing: nothing to show
    publish(s);
  }
  function show(s) {
    state = s;
    const key = JSON.stringify(s && { ...s, elapsed: Math.round(s.elapsed || 0), at: 0 });
    if (key === sent) return;
    sent = key;
    send(s);
  }

  function onLine(line) {
    let m; try { m = JSON.parse(line); } catch (e) { return; }
    if (m.error) return;
    if (m.aumid !== undefined || m.none) m = fromWindows(m);
    // a reading without the track details (the system didn't answer that part in time): keep what we knew
    const late = (m.late || []).includes('info');
    if (late && sys && sys.bundle === m.bundle) m = { ...sys, ...m, title: sys.title, artist: sys.artist, album: sys.album, duration: sys.duration, elapsed: sys.elapsed, at: sys.at, rate: sys.rate };
    // browsers keep telling the system they're "playing" after a video is paused; the playback speed they report is
    // right (0 when paused), so for them that decides. Without the details there's no speed: whether it makes sound does
    if (BROWSERS[m.bundle]) { m.playing = late ? audible.has(m.appName) : m.rate > 0; if (late) readAudible(); }
    else if (SAFARI[m.bundle] && !late) m.playing = m.rate > 0;
    if (!m.title && sys && sys.bundle === m.bundle && sys.title && (BROWSERS[m.bundle] || SAFARI[m.bundle])) m = { ...m, title: sys.title };   // a blank moment between readings
    const art = m.art !== undefined ? m.art : sys && sys.bundle === m.bundle ? sys.art : '';
    sys = { ...m, art };
    compose();
  }
  function start() {
    if (!['darwin', 'win32'].includes(process.platform) || child) return;
    stopped = false;
    clearTimeout(again); clearInterval(enrichTimer); clearInterval(freshTimer);   // (a restart: one of each)
    if (test.stream) { child = test.stream(onLine); return; }   // tests: lines from a stand-in (child.kill stops it)
    if (process.platform === 'darwin' && !fs.existsSync(lib)) return;
    const c = child = helper('stream');
    let buf = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { if (child !== c) return; restarts = 0; buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    // it can stop (a reading it couldn't handle, the system's media service restarting): started again, always, a little later each time
    const gone = () => { if (child !== c) return; child = null; if (!stopped) again = setTimeout(start, Math.min(30000, 1000 * 2 ** Math.min(restarts++, 5))); };
    c.on('exit', gone); c.on('error', gone);   // (error: it couldn't start at all, e.g. PowerShell blocked)
    // Spotify and browsers don't always tell the system when the track or the tab changes: look again while playing
    enrichTimer = setInterval(() => { if (sys && sys.playing && (sys.bundle === SPOTIFY || BROWSERS[sys.bundle] || SAFARI[sys.bundle])) compose(); }, 4000);
    // the long-running reader is told nothing new when a browser pauses or plays (its readings go stale), while a fresh
    // reader always sees it right: while a browser is the player, take a fresh reading every 2 s
    // and while nothing is playing, a fresh look every 5 s: music started later always shows up, without a restart
    let idle = 0;
    if (process.platform !== 'darwin') return;   // (Windows' reader looks every second by itself)
    readAudible();
    freshTimer = setInterval(() => { if (sys && (BROWSERS[sys.bundle] || SAFARI[sys.bundle])) { readAudible(); freshRead(); } else if ((!sys || !sys.playing) && ++idle % 3 === 0) { readAudible(); freshRead(); } }, 2000);
  }
  let reading = false;
  function freshRead() {
    if (reading || test.stream) return;   // (tests feed their own lines)
    reading = true;
    const r = helper('stream'); let b = '';
    r.stdout.setEncoding('utf8');
    const done = () => { reading = false; try { r.kill(); } catch (e) { /* gone */ } };
    r.stdout.on('data', (d) => { b += d; const i = b.indexOf('\n'); if (i >= 0) { done(); onLine(b.slice(0, i)); } });
    r.on('exit', () => { reading = false; }); r.on('error', () => { reading = false; });
    setTimeout(done, 3000);
  }
  function stop() {
    stopped = true; clearTimeout(again); clearInterval(enrichTimer); clearInterval(freshTimer);
    if (child) { try { child.kill(); } catch (e) { /* gone */ } child = null; }
    sys = null; turn++; show(null);
  }

  /* ---------- YouTube's Next and Previous: the page doesn't offer them to the system, so we change the video in its tab ---------- */
  const YT = test.youtube || 'https://www.youtube.com';
  const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
  const skipped = [];   // videos we went Next from, newest last, for Previous
  // the video YouTube itself would play next (its autoplay pick, or the next one in the playlist)
  async function upNext(url) {
    const u = new URL(url), q = new URLSearchParams({ v: ytId(url) });
    for (const k of ['list', 'index']) if (u.searchParams.get(k)) q.set(k, u.searchParams.get(k));
    try {
      const r = await fetch(`${YT}/watch?${q}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(6000) });
      const html = await r.text(), at = html.indexOf('"autoplayVideo":');
      const m = at >= 0 && /"url":"(\/watch\?v=[\w-]{11}[^"]*)"/.exec(html.slice(at, at + 4000));
      if (!m) return null;
      const next = new URL('https://www.youtube.com' + m[1].replace(/\\u0026/g, '&')), to = new URL('https://www.youtube.com/watch');
      to.searchParams.set('v', next.searchParams.get('v'));
      for (const k of ['list', 'index']) if (next.searchParams.get(k)) to.searchParams.set(k, next.searchParams.get(k));
      return ytId(to.href) ? to.href : null;
    } catch (e) { return null; }
  }
  const inTab = (bundle, what, tab, extra = []) => osa(`on run argv
  tell application id "${bundle}"
    ${what}
  end tell
end run`, [String(tab.w), String(tab.i), ...extra]);
  const TAB = 'tab (item 2 of argv as integer) of window (item 1 of argv as integer)';
  async function ytSkip(cmd) {
    const b = state.bundle, v = await browserVideo(b);   // where the tab is now
    if (!v || !v.tab) return false;
    if (cmd === 'next') {
      const next = await upNext(v.url);
      if (!next) return false;
      skipped.push(v.url); if (skipped.length > 20) skipped.shift();
      return (await inTab(b, `set URL of ${TAB} to (item 3 of argv)`, v.tab, [next])) !== null;
    }
    // Previous: back to the start first, like any player; from the start, the video before
    if (elapsedNow() > 3) { run('seek:0'); return true; }
    const prev = skipped.pop();
    if (prev) return (await inTab(b, `set URL of ${TAB} to (item 3 of argv)`, v.tab, [prev])) !== null;
    return SAFARI[b] ? false : (await inTab(b, `go back ${TAB}`, v.tab)) !== null;
  }
  const elapsedNow = () => Math.max(0, (state.elapsed || 0) + (state.playing ? (Date.now() - (state.at || Date.now())) / 1000 : 0));
  const run = (mode) => { if (test.command) return test.command(mode); helper(mode).on('error', () => { /* can't run here */ }); };

  // controls: the system's for any player; Spotify's own for its extras; YouTube's skips done in its tab
  function command(cmd, arg) {
    if (!state) return false;
    if ((cmd === 'next' || cmd === 'previous') && state.source === 'youtube' && !state.ytMusic) {
      ytSkip(cmd).then(() => setTimeout(compose, 1200));
      return true;
    }
    let mode = { toggle: 'toggle', play: 'play', pause: 'pause', next: 'next', previous: 'previous' }[cmd];
    if (cmd === 'seek') {
      const now = Math.max(0, (state.elapsed || 0) + (state.playing ? (Date.now() - (state.at || Date.now())) / 1000 : 0));
      mode = 'seek:' + Math.max(0, Math.min(state.duration || 1e9, now + Number(arg || 0))).toFixed(1);
    }
    if (!mode) return false;
    run(mode);
    if (cmd === 'toggle' || cmd === 'play' || cmd === 'pause') {   // show it at once; the system confirms a moment later
      const playing = cmd === 'play' ? true : cmd === 'pause' ? false : !state.playing;
      const elapsed = (state.elapsed || 0) + (state.playing ? (Date.now() - state.at) / 1000 : 0);
      turn++; show({ ...state, playing, elapsed, at: Date.now() });
      // the last reading still says the opposite: going by it put the button back for a second or two
      if (sys) sys = { ...sys, playing, elapsed, at: Date.now(), rate: playing ? 1 : 0 };
    }
    setTimeout(() => { freshRead(); compose(); }, 600);
    return true;
  }
  async function spotifyExtra(what, value) {
    if (!state || state.bundle !== SPOTIFY) return null;
    const script = what === 'shuffle' ? 'set shuffling to not shuffling' : what === 'repeat' ? 'set repeating to not repeating'
      : what === 'volume' ? `set sound volume to ${Math.max(0, Math.min(100, Math.round(Number(value) || 0)))}` : null;
    if (!script) return null;
    await osa(`tell application id "${SPOTIFY}" to ${script}`);
    await compose();
    return extra;
  }
  // bring the playing app (or the video's tab) to the front
  function open(shell) {
    if (!state) return;
    execFile('/usr/bin/open', ['-b', state.bundle], () => {});
  }

  return { start, stop, command, spotifyExtra, open, state: () => state, extras: () => extra, ytId, upNext };
}

module.exports = { __winEncoded: WIN_ENCODED, create, ytId };
