// Agent sessions + approvals.   node test/agents.test.js
const assert = require('assert');
const A = require('../agents');

/* one-line steps */
assert.equal(A.describe('Bash', { command: 'npm   test\n --watch' }), 'npm test --watch');
assert.equal(A.describe('Edit', { file_path: '/a/b/src/auth.ts' }), 'Edit auth.ts');
assert.equal(A.describe('WebFetch', { url: 'https://docs.example.com/x' }), 'Fetch docs.example.com');
assert.equal(A.describe('mcp__github__create_issue', {}), 'github · create_issue');
assert.equal(A.ask('Bash', { command: 'rm -rf build' }).title, 'Run a command?');

/* Always: only Claude's own suggestion, forced into the project; never a blanket Bash rule */
const sug = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'userSettings' }];
assert.deepStrictEqual(A.alwaysRule('Bash', sug), [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'localSettings' }]);
assert.equal(A.alwaysRule('Bash', []), null, 'no blanket always-allow for Bash');
assert.deepStrictEqual(A.alwaysRule('Edit', undefined)[0].rules, [{ toolName: 'Edit' }]);

(async () => {
  let snap = null;
  const ag = A.create({ onChange: (s) => { snap = s; }, waitMs: 300 });
  const base = { session_id: 's1', cwd: '/Users/x/projects/shop' };
  const answers = [];
  const respond = (o) => answers.push(o);

  assert.equal(ag.hook({ ...base, hook_event_name: 'UserPromptSubmit' }, respond), 'thinking');
  ag.hook({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/x/cart.ts' } }, respond);
  assert.deepStrictEqual(answers, [null, null], 'non-approval hooks answer right away, with no opinion');
  assert.equal(snap.sessions[0].project, 'shop');
  assert.equal(snap.sessions[0].step, 'Edit cart.ts');

  // allow, with the right fingerprint only
  const pr = { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' }, permission_suggestions: sug };
  ag.hook(pr, respond);
  assert.equal(answers.length, 2, 'a permission request is held');
  const p = snap.pending[0];
  assert.equal(p.title, 'Run a command?'); assert.equal(p.detail, 'npm test'); assert(p.canAlways);
  assert.equal(snap.sessions[0].state, 'asking');
  assert.equal(ag.settle(p.id, 'allow', 'wrong-fingerprint'), false, 'a click for a different request is ignored');
  assert.equal(ag.settle(p.id, 'allow', p.fp), true);
  assert.deepStrictEqual(answers[2], { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.equal(ag.settle(p.id, 'allow', p.fp), false, 'cannot be answered twice');
  assert.equal(snap.sessions[0].state, 'working');

  // always -> project-scoped rule
  ag.hook(pr, respond);
  ag.settle(snap.pending[0].id, 'always', snap.pending[0].fp);
  assert.equal(answers[3].hookSpecificOutput.decision.updatedPermissions[0].destination, 'localSettings');

  // deny
  ag.hook(pr, respond);
  ag.settle(snap.pending[0].id, 'deny', snap.pending[0].fp);
  assert.equal(answers[4].hookSpecificOutput.decision.behavior, 'deny');

  // always on a Bash request without a suggestion is refused, nothing is approved
  ag.hook({ ...pr, permission_suggestions: [] }, respond);
  assert.equal(snap.pending[0].canAlways, false);
  ag.settle(snap.pending[0].id, 'always', snap.pending[0].fp);
  assert.equal(answers[5], null, '"always" without a safe rule falls back to the terminal, never to allow');

  // nobody answers -> empty answer, the terminal asks
  ag.hook(pr, respond);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(answers[6], null, 'timeout falls back to the terminal');
  assert.equal(snap.pending.length, 0);

  // island off -> no holding at all
  ag.hook(pr, respond, { approvals: false });
  assert.equal(answers[7], null);
  assert.equal(snap.pending.length, 0);

  // request disappears (answered in the terminal)
  ag.hook(pr, respond);
  ag.gone(snap.pending[0].id);
  assert.equal(snap.pending.length, 0);

  assert.equal(ag.hook({ ...base, hook_event_name: 'Stop' }, respond), 'done');
  assert.equal(snap.sessions[0].state, 'done');
  ag.hook({ ...base, hook_event_name: 'SessionEnd' }, respond);
  assert.equal(snap.sessions.length, 0);

  /* the step ticker, live diffs and the finished message */
  {
    let sn = null; const out = [];
    const g = A.create({ onChange: (x) => { sn = x; }, waitMs: 300, askMs: 300 });
    const r = (o) => out.push(o);
    const b = { session_id: 'd1', cwd: '/u/shop' };
    g.hook({ ...b, hook_event_name: 'UserPromptSubmit', prompt: 'Fix the cart totals' }, r);
    g.hook({ ...b, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/u/shop/cart.ts' } }, r);
    const edit = { file_path: '/u/shop/cart.ts', old_string: 'a\nconst total = items.length;\nb', new_string: 'a\nconst total = items.reduce(sum, 0);\nconst n = items.length;\nb' };
    g.hook({ ...b, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: edit }, r);
    g.hook({ ...b, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: edit }, r);
    let steps = sn.sessions[0].steps;
    assert.deepEqual(steps.map((x) => x.text), ['Fix the cart totals', 'Read cart.ts', 'Edit cart.ts'], 'steps in order, the edit merged with its tool step');
    const last = steps[steps.length - 1];
    assert.equal(last.add, 2); assert.equal(last.del, 1);
    const d = g.diff('d1', last.diff);
    assert.deepEqual(d.lines.map(([k]) => k).join(''), ' -++ ', 'context, removed, added');
    assert.equal(d.name, 'cart.ts');
    g.hook({ ...b, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: '/u/shop/new.ts', content: 'x\ny\nz' } }, r);
    assert.equal(sn.sessions[0].steps.slice(-1)[0].add, 3, 'a new file counts every line as added');
    const huge = { file_path: '/u/big.txt', content: 'x\n'.repeat(5000) };
    g.hook({ ...b, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: huge }, r);
    const big = sn.sessions[0].steps.slice(-1)[0];
    assert(g.diff('d1', big.diff).tooLarge && big.add === 5001, 'too large: only the counts');
    g.hook({ ...b, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash' }, r);
    assert(sn.sessions[0].steps.slice(-1)[0].failed, 'a failed step is marked');
    g.hook({ ...b, hook_event_name: 'SubagentStart', agent_type: 'Explore' }, r);
    assert.equal(sn.sessions[0].steps.slice(-1)[0].text, '+ Subagent: Explore');
    for (let i = 0; i < 30; i++) g.hook({ ...b, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo ' + i } }, r);
    assert.equal(g.snapshot().sessions[0].steps.length, 6, 'the island gets the last 6');
    g.hook({ ...b, hook_event_name: 'Stop', last_assistant_message: '## Done\n\nFixed the **cart** totals: they now add `price × qty`.\n\nTests pass.' }, r);
    assert.equal(sn.sessions[0].final, 'Fixed the cart totals: they now add price × qty.', 'first useful paragraph, no Markdown');
    assert.equal(sn.sessions[0].canJump, true, 'a session with a folder can open its terminal');

    /* errors and usage limits */
    g.hook({ session_id: 'e1', cwd: '/u/api', hook_event_name: 'StopFailure', error: 'API Error: overloaded' }, r);
    assert.equal(sn.sessions.find((x) => x.id === 'e1').state, 'error');
    assert.equal(sn.sessions.find((x) => x.id === 'e1').error, 'API Error: overloaded');
    g.hook({ session_id: 'l1', cwd: '/u/web', hook_event_name: 'Notification', message: 'Claude usage limit reached. Your limit will reset at 5pm' }, r);
    assert.equal(sn.sessions.find((x) => x.id === 'l1').state, 'limited');

    /* any tool, with its own name */
    g.hook({ session_id: 's9', cwd: '/u/x', agent: 'my-tool', hook_event_name: 'UserPromptSubmit', prompt: 'go' }, r);
    g.hook({ session_id: 's9', cwd: '/u/x', hook_event_name: 'UserPromptSubmit', prompt: 'go' }, r);
    assert.equal(sn.sessions.filter((x) => x.id.endsWith('s9')).map((x) => x.agent).sort().join(','), 'claude,my-tool', 'same session id, different agents: two sessions');
    g.hook({ session_id: 's8', agent: 'Bad Name!', hook_event_name: 'UserPromptSubmit' }, r);
    assert.equal(sn.sessions.find((x) => x.id === 's8').agent, 'claude', 'an invalid agent name is ignored');

    /* the terminal it runs in */
    g.hook({ session_id: 't1', cwd: '/u/t', term: { raw: 'iTerm.app|w0t0p0:ABC|ttys004||', program: 'iTerm.app', tty: 'ttys004' }, hook_event_name: 'SessionStart' }, r);
    assert.equal(g.terminal('t1').term.program, 'iTerm.app');
    assert.equal(g.terminal('t1').cwd, '/u/t');
  }

  /* Claude's questions */
  {
    let sn = null; const out = {};
    const g = A.create({ onChange: (x) => { sn = x; }, waitMs: 300, askMs: 400 });
    const resp = (k) => (o) => { out[k] = o; };
    const qs = { questions: [
      { question: 'Which database?', header: 'Database', multiSelect: false, options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: 'simple' }] },
      { question: 'Which extras?', header: 'Extras', multiSelect: true, options: [{ label: 'Auth' }, { label: 'Admin' }, { label: 'Search' }] }] };
    const q = { session_id: 'q1', cwd: '/u/shop', hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: qs };
    g.hook(q, resp('plain'));
    assert.equal(out.plain, null, 'the everyday PreToolUse hook says nothing about questions');
    assert.equal(sn.questions.length, 0);
    g.hook({ ...q, hook_event_name: 'PermissionRequest' }, resp('perm'));
    assert.equal(out.perm, null, 'no approval card for a question');
    assert.equal(sn.pending.length, 0);
    g.hook(q, resp('ask'), { ask: true });
    assert.equal(sn.questions.length, 1);
    assert.equal(sn.questions[0].questions[1].options.length, 3);
    assert.equal(sn.sessions[0].state, 'asking');
    const id = sn.questions[0].id;
    assert.equal(g.answer(id, { 'Which database?': 'SQLite', 'Which extras?': ['Nope'] }), false, 'a multi-choice answer must use the options');
    assert.equal(g.answer(id, { 'Which database?': '', 'Which extras?': ['Auth'] }), false, 'every question needs an answer');
    assert.equal(g.answer(id, { 'Which database?': 'MySQL, actually', 'Which extras?': ['Auth', 'Search'] }), true, '"Other…" free text is fine for single choice');
    assert.deepStrictEqual(out.ask, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow',
      updatedInput: { ...qs, answers: { 'Which database?': 'MySQL, actually', 'Which extras?': ['Auth', 'Search'] } } } });
    assert.equal(sn.questions.length, 0);
    assert.equal(sn.sessions[0].state, 'working', 'back to work after the answer');
    // unanswered: handed back to the terminal
    g.hook(q, resp('late'), { ask: true });
    await new Promise((res) => setTimeout(res, 500));
    assert.equal(out.late, null); assert.equal(sn.questions.length, 0);
    // answered in the terminal: Stop clears it
    g.hook(q, resp('term'), { ask: true });
    g.hook({ session_id: 'q1', cwd: '/u/shop', hook_event_name: 'Stop' }, resp('stop'));
    assert.equal(out.term, null); assert.equal(sn.questions.length, 0);
    // approvals off: not held
    g.hook(q, resp('off'), { ask: true, approvals: false });
    assert.equal(out.off, null); assert.equal(sn.questions.length, 0);
  }
  {   // section B: which tool is running (searching), and pride in a push or a merge
    let sn = null;
    const g = A.create({ onChange: (x) => { sn = x; } });
    const S = { session_id: 't1', cwd: '/u/shop' }, none = () => {};
    g.hook({ ...S, hook_event_name: 'PreToolUse', tool_name: 'WebSearch', tool_input: { query: 'x' } }, none);
    assert.equal(sn.sessions[0].tool, 'WebSearch', 'the running tool is known');
    g.hook({ ...S, hook_event_name: 'PostToolUse', tool_name: 'WebSearch', tool_input: { query: 'x' } }, none);
    assert.equal(sn.sessions[0].tool, '', 'and forgotten once it finishes');
    g.hook({ ...S, hook_event_name: 'PreToolUse', tool_name: 'Grep', tool_input: { pattern: 'x' } }, none);
    g.hook({ ...S, hook_event_name: 'Stop' }, none);
    assert.equal(sn.sessions[0].tool, '', 'a finished session runs no tool');
    const post = (command, tool_response) => g.hook({ ...S, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response }, none);
    assert.equal(post('git push origin main', { stdout: 'main -> main' }), 'proud');
    assert.equal(post('gh pr merge 12 --squash', { stdout: 'Merged' }), 'proud');
    assert.equal(post('git push', { stderr: '! [rejected] main -> main (fetch first)' }), null, 'not for a rejected push');
    assert.equal(post('git status', { stdout: 'clean' }), null, 'not for anything else');
    assert.equal(post('echo "git pushy"', { stdout: '' }), null, 'a word, not the command');
  }
  console.log('agents tests OK');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
