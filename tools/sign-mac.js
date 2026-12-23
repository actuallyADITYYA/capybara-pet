// electron-builder afterSign hook: re-sign the macOS app with our permanent self-signed identity, so every
// release carries the SAME code identity. macOS ties the Accessibility permission (typing reactions) to that
// identity; electron-builder's ad-hoc signature changes with every build, so after each update the old grant
// silently stopped matching (the toggle still looked ON). tools/release.sh supplies the identity as MAC_SIGN_P12
// (base64) and MAC_SIGN_PASSWORD; without them (your own builds, CI) the ad-hoc signature is left alone.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const IDENTITY = 'Capybara Pet Code Signing';

exports.default = async function signMac(ctx) {
  if (ctx.electronPlatformName !== 'darwin' || !process.env.MAC_SIGN_P12) return;
  const app = path.join(ctx.appOutDir, ctx.packager.appInfo.productFilename + '.app');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-sign-'));
  const kc = path.join(dir, 'sign.keychain-db'), pw = crypto.randomBytes(16).toString('hex'), p12 = path.join(dir, 'id.p12');
  const sec = (...a) => execFileSync('security', a, { stdio: 'pipe' });
  // codesign only resolves the identity from a keychain on the search list: add ours, put the original list back after
  const list = () => execFileSync('security', ['list-keychains', '-d', 'user'], { encoding: 'utf8' }).split('\n').map((l) => l.trim().replace(/^"|"$/g, '')).filter(Boolean);
  const before = list();
  try {
    fs.writeFileSync(p12, Buffer.from(process.env.MAC_SIGN_P12, 'base64'), { mode: 0o600 });
    sec('create-keychain', '-p', pw, kc);
    sec('set-keychain-settings', '-lut', '3600', kc);
    sec('unlock-keychain', '-p', pw, kc);
    sec('import', p12, '-k', kc, '-P', process.env.MAC_SIGN_PASSWORD || '', '-T', '/usr/bin/codesign');
    sec('set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', pw, kc);
    sec('list-keychains', '-d', 'user', '-s', kc, ...before);
    execFileSync('codesign', ['--force', '--deep', '--sign', IDENTITY, '--keychain', kc, app], { stdio: 'inherit' });
    const r = spawnSync('codesign', ['-d', '-r-', app], { encoding: 'utf8' });
    const req = (r.stdout + r.stderr).match(/designated => (.*)/);
    if (!req || !/certificate leaf = H"[0-9a-f]{40}"/.test(req[1])) throw new Error('signed, but the designated requirement is not tied to our certificate: ' + (req && req[1]));
    console.log('  • signed with the permanent identity:', req[1]);
  } finally {
    try { sec('list-keychains', '-d', 'user', '-s', ...before); } catch (e) { /* keep going */ }
    try { sec('delete-keychain', kc); } catch (e) { /* already gone */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
