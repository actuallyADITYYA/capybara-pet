// ask.js: keys, streaming from Claude and an OpenAI-style server, files, the shelf, dictation plumbing. node test/ask.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const Ask = require('../ask.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-ask-'));
const fakeStorage = {   // stands in for Electron's safeStorage: anything but the plain key on disk
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString(),
};
const seen = [];
const sse = (res, events) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`); res.end(); };
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const j = body ? JSON.parse(body) : null;
    seen.push({ url: req.url, headers: req.headers, body: j });
    if (req.url === '/v1/models?limit=100') return res.end(JSON.stringify({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }, { id: 'claude-haiku-5-5' }] }));
    if (req.url === '/v1/messages') {
      if (req.headers['x-api-key'] !== 'sk-test-good') { res.writeHead(401); return res.end(JSON.stringify({ error: { message: 'invalid x-api-key' } })); }
      return sse(res, [
        { type: 'message_start' },
        ...(j.tools ? [{ type: 'content_block_start', content_block: { type: 'server_tool_use' } },
          { type: 'content_block_start', content_block: { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://a.example/x', title: 'A' }, { type: 'web_search_result', url: 'https://b.example/y', title: 'B' }] } }] : []),
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Capybaras are ' } },
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'very calm.' } },
        { type: 'message_stop' },
      ]);
    }
    if (req.url === '/oai/chat/completions') return sse(res, [{ choices: [{ delta: { content: 'Local ' } }] }, { choices: [{ delta: { content: 'answer' } }] }, '[DONE]'].map((x) => x));
    if (req.url === '/oai/models') return res.end(JSON.stringify({ data: [{ id: 'nomic-embed-text' }, { id: 'llama9' }, { id: 'whisper-1' }] }));
    res.writeHead(404); res.end('{}');
  });
});

(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port, url = `http://127.0.0.1:${port}`;
  const events = [];
  const thumbed = [];
  const thumbnail = async (p) => { thumbed.push(path.basename(p)); return 'data:image/png;base64,AAAA'; };
  const A = Ask.create({ userData: dir, safeStorage: fakeStorage, appRoot: dir, thumbnail, send: (m) => events.push(m), test: { anthropic: url, bases: { ollama: url + '/oai' } } });
  const run = async (q) => { events.length = 0; await A.ask({ provider: 'anthropic', model: 'claude-opus-5-5', ...q }); return events; };
  const answer = (ev) => ev.filter((e) => e.delta).map((e) => e.delta).join('');

  // keys
  assert.equal(A.ready('anthropic'), false);
  assert.equal(A.ready('ollama'), true, 'local models need no key');
  assert.equal(A.setKey('anthropic', 'has space'), false);
  assert.equal(A.setKey('ollama', 'x'), false, 'no key for a local model');
  assert.equal(A.setKey('anthropic', 'sk-test-bad'), true);
  assert.equal(A.hasKey('anthropic'), true);
  assert(!fs.readFileSync(path.join(dir, 'ask-keys.json'), 'utf8').includes('sk-test'), 'the key is never on disk in the clear');
  let ev = await run({ id: 'k', text: 'hi' });
  assert.match(ev.at(-1).error, /refused the API key/);
  assert.equal(ev.at(-1).fix, 'key', 'a refused key says how to fix it');
  A.setKey('anthropic', 'sk-test-good');

  // Claude: streamed text, web search status and sources, the request we send
  ev = await run({ id: 'a1', text: 'Tell me about capybaras', web: true });
  assert.equal(answer(ev), 'Capybaras are very calm.');
  assert(ev.some((e) => e.status === 'Searching the web…'));
  assert.deepEqual(ev.at(-1).sources.map((s) => s.url), ['https://a.example/x', 'https://b.example/y']);
  assert(ev.every((e) => e.id === 'a1'));
  let req = seen.filter((x) => x.url === '/v1/messages').at(-1);
  assert.equal(req.headers['anthropic-version'], '2023-06-01');
  assert.equal(req.body.model, 'claude-opus-5-5');
  assert.equal(req.body.stream, true);
  assert.equal(req.body.tools[0].type, 'web_search_20250305');
  assert.match(req.body.system, /cannot scroll/);
  // a follow-up carries the conversation; without web search there's no tool
  ev = await run({ id: 'a2', text: 'And their size?' });
  req = seen.filter((x) => x.url === '/v1/messages').at(-1);
  assert.deepEqual(req.body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(req.body.messages[1].content, 'Capybaras are very calm.');
  assert.equal(req.body.tools, undefined);
  assert.equal(A.listModels('anthropic').constructor.name, 'Promise');
  assert.deepEqual(await A.listModels('anthropic'), [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }, { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }], 'the API name, or one made from the id');
  // names made from ids when a provider gives none
  assert.equal(A.nameOf('claude-opus-4-1-20250805'), 'Claude Opus 4.1');
  assert.equal(A.nameOf('claude-sonnet-4-20250514'), 'Claude Sonnet 4');
  assert.equal(A.nameOf('claude-3-5-haiku-20241022'), 'Claude Haiku 3.5');
  assert.equal(A.nameOf('gpt-4o'), 'gpt-4o');
  A.reset();

  // the shelf: files only, newest first, kept across restarts, capped
  const txt = path.join(dir, 'notes.txt'); fs.writeFileSync(txt, 'buy carrots');
  const png = path.join(dir, 'pic.png'); fs.writeFileSync(png, Buffer.from('89504e470d0a1a0a', 'hex'));
  const pdf = path.join(dir, 'doc.pdf'); fs.writeFileSync(pdf, '%PDF-1.4');
  const bin = path.join(dir, 'blob.bin'); fs.writeFileSync(bin, Buffer.from([1, 0, 2, 0]));
  let r = await A.drop([txt, png, pdf, bin, dir, '/nope/missing']);
  assert.equal(r.added.length, 4, 'a folder and a missing path are skipped');
  assert.deepEqual(r.shelf.map((x) => x.name), ['blob.bin', 'doc.pdf', 'pic.png', 'notes.txt']);
  assert.deepEqual(r.shelf.map((x) => x.kind), ['file', 'pdf', 'image', 'file']);
  assert(!('path' in r.shelf[0]), 'the island never gets paths back');
  // pictures for pictures, PDFs and other files; a text file shows its extension instead of a blank page
  assert.deepEqual(r.shelf.map((x) => !!x.thumb), [true, true, true, false]);
  assert.deepEqual(thumbed.sort(), ['blob.bin', 'doc.pdf', 'pic.png']);
  let sh = await A.shelf();
  const id = (n) => sh.find((x) => x.name === n).id;
  await A.drop([txt]);
  sh = await A.shelf();
  assert.equal(sh[0].name, 'notes.txt', 'dropping again moves it to the front');
  assert.equal(sh.length, 4);
  const B = Ask.create({ userData: dir, safeStorage: fakeStorage, appRoot: dir, send: () => {} });
  assert.equal((await B.shelf()).length, 4, 'the shelf survives a restart');

  // files as content: text, image and PDF for Claude; binary refused; PDF refused elsewhere
  await run({ id: 'f1', text: 'what is this?', file: id('notes.txt') });
  req = seen.filter((x) => x.url === '/v1/messages').at(-1);
  assert.equal(req.body.messages[0].content[0].type, 'text');
  assert.match(req.body.messages[0].content[0].text, /File notes\.txt:\n\nbuy carrots/);
  assert.equal(req.body.messages[0].content[1].text, 'what is this?');
  A.reset();
  await run({ id: 'f2', text: 'describe', file: id('pic.png') });
  req = seen.filter((x) => x.url === '/v1/messages').at(-1);
  assert.deepEqual(req.body.messages[0].content[0].source.media_type, 'image/png');
  A.reset();
  await run({ id: 'f3', text: 'sum up', file: id('doc.pdf') });
  req = seen.filter((x) => x.url === '/v1/messages').at(-1);
  assert.equal(req.body.messages[0].content[0].type, 'document');
  A.reset();
  ev = await run({ id: 'f4', text: 'read', file: id('blob.bin') });
  assert.match(ev.at(-1).error, /Can't read blob\.bin/);
  ev = await run({ id: 'f5', text: 'read', file: 'gone' });
  assert.match(ev.at(-1).error, /no longer on the shelf/);
  ev = await run({ id: 'f6', text: 'read', file: id('doc.pdf'), provider: 'ollama', model: 'llama9' });
  assert.match(ev.at(-1).error, /PDFs needs Claude/);
  assert.deepEqual(A.remove(id('blob.bin')).map((x) => x.name), ['notes.txt', 'doc.pdf', 'pic.png']);

  // an OpenAI-style local server: no key header, system prompt first, streamed
  ev = await run({ id: 'o1', text: 'hello', provider: 'ollama', model: '' });
  assert.equal(answer(ev), 'Local answer');
  req = seen.filter((x) => x.url === '/oai/chat/completions').at(-1);
  assert.equal(req.headers.authorization, undefined);
  assert.equal(req.body.messages[0].role, 'system');
  assert.deepEqual((await A.listModels('ollama')).map((m) => m.id), ['llama9'], 'embedding and voice models left out');
  assert.equal(req.body.model, 'llama9', 'no model chosen: the first chat model answers');
  // switching provider starts a fresh conversation (file blocks are shaped per API)
  await run({ id: 'o2', text: 'again', provider: 'anthropic' });
  req = seen.filter((x) => x.url === '/v1/messages').at(-1);
  assert.equal(req.body.messages.length, 1);
  // a local server that isn't running
  const C = Ask.create({ userData: dir, safeStorage: fakeStorage, appRoot: dir, send: (m) => events.push(m), test: { bases: { lmstudio: 'http://127.0.0.1:9' } } });
  events.length = 0; await C.ask({ id: 'l', text: 'hi', provider: 'lmstudio', model: 'm' });
  assert.match(events.at(-1).error, /LM Studio isn't running/);
  events.length = 0; await C.ask({ id: 'l2', text: 'hi', provider: 'lmstudio', model: '' });
  assert.match(events.at(-1).error, /LM Studio isn't running/, 'no model and nothing listening: not running, not "pick a model"');
  // a file moved away after it was dropped
  const moved = path.join(dir, 'moved.txt'); fs.writeFileSync(moved, 'x');
  const mr = await A.drop([moved]); fs.unlinkSync(moved);
  ev = await run({ id: 'mv', text: 'read', file: mr.added[0] });
  assert.match(ev.at(-1).error, /moved\.txt was moved or deleted/);
  // stopping an answer ends it without an error
  events.length = 0;
  const p = A.ask({ id: 's', text: 'hi', provider: 'anthropic', model: 'claude-opus-5-5' }); A.stop(); await p;
  assert.equal(events.at(-1).done, true); assert.equal(events.at(-1).error, null);

  // the Mail script compiles (it is only run when you choose Email)
  if (process.platform === 'darwin') {
    const src = fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8');
    const script = src.slice(src.indexOf('`on run argv') + 1, src.indexOf('end run`') + 7);
    execFileSync('/usr/bin/osacompile', ['-o', path.join(dir, 'm.scpt'), '-e', script]);
  }

  // dictation: a stand-in helper app prints JSON lines to the file we read; the stop file ends it
  if (process.platform === 'darwin') {
    const app = path.join(dir, 'Fake Dictation.app'), exe = path.join(app, 'Contents', 'MacOS', 'fake');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>fake</string><key>CFBundleIdentifier</key><string>test.capy.fakedictation</string><key>LSUIElement</key><true/></dict></plist>');
    fs.writeFileSync(exe, '#!/bin/sh\necho \'{"text":"hello","final":false}\'\nwhile [ ! -f "$2" ]; do sleep 0.1; done\necho \'{"text":"Hello there.","final":true}\'\n', { mode: 0o755 });
    const D = Ask.create({ userData: dir, safeStorage: fakeStorage, appRoot: dir, send: () => {}, test: { helper: app } });
    assert.equal(D.canDictate(), true);
    const got = [];
    assert.equal(D.dictate(true, (m) => got.push(m)), true);
    for (let i = 0; i < 100 && !got.some((m) => m.text === 'hello'); i++) await new Promise((r) => setTimeout(r, 100));
    assert(got.some((m) => m.text === 'hello' && !m.final), 'partial text arrives while listening');
    D.dictate(false);
    for (let i = 0; i < 100 && !got.some((m) => m.done); i++) await new Promise((r) => setTimeout(r, 100));
    assert(got.some((m) => m.text === 'Hello there.' && m.final), 'the final text arrives after stop');
    assert(got.at(-1).done);
  }

  srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('ask tests OK');
})().catch((e) => { console.error(e); process.exit(1); });
