// Ask: chat with Claude (or another provider) from the island, a shelf of files dropped on the notch, emailing a file,
// and dictation. Everything here runs in the main process; the island only ever sees text, never a key.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

// OpenAI-compatible providers share one code path; Claude uses the Messages API (it has web search)
const PROVIDERS = {
  anthropic: { name: 'Claude', key: true, models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] },
  openai: { name: 'OpenAI', key: true, base: 'https://api.openai.com/v1' },
  google: { name: 'Google AI', key: true, base: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  openrouter: { name: 'OpenRouter', key: true, base: 'https://openrouter.ai/api/v1' },
  ollama: { name: 'Ollama', key: false, base: 'http://127.0.0.1:11434/v1' },
  lmstudio: { name: 'LM Studio', key: false, base: 'http://127.0.0.1:1234/v1' },
};
const MAX_TURNS = 12, MAX_TEXT = 300 * 1024, MAX_IMAGE = 5 * 1024 * 1024, MAX_PDF = 20 * 1024 * 1024, SHELF_MAX = 24;
const TEXTISH = /\.(txt|md|markdown|json|jsonl|csv|tsv|log|ya?ml|toml|ini|xml|html?|css|s[ac]ss|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|swift|kt|java|c|cc|cpp|h|hpp|m|sh|zsh|sql|env|conf)$/i;
const IMAGES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

const system = () => `You are the assistant inside Capybara Pet, a small capybara that lives at the top of the user's screen. Call their computer "your device"; don't assume it's a Mac or a PC. Your answer shows in a small panel that cannot scroll, so be brief: about 80 words at most, plain text, no headings, tables or code blocks unless asked. Use a short list only when it really helps. If a full answer would be long, give the key point and offer to go on. Today is ${new Date().toDateString()}.`;

// test: (dev and tests only) { anthropic: url, bases: { ollama: url }, helper: path to a stand-in dictation app }
// thumbnail(path) -> Promise<data URL or ''> (the system's Quick Look picture of a file)
function create({ userData, safeStorage, send, appRoot, thumbnail = async () => '', test = {} }) {
  const ANTHROPIC = test.anthropic || 'https://api.anthropic.com';
  const base = (p) => (test.bases && test.bases[p]) || PROVIDERS[p].base;
  const keysFile = path.join(userData, 'ask-keys.json'), shelfFile = path.join(userData, 'shelf.json');
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
  let history = [], histProvider = null, current = null, shelf = readJson(shelfFile, []).filter((x) => x && fs.existsSync(x.path));
  const models = {};

  /* ---------- keys: encrypted with the system keychain (safeStorage), never sent to a page ---------- */
  const keys = () => readJson(keysFile, {});
  function getKey(p) {
    const k = keys()[p];
    if (!k) return '';
    try { return safeStorage.decryptString(Buffer.from(k, 'base64')); } catch (e) { return ''; }
  }
  function setKey(p, key) {
    if (!PROVIDERS[p] || !PROVIDERS[p].key) return false;
    const all = keys();
    key = String(key || '').trim();
    if (!key) delete all[p];
    else {
      if (!safeStorage.isEncryptionAvailable() || key.length > 400 || /\s/.test(key)) return false;
      all[p] = safeStorage.encryptString(key).toString('base64');
    }
    fs.writeFileSync(keysFile, JSON.stringify(all), { mode: 0o600 });
    delete models[p];
    return true;
  }
  const ready = (p) => !!PROVIDERS[p] && (!PROVIDERS[p].key || !!getKey(p));

  /* ---------- models: asked from the provider (every one of them lists its models), Claude has a fallback ---------- */
  // [{ id, name }]; OpenAI-style lists also hold embedding, voice and image models that can't chat: those are left out
  const NOT_CHAT = /embed|tts|whisper|dall-e|davinci|babbage|moderation|transcribe|realtime|audio|image|search|rerank|similarity|edit|instruct-beta|-code-/i;
  const nameOf = (id) => {
    const m = /^claude-(opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id) || /^claude-(\d{1,2})(?:-(\d{1,2}))?-(opus|sonnet|haiku)(?:-\d{8})?$/.exec(id);   // version parts are short; the 8 digits are a date
    if (!m) return id;
    const [fam, a, b] = /^\d/.test(m[1]) ? [m[3], m[1], m[2]] : [m[1], m[2], m[3]];
    return 'Claude ' + fam[0].toUpperCase() + fam.slice(1) + ' ' + a + (b ? '.' + b : '');
  };
  async function listModels(p) {
    if (!PROVIDERS[p]) return [];
    if (models[p]) return models[p];
    const P = PROVIDERS[p];
    try {
      const r = p === 'anthropic'
        ? await fetch(ANTHROPIC + '/v1/models?limit=100', { headers: { 'x-api-key': getKey(p), 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(6000) })
        : await fetch(base(p) + '/models', { headers: P.key ? { Authorization: 'Bearer ' + getKey(p) } : {}, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(String(r.status));
      const list = ((await r.json()).data || []).map((m) => ({ id: String(m.id || '').replace(/^models\//, ''), name: m.display_name || '' }))
        .filter((m) => m.id && (p === 'anthropic' || !NOT_CHAT.test(m.id)))
        .map((m) => ({ id: m.id, name: m.name || nameOf(m.id) }));
      if (list.length) return (models[p] = list.slice(0, 300));
    } catch (e) { /* offline, no key yet, or a local server that isn't running */ }
    return (P.models || []).map((id) => ({ id, name: nameOf(id) }));
  }

  /* ---------- the shelf: files dropped on the notch, by reference ---------- */
  const saveShelf = () => fs.writeFileSync(shelfFile, JSON.stringify(shelf));
  const thumbs = new Map();   // id -> data URL, made once per run
  const shelfView = () => shelf.map(({ id, name, size, kind }) => ({ id, name, size, kind, thumb: thumbs.get(id) || '' }));
  async function makeThumbs() {
    await Promise.all(shelf.filter((x) => !thumbs.has(x.id)).map(async (x) => {
      let t = '';
      if (TEXTISH.test(x.name)) return thumbs.set(x.id, '');   // a page of tiny text reads as a blank sheet: the extension says more
      try { t = await Promise.race([thumbnail(x.path), new Promise((r) => setTimeout(() => r(''), 1500))]); } catch (e) { /* no picture for this file */ }
      thumbs.set(x.id, t || '');
    }));
  }
  function kindOf(f) {
    const ext = path.extname(f).toLowerCase();
    return IMAGES[ext] ? 'image' : ext === '.pdf' ? 'pdf' : 'file';
  }
  async function drop(paths) {
    const added = [];
    for (const p of (Array.isArray(paths) ? paths : []).slice(0, 10)) {
      let st;
      try { st = fs.statSync(String(p)); } catch (e) { continue; }
      if (!st.isFile()) continue;
      shelf = shelf.filter((x) => x.path !== p);
      const item = { id: Math.random().toString(36).slice(2, 10), path: String(p), name: path.basename(p), size: st.size, kind: kindOf(p), at: Date.now() };
      shelf.unshift(item); added.push(item.id);
    }
    shelf = shelf.slice(0, SHELF_MAX);
    saveShelf();
    await makeThumbs();
    return { added, shelf: shelfView() };
  }
  const item = (id) => shelf.find((x) => x.id === id);
  function remove(id) { shelf = shelf.filter((x) => x.id !== id); saveShelf(); return shelfView(); }

  // a file as message content, in the shape each API wants
  function fileContent(it, claude) {
    const buf = fs.readFileSync(it.path), ext = path.extname(it.name).toLowerCase();
    if (IMAGES[ext]) {
      if (buf.length > MAX_IMAGE) throw new Error(`${it.name} is too big to show (images up to 5 MB).`);
      const data = buf.toString('base64');
      return claude ? { type: 'image', source: { type: 'base64', media_type: IMAGES[ext], data } } : { type: 'image_url', image_url: { url: `data:${IMAGES[ext]};base64,${data}` } };
    }
    if (ext === '.pdf') {
      if (!claude) throw new Error('Reading PDFs needs Claude. Switch the provider in Ask settings.');
      if (buf.length > MAX_PDF) throw new Error(`${it.name} is too big (PDFs up to 20 MB).`);
      return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') }, title: it.name };
    }
    if (buf.length > MAX_TEXT || buf.subarray(0, 8192).includes(0)) throw new Error(`Can't read ${it.name} yet: text files up to 300 KB, images and PDFs work.`);
    return { type: 'text', text: `File ${it.name}:\n\n${buf.toString('utf8')}` };
  }

  /* ---------- asking: streams text back to the island as it arrives ---------- */
  function stop() { if (current) { current.abort(); current = null; } }
  function reset() { stop(); history = []; }
  async function ask({ id, text, file, provider, model, web }) {
    stop();
    const p = PROVIDERS[provider] ? provider : 'anthropic', P = PROVIDERS[p], claude = p === 'anthropic';
    const out = (m) => send({ id, ...m });
    if (!ready(p)) return out({ error: `Add your ${P.name} API key first.`, fix: 'key', done: true });
    text = String(text || '').trim().slice(0, 4000);
    if (!text) return out({ done: true });
    if (histProvider !== p) { history = []; histProvider = p; }   // file blocks are shaped per API
    const content = [];
    try {
      const it = file && item(file);
      if (file && !it) throw new Error('That file is no longer on the shelf.');
      if (it && !fs.existsSync(it.path)) throw new Error(`${it.name} was moved or deleted.`);
      if (it) content.push(fileContent(it, claude));
    } catch (e) { return out({ error: e.message, done: true }); }
    content.push({ type: 'text', text });
    const asked = { role: 'user', content };
    history.push(asked);
    history = history.slice(-MAX_TURNS);
    while (history.length && history[0].role !== 'user') history.shift();

    const ctl = new AbortController(); current = ctl;
    const timer = setTimeout(() => ctl.abort(), 120000);
    let answer = '';
    const sources = [];
    try {
      const mdl = String(model || ((await listModels(p))[0] || {}).id || '').slice(0, 200);
      if (!mdl && !P.key) throw new Error(`${P.name} isn't running on this device, or has no models yet.`);   // a local app lists no models when it is closed
      if (!mdl) throw Object.assign(new Error(`${P.name} has no model to answer with. Pick one.`), { fix: 'model' });
      const r = claude
        ? await fetch(ANTHROPIC + '/v1/messages', {
          method: 'POST', signal: ctl.signal,
          headers: { 'content-type': 'application/json', 'x-api-key': getKey(p), 'anthropic-version': '2023-06-01' },
          // ponytail: a search that runs past one turn ("pause_turn") just ends there; continue the turn if that shows up
          body: JSON.stringify({ model: mdl, max_tokens: 700, stream: true, system: system(), messages: history,
            ...(web ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] } : {}) }),
        })
        : await fetch(base(p) + '/chat/completions', {
          method: 'POST', signal: ctl.signal,
          headers: { 'content-type': 'application/json', ...(P.key ? { Authorization: 'Bearer ' + getKey(p) } : {}) },
          body: JSON.stringify({ model: mdl, max_tokens: 700, stream: true, messages: [{ role: 'system', content: system() }, ...history] }),
        });
      if (!r.ok) {
        let msg = '';
        try { const j = await r.json(); msg = (j.error && (j.error.message || j.error)) || ''; } catch (e) { /* not JSON */ }
        throw Object.assign(new Error(r.status === 401 || r.status === 403 ? `${P.name} refused the API key.`
          : r.status === 429 ? `${P.name} says too many requests. Try again in a moment.`
            : r.status === 404 ? `${P.name} doesn't know the model "${mdl}".`
              : `${P.name} said: ${String(msg || r.statusText || r.status).slice(0, 160)}`), { fix: r.status === 401 || r.status === 403 ? 'key' : r.status === 404 ? 'model' : null });
      }
      let buf = '';
      const dec = new TextDecoder();
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          let ev; try { ev = JSON.parse(data); } catch (e) { continue; }
          let delta = '';
          if (claude) {
            if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') delta = ev.delta.text;
            else if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'server_tool_use') out({ status: 'Searching the web…' });
            else if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'web_search_tool_result') {
              for (const s of Array.isArray(ev.content_block.content) ? ev.content_block.content : []) if (s.url && sources.length < 3 && !sources.some((x) => x.url === s.url)) sources.push({ url: s.url, title: s.title || s.url });
            } else if (ev.type === 'error') throw new Error(`${P.name} said: ${(ev.error && ev.error.message) || 'something went wrong'}`);
          } else delta = (ev.choices && ev.choices[0] && ev.choices[0].delta && ev.choices[0].delta.content) || '';
          if (delta) { answer += delta; out({ delta }); }
        }
      }
      if (history.includes(asked)) history.push({ role: 'assistant', content: answer || '…' });
      out({ done: true, sources });
    } catch (e) {
      history = history.filter((m) => m !== asked);   // it didn't get an answer; asking again shouldn't send it twice (by itself: a newer question may be last)
      const local = !P.key && /fetch failed/.test(e.message);   // can't connect to a server on this Mac: it isn't running
      out({ fix: e.fix || null, error: ctl.signal.aborted && current !== ctl ? null : local ? `${P.name} isn't running on this device.` : ctl.signal.aborted ? 'That took too long. Try again.' : /fetch failed/.test(e.message) ? `Can't reach ${P.name}. Check your connection.` : e.message, done: true, partial: answer });
    } finally {
      clearTimeout(timer);
      if (current === ctl) current = null;
    }
  }

  /* ---------- email a file: a new message in Mail with it attached; nothing is sent until you press Send ---------- */
  function email(id, shell) {
    const it = item(id);
    if (!it || !fs.existsSync(it.path)) return false;
    if (test.mail) test.mail(it.path, it.name);
    else if (process.platform === 'darwin') {
      const script = `on run argv
        tell application "Mail"
          set m to make new outgoing message with properties {visible:true, subject:item 2 of argv}
          tell m to make new attachment with properties {file name:(POSIX file (item 1 of argv))} at after the last paragraph of content
          activate
        end tell
      end run`;
      execFile('/usr/bin/osascript', ['-e', script, it.path, it.name], { timeout: 15000 }, () => {});
    } else {   // no attaching through mailto: open a message and show the file to drag in
      shell.openExternal('mailto:?subject=' + encodeURIComponent(it.name));
      shell.showItemInFolder(it.path);
    }
    return true;
  }
  function open(id, shell) { const it = item(id); if (it) shell.openPath(it.path); }

  /* ---------- dictation: Apple's on-device speech recognition through a small helper app (tools/dictation) ---------- */
  // the helper is its own app so macOS asks for the microphone and speech recognition in its name; it writes JSON
  // lines ({text, final} or {error}) to a file we read as it grows, and stops when the stop file appears
  const helper = test.helper || path.join(appRoot.replace('app.asar', 'app.asar.unpacked'), 'assets', 'dictation', 'Capybara Dictation.app');
  const dictOut = path.join(os.tmpdir(), 'capybara-dictation.jsonl'), dictStop = path.join(os.tmpdir(), 'capybara-dictation.stop');
  let dict = null;
  const canDictate = () => process.platform === 'darwin' && fs.existsSync(helper);
  function dictate(on, emit) {
    if (!on) { if (dict) fs.writeFileSync(dictStop, ''); return true; }
    if (!canDictate()) return false;
    if (dict) return true;
    fs.writeFileSync(dictOut, ''); try { fs.unlinkSync(dictStop); } catch (e) { /* none */ }
    let pos = 0, rest = '';
    const end = (m) => { if (!dict) return; clearInterval(dict.poll); clearTimeout(dict.limit); dict = null; if (m) emit(m); };
    dict = {
      poll: setInterval(() => {
        let s = '';
        try { const b = fs.readFileSync(dictOut); s = b.subarray(pos).toString('utf8'); pos = b.length; } catch (e) { return; }
        rest += s;
        const lines = rest.split('\n'); rest = lines.pop();
        for (const l of lines) {
          let m; try { m = JSON.parse(l); } catch (e) { continue; }
          if (m.error) return end({ error: m.error, done: true });
          emit({ text: String(m.text || ''), final: !!m.final });
          if (m.final) return end({ done: true });
        }
      }, 120),
      limit: setTimeout(() => end({ done: true }), 75000),   // the helper stops itself at 60 s; this is the backstop
    };
    execFile('/usr/bin/open', ['-n', '-g', '-a', helper, '--stdout', dictOut, '--args', '--stop', dictStop], { timeout: 10000 }, (err) => { if (err) end({ error: 'Dictation couldn\'t start.', done: true }); });
    return true;
  }

  return { PROVIDERS, ready, setKey, hasKey: (p) => !!getKey(p), listModels, nameOf, ask, stop, reset, drop, remove, shelf: async () => { await makeThumbs(); return shelfView(); }, email, open, dictate, canDictate };
}

module.exports = { create, PROVIDERS };
