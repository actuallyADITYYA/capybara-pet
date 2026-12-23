// Claude Code usage for the island: plan limits (5-hour and weekly windows, from Anthropic's usage endpoint with the
// sign-in Claude Code already saved on this computer) and today's tokens and estimated cost (from Claude Code's own
// session logs in ~/.claude/projects). The sign-in token is read only when the user turns limits on, used for one
// request, and never leaves this process or gets written anywhere.
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFile } = require('child_process');

const HOME = process.env.CAPY_CLAUDE_HOME || path.join(os.homedir(), '.claude');
const usageUrl = () => process.env.CAPY_USAGE_URL || 'https://api.anthropic.com/api/oauth/usage';   // tests point it elsewhere
const DAY = 86400000;

// USD per million tokens (input, output, cache write 5 min, cache write 1 h, cache read). Same table ClaudeBar ships.
const PRICES = {
  'claude-fable-5-1': [10, 50, 12.5, 20, 0.25], 'claude-mythos-5-1': [10, 50, 12.5, 20, 0.25],
  'claude-fable-5': [10, 50, 12.5, 20, 1], 'claude-mythos-5': [10, 50, 12.5, 20, 1],
  'claude-opus-5-5': [4, 20, 5, 8, 0.2], 'claude-opus-5': [5, 25, 6.25, 10, 0.5],
  'claude-opus-4-8': [5, 25, 6.25, 10, 0.5], 'claude-opus-4-7': [5, 25, 6.25, 10, 0.5], 'claude-opus-4-6': [5, 25, 6.25, 10, 0.5], 'claude-opus-4-5': [5, 25, 6.25, 10, 0.5],
  'claude-opus-4-1': [15, 75, 18.75, 30, 1.5], 'claude-opus-4-20250514': [15, 75, 18.75, 30, 1.5],
  'claude-sonnet-5-5': [2, 10, 2.5, 4, 0.2], 'claude-sonnet-5': [2, 10, 2.5, 4, 0.2],
  'claude-sonnet-4-6': [3, 15, 3.75, 6, 0.3], 'claude-sonnet-4-5': [3, 15, 3.75, 6, 0.3], 'claude-sonnet-4-20250514': [3, 15, 3.75, 6, 0.3],
  'claude-haiku-4-5': [1, 5, 1.25, 2, 0.1], 'claude-3-5-haiku-20241022': [0.8, 4, 1, 1.6, 0.08],
};
const FAMILIES = [['fable', 'claude-fable-5-1'], ['mythos', 'claude-mythos-5-1'], ['opus', 'claude-opus-4-6'], ['haiku', 'claude-haiku-4-5']];
const OTHERWISE = [3, 15, 3.75, 6, 0.3];   // a model newer than this table: priced like Sonnet, never as free
function priceOf(model) {
  const m = String(model || '').toLowerCase().replace(/\[.*\]$/, '');
  if (PRICES[m]) return PRICES[m];
  const prefix = Object.keys(PRICES).filter((k) => m.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  if (prefix) return PRICES[prefix];
  const fam = FAMILIES.find(([f]) => m.includes(f));
  return fam ? PRICES[fam[1]] : OTHERWISE;
}
function costOf(model, u) {
  const p = priceOf(model), cc = u.cache_creation || {};
  const w5 = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : (u.cache_creation_input_tokens || 0);
  const w1 = cc.ephemeral_1h_input_tokens || 0;
  return ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1] + w5 * p[2] + w1 * p[3] + (u.cache_read_input_tokens || 0) * p[4]) / 1e6;
}
const prettyModel = (m) => String(m || '').replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-(\d+)$/, ' $1').replace(/^\w/, (c) => c.toUpperCase());
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/* ---------- local logs: read once, then only what was appended ---------- */
function createLocal() {
  const files = new Map();   // path -> { size, ino, offset, partial }
  const days = new Map();    // 'YYYY-MM-DD' -> { cost, input, output, cacheRead, cacheWrite, messages, sessions:Set, projects:Map, models:Map }
  const seen = new Set();    // message id + request id: resumed sessions repeat lines
  let busy = null;

  function add(e) {
    const u = e.message && e.message.usage;
    if (!u || e.type !== 'assistant' || e.message.model === '<synthetic>') return;   // Claude Code's own placeholder replies
    const key = (e.message.id || '') + ':' + (e.requestId || '');
    if (key !== ':' && seen.has(key)) return;
    seen.add(key);
    const t = Date.parse(e.timestamp);
    if (!t || Date.now() - t > 8 * DAY) return;
    const k = dayKey(t);
    const d = days.get(k) || { cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, sessions: new Set(), projects: new Map(), models: new Map() };
    const c = costOf(e.message.model, u), proj = e.cwd ? path.basename(e.cwd) : 'Other';
    d.cost += c; d.messages++;
    d.input += u.input_tokens || 0; d.output += u.output_tokens || 0;
    d.cacheRead += u.cache_read_input_tokens || 0; d.cacheWrite += u.cache_creation_input_tokens || 0;
    if (e.sessionId) d.sessions.add(e.sessionId);
    d.projects.set(proj, (d.projects.get(proj) || 0) + c);
    const model = prettyModel(e.message.model);
    d.models.set(model, (d.models.get(model) || 0) + c);
    days.set(k, d);
  }

  function list(dir, out = []) {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
    for (const ent of ents) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) list(p, out);
      else if (ent.name.endsWith('.jsonl')) out.push(p);
    }
    return out;
  }

  // read from where we stopped; a file that shrank or was replaced is read again from the start
  async function readFile(p, st) {
    let f = files.get(p);
    if (!f || st.size < f.offset || st.ino !== f.ino) f = { ino: st.ino, offset: 0, partial: '' };
    if (st.size === f.offset) return files.set(p, f);
    const stream = fs.createReadStream(p, { start: f.offset, end: st.size - 1, encoding: 'utf8' });
    let text = f.partial, n = 0;
    for await (const chunk of stream) {
      text += chunk;
      let i;
      while ((i = text.indexOf('\n')) >= 0) {
        const line = text.slice(0, i); text = text.slice(i + 1);
        if (line.includes('"usage"') && line.includes('"assistant"')) { try { add(JSON.parse(line)); } catch (e) { /* a torn line */ } }
        if (++n % 2000 === 0) await new Promise((r) => setImmediate(r));   // stay out of the app's way on big logs
      }
    }
    files.set(p, { ino: st.ino, offset: st.size, partial: text });
  }

  async function refresh() {
    if (busy) return busy;
    busy = (async () => {
      const since = Date.now() - 8 * DAY;
      for (const p of list(path.join(HOME, 'projects'))) {
        let st;
        try { st = fs.statSync(p); } catch (e) { continue; }
        if (st.mtimeMs < since && !files.has(p)) continue;
        try { await readFile(p, st); } catch (e) { /* unreadable: skip */ }
      }
      for (const k of [...days.keys()]) if (k < dayKey(since)) days.delete(k);
    })().finally(() => { busy = null; });
    return busy;
  }

  function summary() {
    const now = Date.now(), today = days.get(dayKey(now)), yest = days.get(dayKey(now - DAY));
    const top = (m, n) => [...(m || new Map()).entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, cost]) => ({ name, cost }));
    const pack = (d) => (d ? { cost: d.cost, tokens: d.input + d.output + d.cacheRead + d.cacheWrite, input: d.input, output: d.output, cacheRead: d.cacheRead, cacheWrite: d.cacheWrite, messages: d.messages, sessions: d.sessions.size } : { cost: 0, tokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, sessions: 0 });
    const week = [];
    for (let i = 6; i >= 0; i--) { const t = now - i * DAY, d = days.get(dayKey(t)); week.push({ day: dayKey(t), label: new Date(t).toLocaleDateString('en-GB', { weekday: 'narrow' }), cost: d ? d.cost : 0 }); }
    return { today: pack(today), yesterday: pack(yest), week, weekCost: week.reduce((a, b) => a + b.cost, 0),
      projects: top(today && today.projects, 3), models: top(today && today.models, 3), found: fs.existsSync(path.join(HOME, 'projects')) };
  }
  return { refresh, summary };
}

/* ---------- plan limits: Anthropic's usage endpoint, with Claude Code's saved sign-in ---------- */
function readCredential() {
  return new Promise((resolve) => {
    const fromFile = () => {
      try { resolve(JSON.parse(fs.readFileSync(path.join(HOME, '.credentials.json'), 'utf8'))); } catch (e) { resolve(null); }
    };
    if (process.platform !== 'darwin' || process.env.CAPY_CLAUDE_HOME) return fromFile();
    execFile('/usr/bin/security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'], { timeout: 5000 }, (err, out) => {
      if (err) return fromFile();
      try { resolve(JSON.parse(String(out).trim())); } catch (e) { fromFile(); }
    });
  });
}
// Claude Code renews its own sign-in whenever it runs; `claude -p /usage` is a local command (no model call) that does
// exactly that and also prints the limits, so it is both the renewal and the fallback reading
function findClaude() {
  if (process.env.CAPY_CLAUDE_BIN) return Promise.resolve(process.env.CAPY_CLAUDE_BIN);   // tests
  return new Promise((resolve) => {
    const known = [path.join(os.homedir(), '.npm-global/bin/claude'), path.join(os.homedir(), '.local/bin/claude'), path.join(os.homedir(), '.claude/local/claude'),
      '/opt/homebrew/bin/claude', '/usr/local/bin/claude', path.join(os.homedir(), 'AppData/Roaming/npm/claude.cmd')].find((p) => fs.existsSync(p));
    if (known || process.platform === 'win32') return resolve(known || 'claude');
    execFile(process.env.SHELL || '/bin/zsh', ['-lc', 'command -v claude'], { timeout: 5000 }, (err, out) => resolve(!err && String(out).trim() ? String(out).trim().split('\n').pop() : null));
  });
}
function parseUsageText(text) {
  const grab = (label) => {
    const m = new RegExp(label + '[^:]*:\\s*(\\d+(?:\\.\\d+)?)% used(?:\\s*\\S\\s*resets ([^\\n(]+))?', 'i').exec(text);
    return m ? { used: Math.min(100, Number(m[1])), resets: null, resetsText: m[2] ? m[2].trim() : '' } : null;
  };
  return { session: grab('Current session'), weekly: grab('Current week \\(all models\\)') || grab('Current week') };
}
function runUsageCommand() {
  return findClaude().then((bin) => new Promise((resolve) => {
    if (!bin) return resolve('');
    const dir = path.join(os.tmpdir(), 'capybara-usage');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* exists */ }
    const env = { ...process.env }; delete env.CLAUDE_CODE_OAUTH_TOKEN;   // that token can't read limits; use the full sign-in
    execFile(bin, ['-p', '/usage'], { cwd: dir, env, timeout: 45000, shell: process.platform === 'win32' }, (err, out) => resolve(String(out || '')));
  }));
}

function createLimits() {
  let cache = null, cachedAt = 0, waitUntil = 0;
  const FRESH = 15 * 60000;   // Anthropic throttles this endpoint hard; ClaudeBar found 15 minutes safe
  const windowOf = (w) => (w && typeof w.utilization === 'number' ? { used: Math.max(0, Math.min(100, w.utilization)), resets: w.resets_at ? Date.parse(w.resets_at) || null : null } : null);
  async function get(force) {
    const now = Date.now();
    if (cache && !force && now - cachedAt < FRESH) return cache;
    if (now < waitUntil) return { ...(cache || {}), error: cache ? cache.error : 'Rate limited. Trying again shortly.', waiting: waitUntil };
    let cred = await readCredential(), oauth = cred && (cred.claudeAiOauth || cred), fallback = null;
    if (oauth && oauth.accessToken && oauth.expiresAt && oauth.expiresAt < now) {
      // expired: let Claude Code renew it (and read its own numbers in case the request below still can't go through)
      fallback = parseUsageText(await runUsageCommand());
      cred = await readCredential(); oauth = cred && (cred.claudeAiOauth || cred);
    }
    const fromText = (msg) => (fallback && fallback.session ? { ...fallback, models: [], extra: null, plan: (oauth && oauth.subscriptionType) || '', at: now } : { error: msg });
    if (!oauth || !oauth.accessToken) { cache = { error: 'Sign in to Claude Code on this computer (run claude once), then try again.' }; cachedAt = now; return cache; }
    if (oauth.expiresAt && oauth.expiresAt < Date.now()) { cache = fromText('Your Claude Code sign-in has expired. Use Claude Code once and it refreshes.'); cachedAt = now; return cache; }
    try {
      const r = await fetch(usageUrl(), { headers: { Authorization: 'Bearer ' + oauth.accessToken, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'CapybaraPet', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (r.status === 429) { waitUntil = now + (Number(r.headers.get('retry-after')) || 300) * 1000; return { ...(cache || {}), error: 'Rate limited. Trying again shortly.' }; }
      if (r.status === 401 || r.status === 403) { cache = fromText('Claude Code needs you to sign in again (claude login).'); cachedAt = now; return cache; }
      if (!r.ok) throw new Error('status ' + r.status);
      const j = await r.json();
      const models = Object.keys(j).filter((k) => /^seven_day_./.test(k) && windowOf(j[k])).map((k) => ({ name: prettyModel(k.replace('seven_day_', '')), ...windowOf(j[k]) }));
      // pay-as-you-go top-up beyond the plan: newer accounts report `spend` in minor units, older ones `extra_usage`
      const money = (amount, places) => (amount == null ? null : amount / Math.pow(10, places == null ? 2 : places));
      const sp = j.spend, x = j.extra_usage;
      const extra = sp && sp.enabled ? { used: money(sp.used && sp.used.amount_minor, sp.used && sp.used.exponent), limit: money(sp.limit && sp.limit.amount_minor, sp.limit && sp.limit.exponent) }
        : x && x.is_enabled ? { used: money(x.used_credits || 0, x.decimal_places), limit: money(x.monthly_limit, x.decimal_places) } : null;
      cache = { session: windowOf(j.five_hour), weekly: windowOf(j.seven_day), models, extra,
        plan: oauth.subscriptionType || '', at: now };
      cachedAt = now;
      return cache;
    } catch (e) {
      return { ...(cache || {}), error: cache && cache.session ? '' : 'Couldn\'t reach Claude. Check your connection.' };
    }
  }
  return { get };
}

// Claude Code's status line carries the plan limits with every reply ({ five_hour: { used_percentage, resets_at }, ... });
// no sign-in is read for these. A window whose reset time has passed counts as empty until the next reply
function fromStatusLine(rl, at) {
  if (!rl || typeof rl !== 'object') return null;
  const win = (w) => {
    if (!w || typeof w.used_percentage !== 'number' || w.used_percentage < 0 || w.used_percentage > 100) return null;
    const resets = w.resets_at ? Number(w.resets_at) * 1000 : null;
    return { used: resets && resets < Date.now() ? 0 : w.used_percentage, resets };
  };
  const session = win(rl.five_hour), weekly = win(rl.seven_day);
  if (!session && !weekly) return null;
  const models = Object.keys(rl).filter((k) => /^seven_day_./.test(k) && win(rl[k])).map((k) => ({ name: prettyModel(k.replace('seven_day_', '')), ...win(rl[k]) }));
  return { session, weekly, models, extra: null, plan: '', at, source: 'statusline' };
}

function create() {
  const local = createLocal(), limits = createLimits();
  let live = null, liveAt = 0;
  const LIVE_FOR = 6 * 3600 * 1000;   // a status-line reading this recent is used as is
  return {
    setLive(rl) { if (fromStatusLine(rl, Date.now())) { live = rl; liveAt = Date.now(); } },
    // everything the Usage tab shows: limits from the status line when Claude Code has sent them, otherwise from
    // Anthropic with Claude Code's sign-in, but only when the user has turned that on
    async snapshot({ limits: wantLimits, force } = {}) {
      await local.refresh();
      const fromLine = live && Date.now() - liveAt < LIVE_FOR ? fromStatusLine(live, liveAt) : null;
      return { local: local.summary(), limits: fromLine || (wantLimits ? await limits.get(force) : null) };
    },
  };
}

module.exports = { create, priceOf, costOf, prettyModel, parseUsageText, fromStatusLine };
