// The Ask tab in the real app, used the way a person would: first setup, a wrong key, a provider with 26 models,
// long Markdown answers, typing while an answer streams, many files on the shelf, dictation, other providers.
// Every screen is checked against layout rules (no native popups, nothing overlapping, clipped or scrolling).
//   npx electron test/island-ask.js [screenshot dir]
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-ask-e2e-'));
const out = process.argv.length > 2 && !process.argv.at(-1).endsWith('.js') ? path.resolve(process.argv.at(-1)) : null;
if (out) { fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true }); }
process.env.CAPY_USER_DATA = path.join(dir, 'data');
process.env.CAPY_CLAUDE_SETTINGS = path.join(dir, 'claude.json');
process.env.CAPY_AGENT_PORT = '47914';
process.env.CAPY_ANTHROPIC_URL = 'http://127.0.0.1:47932';
process.env.CAPY_OPENAI_URL = 'http://127.0.0.1:47932/openai';
process.env.CAPY_OLLAMA_URL = 'http://127.0.0.1:47932/ollama';
process.env.CAPY_LMSTUDIO_URL = 'http://127.0.0.1:9';          // nothing listens there: "isn't running"
process.env.CAPY_TEST_MAIL_LOG = path.join(dir, 'mail.log');
fs.mkdirSync(process.env.CAPY_USER_DATA);
const settingsFile = path.join(process.env.CAPY_USER_DATA, 'settings.json');
fs.writeFileSync(settingsFile, JSON.stringify({ firstRun: false, islandAway: 0, islandAutoClose: 0, name: 'Tester' }));

// a stand-in dictation helper: says "what is a" while listening, the full sentence once stopped
const helper = path.join(dir, 'Fake Dictation.app'), exe = path.join(helper, 'Contents', 'MacOS', 'fake');
fs.mkdirSync(path.dirname(exe), { recursive: true });
fs.writeFileSync(path.join(helper, 'Contents', 'Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>fake</string><key>CFBundleIdentifier</key><string>test.capy.fakedictation2</string><key>LSUIElement</key><true/></dict></plist>');
fs.writeFileSync(exe, '#!/bin/sh\necho \'{"text":"what is a","final":false}\'\nwhile [ ! -f "$2" ]; do sleep 0.1; done\necho \'{"text":"what is a capybara","final":true}\'\n', { mode: 0o755 });
process.env.CAPY_DICTATION_APP = helper;

/* ---------- the stand-in APIs ---------- */
const CLAUDE_MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5'], ['claude-haiku-5-5', 'Claude Haiku 5.5'],
  ['claude-opus-4-1-20250805', 'Claude Opus 4.1'], ['claude-opus-4-20250514', 'Claude Opus 4'], ['claude-sonnet-4-5-20250929', 'Claude Sonnet 4.5'],
  ['claude-sonnet-4-20250514', 'Claude Sonnet 4'], ['claude-3-7-sonnet-20250219', 'Claude Sonnet 3.7'], ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'],
  ['claude-3-5-haiku-20241022', 'Claude Haiku 3.5'], ['claude-3-haiku-20240307', 'Claude Haiku 3'],
  ...Array.from({ length: 15 }, (_, i) => [`claude-test-variant-${i + 1}-with-a-rather-long-identifier`, `Claude Test Variant ${i + 1}`]),
].map(([id, display_name]) => ({ id, display_name }));
const LONG_MD = `## Capybaras in short

Capybaras are the **largest rodents alive**. They live in groups near water across South America and graze on grasses.

- They are *semi-aquatic* and can stay under water for five minutes.
- Their eyes, ears and nose sit high on the head, like a hippo's.
- Groups usually hold 10 to 20 animals, with one dominant male.
- They eat their own morning droppings to digest grass twice.

1. Weight: 35 to 66 kg.
2. Length: about 1.2 m.
3. Lifespan: 8 to 10 years in the wild.

To see one in code: \`capybara.sit()\` returns calm.

\`\`\`
while (true) { capybara.relax(); }
\`\`\`

Read more on [Wikipedia](https://en.wikipedia.org/wiki/Capybara). Other animals often sit on them, and they let it happen. The end of the answer is here: LAST-WORDS.`;
const requests = [];
const sse = (res, events, delay = 0) => new Promise(async (done) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) { if (res.destroyed) break; res.write(`data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`); if (delay) await new Promise((r) => setTimeout(r, delay)); }
  res.end(); done();
});
const claudeText = (t) => t.split(/(?<= )/).map((w) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: w } }));
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const j = body ? JSON.parse(body) : {};
    requests.push({ url: req.url, key: req.headers['x-api-key'], auth: req.headers.authorization, body: j });
    if (req.url.startsWith('/v1/models')) return res.end(JSON.stringify({ data: CLAUDE_MODELS }));
    if (req.url === '/openai/models') return res.end(JSON.stringify({ data: ['text-embedding-3-small', 'gpt-test-1', 'whisper-1', 'dall-e-3', 'tts-1', 'gpt-test-mini'].map((id) => ({ id })) }));
    if (req.url === '/ollama/models') return res.end(JSON.stringify({ data: [{ id: 'nomic-embed-text' }, { id: 'llama-test:8b' }] }));
    if (req.url.endsWith('/chat/completions')) return sse(res, [...'Local answer here.'.split(/(?<= )/).map((w) => ({ choices: [{ delta: { content: w } }] })), '[DONE]']);
    if (req.url === '/v1/messages') {
      if (req.headers['x-api-key'] !== 'sk-test-good') { res.writeHead(401); return res.end(JSON.stringify({ error: { message: 'invalid x-api-key' } })); }
      const last = j.messages.at(-1).content.at(-1).text;
      const web = j.tools ? [{ type: 'content_block_start', content_block: { type: 'server_tool_use' } }, { type: 'content_block_start', content_block: { type: 'web_search_tool_result', content: [
        { url: 'https://en.wikipedia.org/wiki/Capybara', title: 'Capybara - Wikipedia, the free encyclopedia' }, { url: 'https://example.org/capy', title: 'Capybara facts' }] } }] : [];
      if (/long/.test(last)) return sse(res, [...web, ...claudeText(LONG_MD)]);
      if (/slow/.test(last)) return sse(res, claudeText('Word '.repeat(60) + 'done.'), 50);
      if (/file/.test(last)) return sse(res, claudeText('The note says to buy carrots.'));
      return sse(res, [...web, ...claudeText('Capybaras are very calm.')]);
    }
    res.writeHead(404); res.end('{}');
  });
}).listen(47932, '127.0.0.1');
require('../main.js');

/* ---------- driving the island ---------- */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(60)) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } }
  throw new Error('timed out: ' + what + (last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''));
}
const isl = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Capybara island');
const js = (c) => isl().webContents.executeJavaScript(c);
const press = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b || b.disabled) return false;
  b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); b.click(); return true; })()`);
const click = async (sel) => { await until(() => press(sel), 'button ' + sel); await wait(90); };
const type = async (sel, t) => { await until(() => js(`!!document.querySelector(${JSON.stringify(sel)})`), 'field ' + sel); await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(t)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(60); };
const key = (sel, k) => js(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
const txt = (sel) => js(`(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ''`);
const all = () => js("document.getElementById('isl').innerText");
const count = (sel) => js(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const state = () => js('window.__islandState()');
const saved = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
const lastReq = (u) => requests.filter((r) => r.url.endsWith(u)).at(-1);

const { LINT } = require('./layout-lint.js');
const screens = [];
async function check(name) {
  await wait(620);   // let the entrance and resize animations finish
  const bad = await js(LINT);
  assert.deepEqual(bad, [], `${name}: ${bad.join('; ')}`);
  screens.push(name);
  if (out) {
    const r = await js("(() => { const b = document.getElementById('isl').getBoundingClientRect(); return { x: Math.floor(b.left), width: Math.ceil(b.width), height: Math.ceil(b.bottom) + 2 }; })()");
    fs.writeFileSync(path.join(out, String(screens.length).padStart(2, '0') + '-' + name + '.png'), (await isl().webContents.capturePage({ x: r.x, y: 0, width: r.width, height: r.height })).toPNG());
  }
}
const newChat = async () => { if (await js("!!document.getElementById('ask-new')")) await click('#ask-new'); };
const openAsk = async () => { isl().webContents.send('island-open', { tab: 'ask' }); await until(async () => (await state()).page === 'ask' && (await state()).view === 'open', 'Ask open'); await wait(200); };
// is the given text inside the visible page of the answer
const onPage = (needle) => js(`(() => { const box = document.getElementById('ask-pages').getBoundingClientRect(), w = document.createTreeWalker(document.getElementById('ask-flow'), NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i < 0) continue; const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + ${needle.length});
    const r = rg.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1; } return false; })()`);

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const done = [];
  try {
    await until(() => isl(), 'island window');
    await wait(1200);
    await js('window.__syntheticOnly = true; window.__keepOpenOnBlur = true');

    /* 1. first visit: set up, with a wrong key first */
    await openAsk();
    await until(() => js("!!document.getElementById('ask-key')"), 'setup');
    assert.match(await all(), /Set up Ask/);
    assert.equal(await count('.prov'), 6);
    assert.match(await txt('#ask-p-anthropic'), /Needs a key/);
    assert.match(await txt('#ask-p-ollama'), /On this device/);
    assert.equal(await js("document.getElementById('ask-model-pick').disabled"), true, 'no model choice before a key');
    await check('setup-first');
    await click('#ask-key-save');
    await until(async () => /Paste the key first/.test(await all()), 'empty key refused');
    await type('#ask-key', 'sk-test-bad');
    await key('#ask-key', 'Enter');
    await until(() => js("!!document.getElementById('askInput')"), 'chat after saving a key');
    assert(!fs.readFileSync(path.join(process.env.CAPY_USER_DATA, 'ask-keys.json'), 'utf8').includes('sk-test'), 'key stored encrypted');
    assert(!JSON.stringify(saved()).includes('sk-test'), 'key not in settings');
    assert(!(await js('document.documentElement.outerHTML')).includes('sk-test'), 'key gone from the island');
    await until(async () => /Opus 5\.5/.test(await txt('#ask-model-btn')), 'default model named Opus 5.5');
    await check('chat-hello');
    await type('#askInput', 'hello');
    await key('#askInput', 'Enter');
    await until(async () => /refused the API key/.test(await txt('#ask-flow')), 'refused key said plainly');
    assert.equal(await txt('#ask-fix'), 'Check the key');
    await check('error-key');
    await click('#ask-fix');
    await until(() => js("!!document.getElementById('ask-key')"), 'the fix opens the key field');
    await type('#ask-key', 'sk-test-good');
    await click('#ask-key-save');
    await until(() => js("!!document.getElementById('ask-key-replace')"), 'saved key shows Replace / Remove, not a filled field');
    assert.match(await txt('#ask-p-anthropic'), /Key saved/);
    await check('setup-saved');
    done.push('setup and a wrong key');

    /* 2. 26 models: pages, find, type your own, choose one */
    await click('#ask-model-pick');
    await until(async () => (await count('.mcell')) === 12, '12 models a page');
    assert.match(await txt('#models-pager'), /1 of 3/);
    assert.match(await all(), /26 models/);
    await check('models-page1');
    await click('#models-pager [data-dir="1"]'); await click('#models-pager [data-dir="1"]');
    await until(async () => /3 of 3/.test(await txt('#models-pager')) && (await count('.mcell')) === 2, 'last page holds the last 2');
    assert.equal(await js("document.querySelector('#models-pager [data-dir=\"1\"]').disabled"), true);
    await check('models-page3');
    await type('#model-filter', 'haiku');
    await until(async () => (await count('.mcell')) === 4, 'four Haiku models');
    assert.equal(await js("[...document.querySelectorAll('.mcell b')].every((b) => /Haiku/.test(b.textContent))"), true);
    assert.equal(await js("document.getElementById('models-pager').hidden"), true, 'one page: no pager');
    await check('models-find');
    await type('#model-filter', 'my-own-model');
    await until(async () => /Use “my-own-model”/.test(await txt('.mcell.custom')), 'type a model that is not listed');
    await type('#model-filter', 'sonnet 4.5');
    await until(async () => (await count('.mcell')) === 1 && /Sonnet 4\.5/.test(await txt('.mcell b')), 'find by name, no custom cell for a name');
    await click('.mcell:not(.custom)');
    await until(() => saved().askModel === 'claude-sonnet-4-5-20250929', 'model saved by id');
    assert.match(await txt('#ask-model-pick'), /Claude Sonnet 4\.5/);
    await click('#ask-back');
    await until(async () => /Sonnet 4\.5/.test(await txt('#ask-model-btn')), 'chat names the model');
    done.push('26 models in pages, find, custom, choose');

    /* 3. a long Markdown answer turns pages; the end is reachable */
    await newChat();
    await type('#askInput', 'a long answer please');
    await click('#ask-send');
    await until(async () => (await state()).chat.busy === false && /LAST-WORDS/.test(await txt('#ask-flow')), 'long answer');
    assert.equal(lastReq('/v1/messages').body.model, 'claude-sonnet-4-5-20250929');
    assert(await count('#ask-flow li') >= 7, 'lists are lists');
    assert(await count('#ask-flow b') >= 1 && await count('#ask-flow code') >= 1 && await count('#ask-flow pre') === 1 && await count('#ask-flow .mdlink') === 1, 'bold, code, a code block and a link');
    assert(!(await txt('#ask-flow')).includes('**'), 'no raw Markdown');
    const st = await state();
    assert(st.ansPages >= 2, 'more than one page: ' + st.ansPages);
    assert.match(await txt('#ask-pager'), new RegExp(`1 of ${st.ansPages}`));
    assert.equal(await onPage('largest rodents'), true, 'page 1 shows the start');
    assert.equal(await onPage('LAST-WORDS'), false, 'the end is on a later page');
    assert.equal(await count('.src'), 2, 'both web sources');
    await check('answer-long-p1');
    for (let i = 1; i < st.ansPages; i++) { await click('#ask-pager [data-dir="1"]'); await wait(380); await check('answer-long-p' + (i + 1)); }
    assert.equal(await onPage('LAST-WORDS'), true, 'the last page shows the end');
    assert.equal(await onPage('largest rodents'), false);
    assert.equal(await js("document.querySelector('#ask-pager [data-dir=\"1\"]').disabled"), true);
    done.push(`long answer in ${st.ansPages} pages`);

    /* 4. typing while an answer streams: the field, the caret and the chewing capybara survive */
    await newChat();
    await type('#askInput', 'slow one');
    await click('#ask-send');
    await until(async () => (await txt('#ask-flow')).includes('Word Word'), 'streaming');
    await js("document.querySelector('.talker').__mark = 1");
    assert.equal(await js("document.querySelector('.talker').classList.contains('talking')"), true, 'he talks while it streams');
    await type('#askInput', 'next question');
    await js("document.getElementById('askInput').setSelectionRange(4, 4)");
    await wait(700);
    assert.equal(await js("document.querySelector('.talker').__mark"), 1, 'streaming does not redraw the whole island');
    assert.equal(await js("document.getElementById('askInput').value"), 'next question');
    assert.equal(await js("document.activeElement.id + ':' + document.activeElement.selectionStart"), 'askInput:4');
    await check('streaming');
    await click('#ask-stop');
    await until(async () => (await state()).chat.busy === false, 'stopped');
    assert.equal((await state()).chat.error, '', 'stopping is not an error');
    assert.equal(await js("document.querySelector('.talker').classList.contains('talking')"), false);
    done.push('typing while streaming, stop');

    /* 5. a half-typed question survives closing the island */
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await until(async () => (await state()).view === 'closed', 'closed');
    await openAsk();
    assert.equal(await js("document.getElementById('askInput').value"), 'next question', 'draft kept');
    done.push('draft kept');

    /* 6. files: nine dropped at once, long names, pictures; pages; email, remove, ask about one */
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKUlEQVR42mP8z8Dwn4EIwDiqcFQh3RUyMjIy/P//n4FUhYxEGzCqEJ8CAEaYD/HvE7nFAAAAAElFTkSuQmCC', 'base64');
    const files = [];
    const mk = (n, c) => { const f = path.join(dir, n); fs.writeFileSync(f, c); files.push(f); return f; };
    mk('shopping-list.txt', 'buy carrots');
    mk('a-really-long-file-name-for-the-quarterly-capybara-report-final-v3-really-final.txt', 'q3');
    mk('photo.png', png);
    for (let i = 1; i <= 6; i++) mk(`notes-${i}.md`, '# note ' + i);
    await js(`window.__dropPaths(${JSON.stringify(files)})`);
    await until(async () => (await state()).dropping === 'eating', 'eating');
    await check('drop-eating');
    await until(async () => (await state()).dropping === 'done', 'eaten');
    assert.match(await all(), /shopping-list\.txt and 8 more are on the shelf/);
    await check('drop-done');
    await click('#drop-ok');
    await newChat();
    await until(async () => /Shelf, 9 files/.test(await txt('#open-shelf')), 'the shelf peeks from the empty chat');
    await check('chat-hello-shelf');
    await click('#open-shelf');
    await until(async () => (await count('.tile')) === 6, 'six files a page');
    assert.match(await txt('#shelf-pager'), /1 of 2/);
    assert.match(await all(), /Choose a file/);
    await check('shelf-p1');
    await click('#shelf-pager [data-dir="1"]');
    await until(async () => (await count('.tile')) === 3, 'page 2 has the rest');
    assert.equal(await js("!![...document.querySelectorAll('.tile')].find((t) => t.title === 'photo.png').querySelector('img')"), true, 'the picture shows as its Quick Look thumbnail');
    await check('shelf-p2');
    const longTile = await js("[...document.querySelectorAll('.tile')].find((t) => /quarterly/.test(t.title)).id");
    await click('#' + longTile);
    await until(() => js("!!document.getElementById('tile-email')"), 'actions for the chosen file');
    await check('shelf-selected');
    await click('#tile-email');
    await until(() => fs.existsSync(process.env.CAPY_TEST_MAIL_LOG) && /quarterly/.test(fs.readFileSync(process.env.CAPY_TEST_MAIL_LOG, 'utf8')), 'email gets that file');
    assert.equal(await js("!!document.getElementById('tile-remove')"), true, 'still chosen after emailing');
    await click('#tile-remove');
    await until(async () => /8 files/.test(await all()), 'removed');
    const shopTile = await js("[...document.querySelectorAll('.tile')].find((t) => t.title === 'shopping-list.txt').id");
    await click('#' + shopTile);
    await click('#tile-ask');
    await until(async () => /shopping-list/.test(await txt('.attached')), 'attached in the field');
    await check('chat-attached');
    await type('#askInput', 'what does this file say?');
    await click('#ask-send');
    await until(async () => (await txt('#ask-flow')) === 'The note says to buy carrots.', 'answer about the file');
    assert.match(lastReq('/v1/messages').body.messages.at(-1).content[0].text, /File shopping-list\.txt:\n\nbuy carrots/);
    assert.match(await txt('.askq'), /shopping-list\.txt·what does this file say\?/, 'the file and the question above the answer');
    await check('answer-file');
    // a folder can't be eaten
    await js(`window.__dropPaths([${JSON.stringify(dir)}])`);
    await until(async () => /couldn't eat that/.test(await all()), 'folder refused');
    await check('drop-folder');
    await click('#drop-ok');
    done.push('nine files, pages, thumbnail, email, remove, ask about one');

    /* 7. a real drag over the window shows the drop card; leaving puts it away */
    await js("(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt')); document.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true })); })()");
    await until(async () => (await state()).dropping === 'hover', 'drop card on drag');
    await check('drop-hover');
    // a redraw under the pointer fires dragleave mid-drag: the card stays while the drag keeps moving over the window
    await js("(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt')); document.dispatchEvent(new DragEvent('dragleave', { dataTransfer: dt, bubbles: true })); window.__dragging = setInterval(() => document.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })), 80); })()");
    await wait(900);
    assert.equal((await state()).dropping, 'hover', 'still there while the drag moves over it');
    // stops moving over it: it has left
    await js("(() => { clearInterval(window.__dragging); const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt')); document.dispatchEvent(new DragEvent('dragleave', { dataTransfer: dt, bubbles: true })); })()");
    await until(async () => (await state()).dropping === null, 'left: card gone');
    // and the press ending puts the card away too
    await js("(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt')); document.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true })); })()");
    await until(async () => (await state()).dropping === 'hover', 'drop card again');
    isl().webContents.send('island-drag', false);
    await until(async () => (await state()).dropping === null, 'drag ended: card gone');
    // the hardware notch always takes the mouse (no permission needed), nothing beside or below it does
    { const ib = isl().getBounds(), mid = ib.x + ib.width / 2;
      assert.equal(global.__capyIsland.onTheNotch({ x: mid, y: ib.y + 5 }), true, 'on the notch');
      assert.equal(global.__capyIsland.onTheNotch({ x: mid + 200, y: ib.y + 5 }), false, 'beside it');
      assert.equal(global.__capyIsland.onTheNotch({ x: mid, y: ib.y + 80 }), false, 'below it'); }
    const b = isl().getBounds(), cx = b.x + b.width / 2;
    assert.equal(global.__capyIsland.over({ x: cx, y: b.y + 4 }), true, 'a press at the notch counts');
    assert.equal(global.__capyIsland.over({ x: cx + 400, y: b.y + 4 }), false, 'far to the side does not');
    assert.equal(global.__capyIsland.over({ x: cx, y: b.y + 200 }), false, 'below the notch does not');
    done.push('drag over the notch');

    /* 8. dictation fills the field */
    await openAsk();
    await newChat();
    await type('#askInput', '');
    await click('#ask-mic');
    await until(async () => (await state()).listening && /what is a$/.test(await js("document.getElementById('askInput').value")), 'words appear while listening');
    assert.equal(await js("document.querySelector('.askfield').classList.contains('rec')"), true);
    await check('dictating');
    await click('#ask-mic');
    await until(async () => !(await state()).listening && (await js("document.getElementById('askInput').value")) === 'what is a capybara', 'the final words land in the field');
    done.push('dictation');

    /* 9. other providers: OpenAI picks a chat model by itself, Ollama needs no key, LM Studio not running */
    await click('#ask-model-btn');
    await click('#ask-p-openai');
    await until(() => saved().askProvider === 'openai' && saved().askModel === '', 'OpenAI chosen');
    assert.equal((await state()).chat.q, '', 'a new provider starts a new conversation');
    await until(() => js("!!document.getElementById('ask-key')"), 'OpenAI asks for its key');
    await type('#ask-key', 'sk-test-openai');
    await click('#ask-key-save');
    await until(() => js("!!document.getElementById('ask-key-replace')"), 'OpenAI key saved');
    await click('#ask-model-pick');
    await until(async () => (await count('.mcell')) === 2, 'only chat models');
    assert.deepEqual(await js("[...document.querySelectorAll('.mcell b')].map((b) => b.textContent)"), ['gpt-test-1', 'gpt-test-mini']);
    await click('#models-back'); await click('#ask-back');
    await newChat();
    await type('#askInput', 'hi there');
    await click('#ask-send');
    await until(async () => (await txt('#ask-flow')) === 'Local answer here.', 'OpenAI answer');
    assert.equal(lastReq('/openai/chat/completions').body.model, 'gpt-test-1', 'the first chat model when none is chosen');
    assert.equal(lastReq('/openai/chat/completions').auth, 'Bearer sk-test-openai');
    await click('#ask-model-btn');
    await click('#ask-p-ollama');
    await until(async () => !(await js("!!document.getElementById('ask-key')")) && !(await js("!!document.getElementById('ask-key-replace')")), 'no key for Ollama');
    await check('setup-ollama');
    await click('#ask-back');
    await newChat();
    await type('#askInput', 'hi');
    await click('#ask-send');
    await until(async () => (await txt('#ask-flow')) === 'Local answer here.', 'Ollama answer');
    assert.equal(lastReq('/ollama/chat/completions').body.model, 'llama-test:8b', 'embedding model skipped');
    assert.equal(lastReq('/ollama/chat/completions').auth, undefined);
    await click('#ask-model-btn');
    await click('#ask-p-lmstudio');
    await click('#ask-back');
    await newChat();
    await type('#askInput', 'hi');
    await click('#ask-send');
    await until(async () => /LM Studio isn't running/.test(await txt('#ask-flow')), 'not running, said plainly');
    await check('error-local');
    done.push('OpenAI, Ollama, LM Studio');

    /* 10. removing the key sends you back to setup */
    await click('#ask-model-btn');
    await click('#ask-p-anthropic');
    await click('#ask-key-remove');
    await until(async () => /Needs a key/.test(await txt('#ask-p-anthropic')), 'key removed');
    assert.equal(await js("!!document.getElementById('ask-back')"), false, 'no way back to a chat that cannot answer');
    done.push('remove key');

    console.log(`PASS island ask: ${done.join(', ')}; ${screens.length} screens checked`);
  } catch (e) {
    console.log('FAIL ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 5).join('\n'));
    if (out) { try { const img = await isl().webContents.capturePage(); fs.writeFileSync(path.join(out, 'zz-failure.png'), img.toPNG()); } catch (x) { /* no window */ } }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(0);
});
