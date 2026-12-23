// AI agent sessions, permission requests and Claude's questions, fed by Claude Code's hooks (POST /hook on the local
// server). A PermissionRequest (or an AskUserQuestion, through its own hook) is held open until the user answers in the
// island; after `waitMs`, or if the island is off, it gets an empty answer and Claude Code asks in its own terminal as
// usual, so nothing ever blocks. Each session keeps its last steps and the diffs of the files it edited, in memory only.
const crypto = require('crypto');
const path = require('path');

const DONE_FOR = 60 * 1000;          // a finished session stays on the list this long
const STALE_AFTER = 15 * 60 * 1000;  // a "working" session with no events this long is dropped
const STEPS = 20;                    // steps kept per session
const DIFFS = 50;                    // diffs kept per session
const DIFF_MAX = 200 * 1024, DIFF_LINES = 4000;   // bigger than this: only the +N −M, no lines

const base = (p) => (p ? path.basename(String(p)) : '');
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const AGENT = /^[a-z0-9-]{1,24}$/;

// one line for "what is it doing right now"
function describe(tool, input = {}) {
  const t = String(tool || '');
  if (t === 'Bash') return short(input.command, 70);
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(t)) return 'Edit ' + base(input.file_path || input.notebook_path);
  if (t === 'Write') return 'Write ' + base(input.file_path);
  if (t === 'Read') return 'Read ' + base(input.file_path);
  if (t === 'Grep' || t === 'Glob') return `${t} ${short(input.pattern, 50)}`;
  if (t === 'WebFetch') { try { return 'Fetch ' + new URL(input.url).host; } catch (e) { return 'Fetch a page'; } }
  if (t === 'WebSearch') return 'Search ' + short(input.query, 50);
  if (t === 'Task' || t === 'Agent') return short(input.description || 'Subagent', 60);
  if (t === 'AskUserQuestion') return 'Asking you a question';
  const m = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(t);
  if (m) return `${m[1]} · ${m[2]}`;
  return t || 'Working';
}

// the approval card: a short question and the exact thing being approved
const ASK_MAX = 20000;   // longer than this can't be shown whole, so it can't be allowed from the island (`cut`)
function ask(tool, input = {}) {
  const t = String(tool || ''), whole = (title, text) => { text = String(text || ''); return { title, detail: text.slice(0, ASK_MAX), ...(text.length > ASK_MAX ? { cut: true } : {}) }; };
  if (t === 'Bash') return whole('Run a command?', input.command);
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(t)) return whole('Edit a file?', input.file_path || input.notebook_path);
  if (t === 'Write') return whole('Write a file?', input.file_path);
  if (t === 'WebFetch') return whole('Fetch a page?', input.url);
  return whole(/^mcp__/.test(t) ? `Use ${describe(t)}?` : `Use ${t}?`, JSON.stringify(input));
}

// "Always allow in <project>": only a rule Claude Code itself suggested (or the whole tool for anything but Bash),
// always written to that project's .claude/settings.local.json, never to your global settings
function alwaysRule(tool, suggestions) {
  const s = (Array.isArray(suggestions) ? suggestions : []).find((x) => x && x.type === 'addRules' && x.behavior === 'allow' && Array.isArray(x.rules) && x.rules.length);
  if (s) return [{ type: 'addRules', rules: s.rules, behavior: 'allow', destination: 'localSettings' }];
  if (tool && tool !== 'Bash') return [{ type: 'addRules', rules: [{ toolName: String(tool) }], behavior: 'allow', destination: 'localSettings' }];
  return null;
}

const fingerprint = (p) => crypto.createHash('sha256').update(JSON.stringify([p.session_id, p.cwd, p.tool_name, p.tool_input])).digest('hex').slice(0, 16);

/* ---------- line diffs, computed here from what the tool call carried (the file is never read) ---------- */
function lineDiff(before, after) {
  const a = before === '' ? [] : String(before).split('\n'), b = after === '' ? [] : String(after).split('\n');
  // trim the common start and end, then a classic LCS on what's left (bounded, so a huge edit can't stall the app)
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e), out = [];
  for (let i = 0; i < s; i++) out.push([' ', a[i]]);
  if (A.length * B.length <= 4e6) {
    const L = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < A.length && j < B.length) {
      if (A[i] === B[j]) { out.push([' ', A[i]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', A[i++]]); else out.push(['+', B[j++]]);
    }
    while (i < A.length) out.push(['-', A[i++]]);
    while (j < B.length) out.push(['+', B[j++]]);
  } else { A.forEach((x) => out.push(['-', x])); B.forEach((x) => out.push(['+', x])); }
  for (let i = a.length - e; i < a.length; i++) out.push([' ', a[i]]);
  return out;
}
// keep 3 lines of context around each change; '…' marks a gap
function hunks(lines, ctx = 3) {
  const keep = new Uint8Array(lines.length);
  lines.forEach(([k], i) => { if (k !== ' ') for (let d = -ctx; d <= ctx; d++) if (i + d >= 0 && i + d < lines.length) keep[i + d] = 1; });
  const out = []; let gap = false;
  lines.forEach((l, i) => { if (keep[i]) { out.push(l); gap = false; } else if (!gap && out.length) { out.push(['…', '']); gap = true; } });
  while (out.length && out[out.length - 1][0] === '…') out.pop();
  return out;
}
function diffOf(tool, input = {}) {
  const t = String(tool || ''), file = input.file_path || input.notebook_path || '';
  let pairs;
  if (t === 'Edit') pairs = [[input.old_string, input.new_string]];
  else if (t === 'MultiEdit') pairs = (Array.isArray(input.edits) ? input.edits : []).map((x) => [x && x.old_string, x && x.new_string]);
  else if (t === 'Write') pairs = [['', input.content]];
  else return null;
  const size = pairs.reduce((n, [o, w]) => n + String(o || '').length + String(w || '').length, 0);
  const count = pairs.reduce((n, [o, w]) => n + String(o || '').split('\n').length + String(w || '').split('\n').length, 0);
  let add = 0, del = 0, lines = [];
  if (size > DIFF_MAX || count > DIFF_LINES) {
    pairs.forEach(([o, w]) => { del += o ? String(o).split('\n').length : 0; add += w ? String(w).split('\n').length : 0; });
    return { file, name: base(file), add, del, lines: [], tooLarge: true };
  }
  pairs.forEach(([o, w], k) => {
    const d = lineDiff(String(o || ''), String(w || ''));
    add += d.filter(([x]) => x === '+').length; del += d.filter(([x]) => x === '-').length;
    if (k) lines.push(['…', '']);
    lines = lines.concat(hunks(d));
  });
  return { file, name: base(file), add, del, lines: lines.slice(0, 400), tooLarge: false };
}

// Claude's last message, as one useful line for the finished card (no Markdown)
function finalLine(text) {
  const para = String(text || '').split(/\n\s*\n/).map((x) => x.trim()).find((x) => x && !/^```/.test(x) && !/^#+\s[^\n]*$/.test(x) && !/^#+\s*$/.test(x)) || '';   // skip headings and code blocks
  return short(para.replace(/```[\s\S]*?```/g, '').replace(/^#+\s*/gm, '').replace(/[*_`>]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'), 220);
}

// AskUserQuestion's questions, checked: 1-4 questions, 2-4 options each
function questionsOf(input = {}) {
  const qs = (Array.isArray(input.questions) ? input.questions : []).slice(0, 4).map((q) => ({
    question: String((q && q.question) || '').slice(0, 300), header: String((q && q.header) || '').slice(0, 24), multiSelect: !!(q && q.multiSelect),
    options: (Array.isArray(q && q.options) ? q.options : []).slice(0, 6).map((o) => ({ label: String((o && o.label) || '').slice(0, 80), description: String((o && o.description) || '').slice(0, 200) })).filter((o) => o.label),
  })).filter((q) => q.question && q.options.length);
  return qs.length ? qs : null;
}

function create({ onChange, waitMs = 115 * 1000, askMs = 125 * 1000, now = Date.now } = {}) {
  const sessions = new Map();   // key -> { id, agent, project, step, state, started, updated, steps, diffs, final, term, error }
  const pending = new Map();    // request id -> { id, fp, session, project, tool, title, detail, canAlways, rule, respond, timer }
  const questions = new Map();  // question id -> { id, session, project, questions, input, respond, timer }
  const emit = () => onChange && onChange(snapshot());

  const keyOf = (p) => (p.agent && AGENT.test(p.agent) ? p.agent + ':' : '') + String(p.session_id || 'unknown');
  function touch(p, patch) {
    const id = keyOf(p);
    const s = sessions.get(id) || { id, agent: p.agent && AGENT.test(p.agent) ? p.agent : 'claude', project: base(p.cwd) || 'Claude Code', step: '', state: 'working', started: now(), steps: [], diffs: new Map(), final: '', term: null, error: '' };
    if (p.cwd) { s.project = base(p.cwd) || s.project; s.cwd = String(p.cwd); }
    if (p.term && (p.term.program || p.term.tty || p.term.entry)) s.term = p.term;
    Object.assign(s, patch, { updated: now() });
    sessions.set(id, s);
    return s;
  }
  function step(s, text, extra) {
    if (!text) return;
    const last = s.steps[s.steps.length - 1];
    if (last && last.text === text && !extra) return;
    s.steps.push({ text, at: now(), ...(extra || {}) });
    if (s.steps.length > STEPS) s.steps.shift();
  }

  function prune() {
    const t = now();
    for (const [id, s] of sessions) {
      const over = s.state === 'done' || s.state === 'error' ? t - s.updated > DONE_FOR : t - s.updated > STALE_AFTER;
      if (over && ![...pending.values(), ...questions.values()].some((r) => r.session === id)) sessions.delete(id);
    }
  }

  // one hook call. respond(obj|null) answers the HTTP request (null = empty body = "no opinion").
  // opts.ask: this call came from the AskUserQuestion hook and may be held for the answer.
  // Returns the agent reaction for the pet: 'thinking' | 'done' | 'proud' | null
  function hook(p, respond, { approvals = true, ask: askHook = false } = {}) {
    const ev = String(p.hook_event_name || '');
    const tool = String(p.tool_name || '');
    let pet = null;
    if (ev === 'SessionStart') touch(p, p.source === 'compact' ? {} : { state: 'idle', step: '' });   // (compacting happens mid-work)
    else if (ev === 'UserPromptSubmit') { const s = touch(p, { state: 'working', step: 'Thinking…', started: now(), final: '', error: '' }); step(s, short(p.prompt, 80) || 'Thinking…', { kind: 'prompt' }); pet = 'thinking'; }
    else if (ev === 'PreToolUse' && tool === 'AskUserQuestion') {
      // the question hook holds it for the island; the everyday PreToolUse hook says nothing about it
      const qs = askHook && approvals ? questionsOf(p.tool_input) : null;
      if (qs) {
        const s = touch(p, { state: 'asking', step: 'Asking you a question' });
        const q = { id: crypto.randomBytes(8).toString('hex'), session: s.id, project: s.project, questions: qs, input: p.tool_input, respond, at: now() };
        q.timer = setTimeout(() => answer(q.id, null), askMs);   // nobody answered: Claude asks in the terminal
        questions.set(q.id, q);
        emit();
        return 'done';
      }
    }
    else if (ev === 'PreToolUse') { const s = touch(p, { state: 'working', step: describe(tool, p.tool_input), tool }); step(s, describe(tool, p.tool_input), { kind: 'tool' }); pet = 'thinking'; }
    else if (ev === 'PostToolUse') {
      const s = touch(p, { state: 'working', tool: '' });
      // something worth being proud of: a push, or a pull request merged
      if (tool === 'Bash' && /\b(git\s+push|gh\s+pr\s+merge)\b/.test(String((p.tool_input || {}).command || '')) && !/error|rejected|fatal/i.test(JSON.stringify(p.tool_response || '').slice(0, 4000))) pet = 'proud';
      const d = diffOf(tool, p.tool_input);
      if (d) {
        const id = crypto.randomBytes(5).toString('hex');
        s.diffs.set(id, d);
        if (s.diffs.size > DIFFS) s.diffs.delete(s.diffs.keys().next().value);
        const last = s.steps[s.steps.length - 1];
        const text = describe(tool, p.tool_input);
        if (last && last.text === text && !last.diff) Object.assign(last, { diff: id, add: d.add, del: d.del });
        else step(s, text, { kind: 'edit', diff: id, add: d.add, del: d.del });
      }
    }
    else if (ev === 'PostToolUseFailure') { const s = touch(p, { state: 'working', tool: '' }); const last = s.steps[s.steps.length - 1]; if (last) last.failed = true; }
    else if (ev === 'SubagentStart') { const s = touch(p, {}); step(s, '+ Subagent' + (p.agent_type ? ': ' + short(p.agent_type, 40) : ''), { kind: 'sub' }); }
    else if (ev === 'SubagentStop') { const s = touch(p, {}); step(s, 'Subagent finished', { kind: 'sub' }); }
    else if (ev === 'Notification') {
      const type = String(p.notification_type || ''), msg = String(p.message || '');
      if (/limit|rate/i.test(type) || /usage limit|rate limit|limit reached/i.test(msg)) touch(p, { state: 'limited', step: short(msg || 'Usage limit reached', 70) });
      else if (/permission_prompt|idle_prompt|agent_needs_input|elicitation/.test(type)) { touch(p, { state: 'waiting', step: short(msg || 'Waiting for you', 70) }); pet = 'done'; }
    }
    else if (ev === 'Stop') {
      const s = touch(p, { state: 'done', step: 'Done', final: finalLine(p.last_assistant_message) });
      for (const q of [...questions.values()]) if (q.session === s.id) answer(q.id, null);   // answered in the terminal
      pet = 'done';
    }
    else if (ev === 'StopFailure') { touch(p, { state: 'error', step: 'Stopped with an error', error: short(p.error || p.message || p.reason || 'Stopped with an error', 200) }); pet = 'done'; }
    else if (ev === 'SessionEnd') {
      const id = keyOf(p);
      for (const q of [...questions.values()]) if (q.session === id) answer(q.id, null);
      for (const r of [...pending.values()]) if (r.session === id) settle(r.id, null);   // nothing left to allow
      sessions.delete(id);
    }
    else if (ev === 'PermissionRequest' && tool === 'AskUserQuestion') { respond(null); emit(); return null; }   // its own card, via the question hook
    else if (ev === 'PermissionRequest') {
      const s = touch(p, { state: 'asking', step: describe(tool, p.tool_input) });
      if (!approvals) { respond(null); emit(); return 'done'; }
      const rule = alwaysRule(tool, p.permission_suggestions);
      const req = { id: crypto.randomBytes(8).toString('hex'), fp: fingerprint(p), session: s.id, project: s.project, tool,
        ...ask(tool, p.tool_input), canAlways: !!rule, rule, respond, at: now() };
      req.timer = setTimeout(() => settle(req.id, null), waitMs);   // nobody answered: Claude Code asks in the terminal
      pending.set(req.id, req);
      emit();
      return 'done';
    }
    respond(null);
    prune();
    emit();
    return pet;
  }

  // answer one request. decision: 'allow' | 'always' | 'deny' | null (= let the terminal ask). fp must match.
  function settle(id, decision, fp) {
    const r = pending.get(id);
    if (!r || (fp !== undefined && fp !== r.fp)) return false;
    if (r.cut && (decision === 'allow' || decision === 'always')) return false;   // it was never shown whole
    pending.delete(id);
    clearTimeout(r.timer);
    let out = null;
    if (decision === 'allow' || (decision === 'always' && r.rule)) {
      out = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', ...(decision === 'always' ? { updatedPermissions: r.rule } : {}) } } };
    } else if (decision === 'deny') {
      out = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Denied from Capybara Pet.' } } };
    }
    try { r.respond(out); } catch (e) { /* connection already gone */ }
    resume(r.session);
    emit();
    return true;
  }

  // answer Claude's questions. answers: { "<question>": "label" | ["label", ...] }, or null to answer in the terminal.
  // Each answer must be one of that question's options, or free text ("Other…") for a single-choice question.
  function answer(id, answers) {
    const q = questions.get(id);
    if (!q) return false;
    let out = null;
    if (answers && typeof answers === 'object') {
      const clean = {};
      for (const x of q.questions) {
        const a = answers[x.question], labels = x.options.map((o) => o.label);
        if (x.multiSelect) { const list = (Array.isArray(a) ? a : []).map(String).filter((v) => labels.includes(v)); if (!list.length) return false; clean[x.question] = list; }
        else { const v = String(a == null ? '' : a).trim().slice(0, 500); if (!v) return false; clean[x.question] = v; }
      }
      out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...q.input, answers: clean } } };
    }
    questions.delete(id);
    clearTimeout(q.timer);
    try { q.respond(out); } catch (e) { /* connection already gone */ }
    resume(q.session);
    emit();
    return true;
  }
  function resume(sessionId) {
    const s = sessions.get(sessionId);
    if (s && s.state === 'asking' && ![...pending.values(), ...questions.values()].some((x) => x.session === sessionId)) Object.assign(s, { state: 'working', updated: now() });
  }

  // the HTTP request went away before an answer (answered in the terminal, or the session ended)
  function gone(id) {
    const r = pending.get(id) || questions.get(id);
    if (!r) return;
    pending.delete(id); questions.delete(id); clearTimeout(r.timer); resume(r.session); emit();
  }
  function goneFor(respond) { for (const r of [...pending.values(), ...questions.values()]) if (r.respond === respond) gone(r.id); }

  function snapshot() {
    prune();
    return {
      sessions: [...sessions.values()].sort((a, b) => b.updated - a.updated).map((s) => ({
        id: s.id, agent: s.agent, project: s.project, step: s.step, state: s.state, tool: s.state === 'working' ? s.tool || '' : '', started: s.started, updated: s.updated,
        steps: s.steps.slice(-6), final: s.final, error: s.error, canJump: !!(s.term || s.cwd) })),
      pending: [...pending.values()].sort((a, b) => a.at - b.at).map(({ id, fp, project, tool, title, detail, cut, canAlways }) => ({ id, fp, project, tool, title, detail, cut, canAlways })),
      questions: [...questions.values()].sort((a, b) => a.at - b.at).map(({ id, project, questions: qs }) => ({ id, project, questions: qs })),
    };
  }
  const diff = (sessionId, id) => { const s = sessions.get(String(sessionId)); return (s && s.diffs.get(String(id))) || null; };
  const terminal = (sessionId) => { const s = sessions.get(String(sessionId)); return s ? { term: s.term, cwd: s.cwd || '' } : null; };

  return { hook, settle, answer, gone, goneFor, snapshot, diff, terminal, pendingFor: (session) => [...pending.values()].filter((r) => r.session === session).map((r) => r.id) };
}

module.exports = { create, describe, ask, alwaysRule, fingerprint, lineDiff, diffOf, finalLine, questionsOf };
