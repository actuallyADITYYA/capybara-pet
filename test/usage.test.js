// Claude usage for the island: costs from local logs (deduped, incremental), and plan limits from a stand-in for
// Anthropic's endpoint, including an expired sign-in renewed by `claude -p /usage`.   node test/usage.test.js
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-usage-'));
process.env.CAPY_CLAUDE_HOME = home;
const DAY = 86400000, now = Date.now();
const proj = path.join(home, 'projects', '-Users-x-shop'); fs.mkdirSync(proj, { recursive: true });
const line = (t, model, u, id, extra) => JSON.stringify({ type: 'assistant', timestamp: new Date(t).toISOString(), sessionId: 's-' + (extra || 'a'), cwd: '/Users/x/' + (extra === 'b' ? 'blog' : 'shop'), requestId: 'r' + id, message: { id: 'm' + id, model, usage: u } });
const U = (i, o, cr, cw) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr || 0, cache_creation_input_tokens: cw || 0 });
const log = path.join(proj, 'one.jsonl');
fs.writeFileSync(log, [
  line(now - 60000, 'claude-opus-5-5', U(1000000, 100000), 1),            // $4 + $2 = $6
  line(now - 60000, 'claude-opus-5-5', U(1000000, 100000), 1),            // the same reply again (resumed session): ignored
  line(now - 50000, 'claude-sonnet-5-5', U(0, 0, 1000000, 1000000), 2, 'b'), // $0.20 read + $2.50 write = $2.70
  line(now - 40000, '<synthetic>', U(0, 0), 3),                          // Claude Code's placeholder: ignored
  line(now - DAY, 'claude-haiku-4-5', U(1000000, 0), 4),                  // yesterday: $1
  line(now - 9 * DAY, 'claude-opus-5-5', U(9e9, 0), 5),                   // too old: ignored
  '{"type":"user","message":{"content":"hi"}}', 'not json',
].join('\n') + '\n');

const usage = require('../usage');
assert.deepEqual(usage.priceOf('claude-opus-5-5[1m]'), usage.priceOf('claude-opus-5-5'), 'context suffixes priced as the model');
assert.deepEqual(usage.priceOf('claude-opus-9-9'), usage.priceOf('claude-opus-4-6'), 'unknown opus priced by family');
assert.equal(usage.prettyModel('claude-opus-5-5'), 'Opus 5.5');

let reply = { status: 200, body: { five_hour: { utilization: 42.4, resets_at: new Date(now + 3600000).toISOString() }, seven_day: { utilization: 12 }, seven_day_opus: { utilization: 30 }, extra_usage: { is_enabled: true, used_credits: 1234, monthly_limit: 5000 } } };
let hits = 0, lastAuth = '';
const server = http.createServer((req, res) => { hits++; lastAuth = req.headers.authorization || ''; res.writeHead(reply.status, { 'Content-Type': 'application/json', ...(reply.headers || {}) }); res.end(JSON.stringify(reply.body)); });
const cred = (exp) => fs.writeFileSync(path.join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-' + exp, expiresAt: exp, subscriptionType: 'pro' } }));

server.listen(0, async () => {
  process.env.CAPY_USAGE_URL = `http://127.0.0.1:${server.address().port}/api/oauth/usage`;
  try {
    const u = usage.create();
    let s = await u.snapshot({ limits: false });
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    assert(near(s.local.today.cost, 8.7), 'today = $6 opus + $2.70 sonnet (dupes and placeholders skipped): ' + s.local.today.cost);
    assert(near(s.local.yesterday.cost, 1), 'yesterday $1');
    assert.equal(s.local.today.messages, 2);
    assert.equal(s.local.today.sessions, 2);
    assert.deepEqual(s.local.projects.map((p) => p.name), ['shop', 'blog'], 'projects by cost');
    assert.deepEqual(s.local.models.map((p) => p.name), ['Opus 5.5', 'Sonnet 5.5']);
    assert.equal(s.local.week.length, 7);
    assert(near(s.local.weekCost, 9.7), 'the 9-day-old reply is outside the week');
    assert.equal(s.limits, null, 'no limits unless turned on');
    assert.equal(hits, 0, 'and nothing was asked of Anthropic');

    fs.appendFileSync(log, line(now - 1000, 'claude-opus-5-5', U(0, 50000), 6) + '\n');
    s = await u.snapshot({ limits: false });
    assert(near(s.local.today.cost, 9.7), 'appended lines are picked up ($1 more): ' + s.local.today.cost);

    cred(now + 3600000);
    s = await u.snapshot({ limits: true });
    assert.equal(lastAuth, 'Bearer tok-' + (now + 3600000), 'the saved sign-in is sent to the endpoint: ' + JSON.stringify(s.limits) + ' hits ' + hits);
    assert.equal(Math.round(s.limits.session.used), 42);
    assert.equal(s.limits.weekly.used, 12);
    assert.deepEqual(s.limits.models.map((m) => [m.name, m.used]), [['Opus', 30]]);
    assert.deepEqual(s.limits.extra, { used: 12.34, limit: 50 });
    assert.equal(s.limits.plan, 'pro');
    await u.snapshot({ limits: true });
    assert.equal(hits, 1, 'cached for 15 minutes');

    const v = usage.create();
    reply = { status: 429, headers: { 'Retry-After': '120' }, body: {} };
    s = await v.snapshot({ limits: true, force: true });
    assert(/Rate limited/.test(s.limits.error));
    await v.snapshot({ limits: true, force: true });
    assert.equal(hits, 2, 'waits out Retry-After instead of asking again');

    reply = { status: 401, body: {} };
    s = await usage.create().snapshot({ limits: true });
    assert(/sign in again/.test(s.limits.error));

    // expired: `claude -p /usage` renews the sign-in (here: a stand-in that writes a fresh one) and its numbers are a fallback
    cred(now - 1000);
    const fake = path.join(home, 'fake-claude.sh');
    fs.writeFileSync(fake, `#!/bin/sh\nnode -e "require('fs').writeFileSync('${path.join(home, '.credentials.json')}', JSON.stringify({claudeAiOauth:{accessToken:'renewed',expiresAt:${now + 7200000},subscriptionType:'pro'}}))"\necho "Current session: 55% used · resets Oct 8 at 5:50pm (Europe/London)"\necho "Current week (all models): 20% used · resets Oct 13 at 8am (Europe/London)"\n`, { mode: 0o755 });
    process.env.CAPY_CLAUDE_BIN = fake;
    reply = { status: 200, body: { five_hour: { utilization: 56 }, seven_day: { utilization: 21 } } };
    s = await usage.create().snapshot({ limits: true });
    assert.equal(lastAuth, 'Bearer renewed', 'after renewal the fresh sign-in is used');
    assert.equal(s.limits.session.used, 56);
    cred(now - 1000);
    fs.writeFileSync(fake, '#!/bin/sh\necho "Current session: 55% used · resets Oct 8 at 5:50pm (Europe/London)"\necho "Current week (all models): 20% used · resets Oct 13 at 8am (Europe/London)"\n', { mode: 0o755 });
    s = await usage.create().snapshot({ limits: true });
    assert.equal(s.limits.session.used, 55, 'still expired: the command\'s own numbers are shown');
    assert.equal(s.limits.session.resetsText, 'Oct 8 at 5:50pm');
    assert.equal(s.limits.weekly.used, 20);

    fs.rmSync(path.join(home, '.credentials.json'));
    s = await usage.create().snapshot({ limits: true });
    assert(/Sign in to Claude Code/.test(s.limits.error), 'no sign-in on this computer');
    console.log('usage tests OK');
  } catch (e) { console.error('FAIL', e.message); process.exitCode = 1; }
  server.close(); fs.rmSync(home, { recursive: true, force: true });
});
