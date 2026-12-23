// Updates itself: looks for a newer version on the public releases page (only the version is read; nothing about you
// is sent), downloads the installer for this computer in the background, checks it against the release's SHA256SUMS,
// and installs it when asked, when the app quits, or when you've been away a while. Then the app opens again.
//   Windows: the installer runs silently over this copy (/S) and starts the app (--force-run).
//   Mac: the new app replaces this one in place (the app can't install a .dmg itself otherwise without Apple signing);
//        if this copy's folder can't be written, the downloaded .dmg is opened instead, to drag over.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const assetName = (platform, arch) => (platform === 'win32' ? 'CapybaraPet-win-x64.exe' : `CapybaraPet-mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`);

// replaces the Mac app once this one has quit: $1 pid to wait for, $2 the .dmg, $3 the installed .app; the old copy
// comes back if anything goes wrong. $4: what opens the app afterwards (tests use a stand-in)
const MAC_SCRIPT = `set -u
while kill -0 "$1" 2>/dev/null; do sleep 0.3; done
m=$(mktemp -d)
old="$3.old-$$"
if hdiutil attach -nobrowse -noautoopen -quiet -mountpoint "$m" "$2"; then
  src=$(ls -d "$m"/*.app | head -1)
  if [ -n "$src" ] && mv "$3" "$old" && ditto "$src" "$3"; then rm -rf "$old"; xattr -dr com.apple.quarantine "$3" 2>/dev/null
  else [ -d "$old" ] && { rm -rf "$3"; mv "$old" "$3"; }; fi
  hdiutil detach -quiet "$m" || hdiutil detach -force -quiet "$m"
fi
rm -f "$2"
\${4:-open} "$3"
`;

function create({ version, releases, dir, platform = process.platform, arch = process.arch, appBundle, download = true, fetchImpl = fetch, onState = () => {}, log = () => {} }) {   // download: false only says it's out
  let state = null;   // { version, phase: 'downloading' | 'ready' | 'failed', progress, file }
  let busy = false;
  const set = (s) => { state = s; onState(state); };

  async function check() {
    if (busy || (state && state.phase === 'ready' && fs.existsSync(state.file))) return state;
    busy = true;
    let part = null, out = null;
    try {
      const r = await fetchImpl(releases, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CapybaraPet' }, signal: AbortSignal.timeout(15000) });
      const rel = await r.json();
      const v = String(rel.tag_name || '').replace(/^v/, '');
      if (!/^\d+\.\d+\.\d+$/.test(v) || !newer(v, version)) { if (state) set(null); return null; }
      const want = assetName(platform, arch), asset = (rel.assets || []).find((a) => a.name === want), sums = (rel.assets || []).find((a) => a.name === 'SHA256SUMS.txt');
      if (!download) { set({ version: v, phase: 'available' }); return state; }
      if (!asset) { set({ version: v, phase: 'failed', why: 'no installer for this computer yet' }); return state; }
      let hash = null;
      if (sums) { const t = await (await fetchImpl(sums.browser_download_url, { signal: AbortSignal.timeout(15000) })).text(); const line = t.split('\n').find((l) => l.trim().endsWith(want)); hash = line && line.trim().split(/\s+/)[0]; }
      if (!/^[0-9a-f]{64}$/.test(hash || '')) { set({ version: v, phase: 'failed', why: 'no checksum to verify it with' }); return state; }
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, want); part = file + '.part';
      // already downloaded and good (an earlier launch): nothing to fetch
      if (fs.existsSync(file) && sha256(file) === hash) { set({ version: v, phase: 'ready', file }); return state; }
      set({ version: v, phase: 'downloading', progress: 0 });
      const res = await fetchImpl(asset.browser_download_url, { signal: AbortSignal.timeout(30 * 60000) });
      if (!res.ok || !res.body) throw new Error('download failed: ' + res.status);
      const total = Number(res.headers.get('content-length')) || asset.size || 0, h = crypto.createHash('sha256');
      out = fs.createWriteStream(part);
      const failed = new Promise((_r, j) => out.once('error', j)); failed.catch(() => {});   // a full disk: this download fails, not the app
      let got = 0, shown = 0;
      for await (const chunk of res.body) {
        h.update(chunk); got += chunk.length;
        if (!out.write(chunk)) await Promise.race([new Promise((r) => out.once('drain', r)), failed]);
        if (total && got / total - shown >= 0.05) { shown = got / total; set({ version: v, phase: 'downloading', progress: Math.round(shown * 100) }); }
      }
      await Promise.race([new Promise((r, j) => out.end((e) => (e ? j(e) : r()))), failed]);
      if (h.digest('hex') !== hash) { fs.rmSync(part, { force: true }); throw new Error("the download didn't match its checksum"); }
      fs.renameSync(part, file);
      for (const f of fs.readdirSync(dir)) if (f !== want) fs.rmSync(path.join(dir, f), { force: true, recursive: true });   // older downloads
      set({ version: v, phase: 'ready', file });
      return state;
    } catch (e) {
      log('update: ' + e.message);
      if (out) { out.destroy(); try { fs.rmSync(part, { force: true }); } catch (x) { /* next time */ } }   // half a download only takes up room
      if (state && state.phase === 'downloading') set({ ...state, phase: 'failed', why: e.message });
      return state;
    } finally { busy = false; }
  }

  // can this copy be replaced in place? (a Mac app in a folder we may write; Windows always: the installer does it)
  const canReplace = () => {
    if (platform === 'win32') return true;
    if (!appBundle || !appBundle.endsWith('.app')) return false;
    try { fs.accessSync(path.dirname(appBundle), fs.constants.W_OK); fs.accessSync(appBundle, fs.constants.W_OK); return true; } catch (e) { return false; }
  };

  // starts the install and says how: 'quit' (the caller quits now; with relaunch the new version opens by itself),
  // 'opened' (the installer was opened for you), or null (nothing ready). relaunch: false when you're quitting anyway
  function install({ pid = process.pid, relaunch = true, opener, openFile } = {}) {
    if (!state || state.phase !== 'ready' || !fs.existsSync(state.file)) return null;
    if (platform === 'win32') {
      spawn(state.file, ['/S', ...(relaunch ? ['--force-run'] : []), '--updated'], { detached: true, stdio: 'ignore' }).unref();
      return 'quit';
    }
    if (!canReplace()) { if (openFile) openFile(state.file); return 'opened'; }
    const script = path.join(dir, 'install.sh');
    fs.writeFileSync(script, MAC_SCRIPT, { mode: 0o700 });
    spawn('/bin/bash', [script, String(pid), state.file, appBundle, opener || (relaunch ? 'open' : 'true')], { detached: true, stdio: 'ignore' }).unref();
    return 'quit';
  }

  return { check, install, state: () => state, canReplace };
}
function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

module.exports = { create, newer, assetName };
