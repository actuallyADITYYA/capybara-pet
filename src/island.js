(() => {
  'use strict';
  const root = document.getElementById('isl');
  const STATUS = {
    auto: { label: 'Auto' }, available: { label: 'Online', c: '#8fd14f' }, coding: { label: 'Coding', c: '#ff8a3d' },
    focusing: { label: 'Focusing', c: '#b49cff' }, away: { label: 'Away', c: '#8e8e93' },
    invisible: { label: 'Appear offline', c: 'rgba(244,243,241,.28)' },
  };
  const OFFLINE = { label: 'Offline', c: 'rgba(244,243,241,.28)' };
  const ACTS = [['wave', 'Wave'], ['poke', 'Poke'], ['snack', 'Snack'], ['hearts', 'Hearts']];
  const FURS = [['#a76c4c', 'Classic brown'], ['#c9a06b', 'Sandy'], ['#6e4a38', 'Dark chocolate'], ['#8f8a80', 'Grey'], ['#d98c6a', 'Peach']];
  const CHEEKS = [['#eca8a8', 'Rose'], ['#f0b0c0', 'Pink'], ['#f5c09a', 'Apricot'], ['#d9a0d0', 'Lilac']];
  const PATTERNS = [['classic', 'Classic'], ['plain', 'Plain'], ['freckles', 'Freckles']];
  const SIZES = [['2', 'Small'], ['3', 'Medium'], ['4', 'Large']];
  // "Settings…" from the menu bar may name an old section
  const SECTION_MAP = { you: 'general', behaviour: 'general', agents: 'claude' };
  const W_OPEN = 680, W_MSG = 420;
  // a friends animation in the island: compact, so it doesn't cover what you're doing
  const MOMENT = { w: 460, h: 170, S: 1.35 };

  let env = { mode: 'notch', notchW: 180, notchH: 32, fullscreen: false, platform: 'darwin' };
  let S = { me: { name: '', fur: '#a76c4c', status: 'available', statusMode: 'auto' }, agents: { sessions: [], pending: [] },
    friends: { enabled: false, connected: false, me: null, friends: [], requests: [], sent: [] }, claude: false, approvals: true };
  let cfg = null;                 // the app's settings (pet.getSettings), edited on the Settings page
  let pomo = null;
  let view = 'closed';            // closed | open | msg
  let page = 'home';               // home | friends | settings
  let userPage = 'home';           // the tab you last chose: the island opens on it again (alerts show over it, then it's back)
  let section = 'look', shown = '';   // the settings pane; shown: which page the last render showed (animate only on a change)
  let fsub = 'chat', friendId = null;   // friends page: chat | more | verify | add
  let autoOpened = false, menu = false, engaged = false, picking = false, custom = null, invited = null;   // invited: a code from an invite link   // custom: the colour being picked
  let msg = null, msgTimer = null;
  let doneUntil = 0, lastStates = {};
  const unread = {};
  const answered = new Set();   // requests clicked here; hidden at once so an old card can never be clicked twice
  const waiting = () => S.agents.pending.filter((p) => !answered.has(p.id));
  const asks = () => (S.agents.questions || []).filter((q) => !answered.has(q.id));
  const alerting = () => waiting().length + asks().length;   // a request or a question: the island stays up for it
  const fullCmd = new Set();    // requests whose long command is shown in full
  let note = { text: '', bad: false }, noteTimer = null;
  let inside = false, hoverTimer = null, leaveTimer = null;
  let openSession = null, openDiff = null;   // a session opened on Home, and one of its diffs
  let peeking = false, peekTimer = null, away = false, lastActivity = Date.now();   // hidden-when-idle peek, away from the computer, auto-close
  let confirming = null, confirmTimer = null;

  /* ---------- little builders ---------- */
  const h = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined) continue;
      if (k === 'style') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) n.style.setProperty(sk, sv); else n.style[sk] = sv; }
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'class') n.className = v;
      else if (k.includes('-') || k === 'role' || k === 'list') n.setAttribute(k, v);
      else n[k] = v;
    }
    n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
    return n;
  };
  // one pixel icon set on an 8-cell grid, drawn at 8 or 16 px so every cell lands on whole pixels
  const ICONS = {
    wave: ['..x.x...', '..x.x.x.', 'x.x.x.x.', 'x.xxxxx.', 'xxxxxxx.', '.xxxxxx.', '..xxxx..', '...xx...'],
    poke: ['...x....', '...x....', '...x....', '...xxxx.', '.x.xxxxx', '.xxxxxxx', '..xxxxx.', '...xxx..'],
    snack: ['.....x.x', '......x.', '....xxx.', '...xxxx.', '..xxxx..', '.xxxx...', 'xxx.....', 'x.......'],
    hearts: ['.xx..xx.', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', '.xxxxxx.', '..xxxx..', '...xx...', '........'],
    plus: ['........', '...xx...', '...xx...', '.xxxxxx.', '.xxxxxx.', '...xx...', '...xx...', '........'],
    minus: ['........', '........', '........', '.xxxxxx.', '.xxxxxx.', '........', '........', '........'],
    x: ['........', '.x....x.', '..x..x..', '...xx...', '...xx...', '..x..x..', '.x....x.', '........'],
    send: ['...x....', '...xx...', 'xxxxxx..', 'xxxxxxx.', 'xxxxxx..', '...xx...', '...x....', '........'],
    check: ['........', '.......x', '......xx', 'x....xx.', 'xx..xx..', '.xxxx...', '..xx....', '........'],
    back: ['....x...', '...x....', '..x.....', '.xxxxxxx', '..x.....', '...x....', '....x...', '........'],
    chev: ['........', '..x.....', '..xx....', '...xx...', '...xx...', '..xx....', '..x.....', '........'],
    down: ['........', '........', '.x....x.', '.xx..xx.', '..xxxx..', '...xx...', '........', '........'],
    auto: ['..xxxx..', '.x..xxx.', 'x...xxxx', 'x...xxxx', 'x...xxxx', 'x...xxxx', '.x..xxx.', '..xxxx..'],
    home: ['...xx...', '..xxxx..', '.xxxxxx.', 'xxxxxxxx', '.xx..xx.', '.xx..xx.', '.xxxxxx.', '........'],
    term: ['xxxxxxxx', 'x......x', 'x.x....x', 'x..x...x', 'x.x....x', 'x...xx.x', 'x......x', 'xxxxxxxx'],
    friends: ['........', '.xx..xx.', '.xx..xx.', '........', 'xxxx.xxx', 'xxxx.xxx', 'xxxx.xxx', '........'],
    bell: ['...xx...', '..xxxx..', '.xxxxxx.', '.xxxxxx.', '.xxxxxx.', 'xxxxxxxx', '........', '...xx...'],
    timer: ['..xxx...', '...x....', '.xxxxx..', 'x.....x.', 'x..x..x.', 'x..xx.x.', 'x.....x.', '.xxxxx..'],
    spark: ['...x....', '.x.x.x..', '..xxx...', 'xxxxxxx.', '..xxx...', '.x.x.x..', '...x....', '........'],
    island: ['xxxxxxxx', 'x.xxxx.x', 'x......x', 'x......x', 'x......x', 'x......x', 'xxxxxxxx', '........'],
    sliders: ['.x......', 'xxxxxxxx', '.x......', '........', '.....x..', 'xxxxxxxx', '.....x..', '........'],
    lock: ['..xxxx..', '.x....x.', '.x....x.', 'xxxxxxxx', 'xxx..xxx', 'xxx..xxx', 'xxxxxxxx', '........'],
    gauge: ['........', '......xx', '......xx', '...xx.xx', '...xx.xx', 'xx.xx.xx', 'xx.xx.xx', '........'],
    mic: ['...xx...', '..xxxx..', '..xxxx..', '..xxxx..', 'x.xxxx.x', '.x....x.', '..xxxx..', '...xx...'],
    mail: ['........', 'xxxxxxxx', 'xx....xx', 'x.x..x.x', 'x..xx..x', 'x......x', 'xxxxxxxx', '........'],
    globe: ['..xxxx..', '.x.xx.x.', 'xxxxxxxx', 'x..xx..x', 'xxxxxxxx', '.x.xx.x.', '..xxxx..', '........'],
    file: ['xxxx....', 'x..xx...', 'x...xx..', 'x....x..', 'x....x..', 'x....x..', 'xxxxxx..', '........'],
    note: ['...xxxxx', '...x...x', '...x...x', '...x...x', '.xxx.xxx', 'xxxxxxxx', '.xx..xx.', '........'],
    play: ['..x.....', '..xx....', '..xxx...', '..xxxx..', '..xxx...', '..xx....', '..x.....', '........'],
    pause: ['........', '.xx..xx.', '.xx..xx.', '.xx..xx.', '.xx..xx.', '.xx..xx.', '.xx..xx.', '........'],
    next: ['........', 'x..x..x.', 'xx.xx.x.', 'xxxxxxx.', 'xx.xx.x.', 'x..x..x.', '........', '........'],
    prev: ['........', '.x..x..x', '.x.xx.xx', '.xxxxxxx', '.x.xx.xx', '.x..x..x', '........', '........'],
    rew: ['........', '...x...x', '..xx..xx', '.xxx.xxx', '..xx..xx', '...x...x', '........', '........'],
    fwd: ['........', 'x...x...', 'xx..xx..', 'xxx.xxx.', 'xx..xx..', 'x...x...', '........', '........'],
    shuffle: ['......x.', 'xx...xxx', '..x.x.x.', '...x....', '..x.x.x.', 'xx...xxx', '......x.', '........'],
    repeat: ['....x...', '.xxxxx..', 'x...x...', 'x......x', 'x......x', '...x...x', '..xxxxx.', '...x....'],
    vol: ['....x...', '...xx...', 'xxxxx.x.', 'xxxxx..x', 'xxxxx.x.', '...xx...', '....x...', '........'],
    up: ['...xx...', '..xxxx..', '.xxxxxx.', 'xx.xx.xx', '...xx...', '...xx...', '...xx...', '........'],
    stop: ['........', '.xxxxxx.', '.xxxxxx.', '.xxxxxx.', '.xxxxxx.', '.xxxxxx.', '.xxxxxx.', '........'],
    dots: ['........', '........', '........', 'xx.xx.xx', 'xx.xx.xx', '........', '........', '........'],
    haha: ['..xxxx..', '.x....x.', 'x.x..x.x', 'x......x', 'x.xxxx.x', 'x..xx..x', '.x....x.', '..xxxx..'],
    wow: ['..xxxx..', '.x....x.', 'x.x..x.x', 'x......x', 'x..xx..x', 'x.x..x.x', '.x.xx.x.', '..xxxx..'],
    copy: ['xxxxx...', 'x...x...', 'x..xxxxx', 'x..x...x', 'xxxx...x', '...x...x', '...xxxxx', '........'],
  };
  const NS = 'http://www.w3.org/2000/svg';
  function icon(name, size = 16, color = 'currentColor') {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 8 8'); s.setAttribute('shape-rendering', 'crispEdges');
    s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ico');
    ICONS[name].forEach((row, y) => [...row].forEach((c, x) => {
      if (c !== 'x') return;
      const r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', 1); r.setAttribute('height', 1); r.setAttribute('fill', color);
      s.append(r);
    }));
    return s;
  }
  const dot = (c, s = 7, cls = '') => h('i', { class: 'dot ' + cls, style: { background: c, width: s + 'px', height: s + 'px' } });

  // the head: the sprite's own pixels, cut at the neck, cropped tight. px: CSS pixels per art cell (an art cell is 2 sprite px)
  const headCache = new Map();
  function headBox(fur, pose, look) {
    const key = fur + JSON.stringify(pose || {}) + JSON.stringify(look || {});
    if (headCache.has(key)) return headCache.get(key);
    const G = Sprite.G, src = document.createElement('canvas'); src.width = src.height = G;
    const off = document.createElement('canvas'); off.width = off.height = G;
    Sprite.renderFrame(src.getContext('2d'), off, 1, Object.assign(Sprite.defaultPose(), pose || {}),
      { furColor: fur || '#a76c4c', blushColor: (look && look.blush) || '#eca8a8', pattern: (look && look.pattern) || 'classic', accessory: (look && look.acc) || 'carrot' });
    const ctx = src.getContext('2d'), img = ctx.getImageData(0, 0, G, G), d = img.data, CUT = 64;
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const i = (y * G + x) * 4;
      if (y >= CUT + 2) d[i + 3] = 0;
      else if (y >= CUT && d[i + 3] > 0) { d[i] = 23; d[i + 1] = 17; d[i + 2] = 15; }
    }
    ctx.putImageData(img, 0, 0);
    let x0 = G, y0 = G, x1 = 0, y1 = 0;
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) if (d[(y * G + x) * 4 + 3] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const box = { src, x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    if (headCache.size > 80) headCache.clear();
    headCache.set(key, box);
    return box;
  }
  function head(fur, pose, px = 1, flip = false, look) {
    const b = headBox(fur, pose, look), c = document.createElement('canvas');
    c.width = b.w; c.height = b.h; c.className = 'head';
    c.style.width = (b.w * px) / 2 + 'px'; c.style.height = (b.h * px) / 2 + 'px';
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    if (flip) { x.translate(b.w, 0); x.scale(-1, 1); }
    x.drawImage(b.src, b.x0, b.y0, b.w, b.h, 0, 0, b.w, b.h);
    return c;
  }

  const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 3600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 3600)}h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}m`; };
  const ago = (t) => { const m = Math.floor((Date.now() - t) / 60000); return m < 1 ? 'now' : m + 'm'; };
  const friend = (id) => S.friends.friends.find((f) => f.id === id);
  const statusOf = (f) => (f.online ? (STATUS[f.status] || STATUS.available) : OFFLINE);
  const since = (t) => { const m = Math.floor((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`; };
  // a friend's capybara exactly as they made it: their fur, cheeks and markings
  const furOf = (f) => (f && f.look && f.look.fur) || (f && f.fur) || '#a76c4c';
  const lookOf = (f) => (f && f.look ? { blush: f.look.blush, pattern: f.look.pattern, acc: f.look.acc } : undefined);
  const faceOf = (f, px, flip) => head(furOf(f), {}, px, flip, lookOf(f));
  const label = (list, v) => (list.find(([k]) => k === v) || [])[1] || '';
  function say(text, bad) { note = { text, bad }; clearTimeout(noteTimer); noteTimer = setTimeout(() => { note = { text: '', bad: false }; render(); }, 3500); render(); }
  // two-step buttons for anything you can't undo: first click arms it, second (within 3 s) does it
  function confirmBtn(key, text, ask, run, cls = 'btn danger') {
    const armed = confirming === key;
    return h('button', { class: cls + (armed ? ' armed' : ''), textContent: armed ? ask : text, onclick: () => {
      if (!armed) { confirming = key; clearTimeout(confirmTimer); confirmTimer = setTimeout(() => { confirming = null; render(); }, 3000); return render(); }
      confirming = null; clearTimeout(confirmTimer); run();
    } });
  }
  const focusIn = () => pet.island('focus');

  /* ---------- what the collapsed island shows on the right ---------- */
  function live() {
    const ss = S.agents.sessions;
    if (Date.now() < doneUntil) return { type: 'done' };
    if (ss.some((s) => s.state === 'waiting')) return { type: 'wait' };
    if (ss.some((s) => s.state === 'error')) return { type: 'error' };
    if (ss.some((s) => s.state === 'limited')) return { type: 'limited' };
    const work = ss.filter((s) => s.state === 'working' || s.state === 'asking').sort((a, b) => (a.started || 0) - (b.started || 0));
    if (work.length) return { type: 'work', started: work[0].started, n: work.length, search: work.some((s) => /^(WebSearch|WebFetch|Grep|Glob|ToolSearch)$/.test(s.tool || '')) };
    if (pomo && pomo.running) return { type: 'pomo' };
    if (S.friends.enabled && S.friends.connected) return { type: 'friends', n: S.friends.friends.filter((f) => f.online).length };
    return { type: 'none' };
  }
  function myPose(l) {
    if (alerting()) return { eyeMode: 'wide', brow: true };
    if (view === 'msg') return { eyeMode: 'wide', ly: -1 };
    if (l.type === 'done') return { eyeMode: 'happy', mouth: 'smile', blush: true };
    if (l.type === 'error') return { eyeMode: 'flat' };
    if (l.type === 'limited') return { eyeMode: 'tired', bags: true, brow: 'worry' };
    if (l.type === 'work' && l.search) return { scholar: true };
    if (l.type === 'work') return { brow: true, ly: 1, lx: 1 };
    if (l.type === 'pomo' || S.me.status === 'focusing') return { eyeMode: 'content' };
    return {};
  }
  const myLook = () => (cfg ? { blush: cfg.blushColor, pattern: cfg.pattern, acc: cfg.accessory } : undefined);
  const myFur = () => (cfg && cfg.furColor) || S.me.fur;

  // nothing worth showing in the ears: no request, no agent, no timer, no message
  const quiet = () => { const t = live().type; return !alerting() && (t === 'none' || t === 'friends'); };
  // the line (Windows): nothing going on, so just a thin line on the top edge; hover or click opens the island
  const resting = () => env.mode === 'line' && view === 'closed' && quiet() && !msg;
  function compact() {
    const l = live();
    if (resting()) return { el: h('div', { class: 'restline', role: 'button', 'aria-label': 'Open the island', onclick: () => { view = 'open'; lastActivity = Date.now(); render(); } }), w: 160 };
    if (cfg && cfg.islandHideIdle && quiet() && !peeking) {
      // only his head peeks out beside the notch (the bare notch alone would be the camera: nothing you can see or find);
      // off the notch, a small pill with his head
      if (env.mode === 'notch') return { el: h('div', { class: 'bar' }, h('div', { class: 'ear left', style: { width: '34px' } }, head(myFur(), {}, 1, false, myLook())), h('div', { class: 'gap' }), h('div', { class: 'ear', style: { width: '34px' } })), w: 68 + env.notchW };
      return { el: h('div', { class: 'bar mini' }, head(myFur(), {}, 1, false, myLook())), w: 64 };
    }
    let right = [], rw = 46;
    if (waiting().length) { right = [dot('var(--amber)', 7, 'pulse'), h('span', { style: { color: 'var(--amber)' }, textContent: 'Allow?' })]; rw = 74; }
    else if (asks().length) { right = [dot('var(--sky)', 7, 'pulse'), h('span', { style: { color: 'var(--sky)' }, textContent: 'Question' })]; rw = 88; }
    else if (l.type === 'error') { right = [dot('var(--danger)'), h('span', { style: { color: 'var(--danger)' }, textContent: 'Error' })]; rw = 70; }
    else if (l.type === 'limited') { right = [dot('var(--amber)'), h('span', { style: { color: 'var(--amber)' }, textContent: 'Limit' })]; rw = 66; }
    else if (l.type === 'done') { right = [icon('check', 8, 'var(--leaf)'), h('span', { style: { color: 'var(--leaf)' }, textContent: 'Done' })]; rw = 66; }
    else if (l.type === 'wait') { right = [dot('var(--amber)'), h('span', { style: { color: 'var(--amber)' }, textContent: 'Waiting' })]; rw = 82; }
    else if (l.type === 'work') { right = [dot('var(--carrot)', 7, 'pulse'), h('span', { class: 'tab', textContent: clock(Date.now() - l.started), dataset: { start: l.started } })]; rw = 70; }
    else if (playingNow()) { right = [bars(nowP.source)]; rw = 46; }   // music or a video: the cover on the left, moving bars on the right
    else if (l.type === 'pomo') { right = [dot(pomo.phase === 'focus' ? 'var(--lilac)' : 'var(--leaf)'), h('span', { class: 'tab', textContent: clock(pomo.remaining * 1000) })]; rw = 70; }
    else if (l.type === 'friends' && l.n) { right = [dot('var(--leaf)', 6), h('span', { class: 'tab', textContent: String(l.n) })]; }
    const lw = Math.max(46, rw);   // both sides the same width: the island is centred on the camera, so the gap lines up with it
    rw = lw;
    const face = peeking ? { eyeMode: 'happy', mouth: 'smile', blush: true } : myPose(l);
    const media = playingNow() && !waiting().length && !asks().length && l.type !== 'work' && l.type !== 'error' && l.type !== 'limited';
    const leftEar = media && nowP.art ? h('img', { class: 'earart', src: nowP.art, alt: '' }) : head(myFur(), media ? { ...face, headphones: true, eyeMode: 'content' } : face, 1, false, myLook());
    return { el: h('div', { class: 'bar' + (peeking ? ' peek' : '') }, h('div', { class: 'ear left', style: { width: lw + 'px' } }, leftEar), h('div', { class: 'gap' }), h('div', { class: 'ear', style: { width: rw + 'px' } }, ...right)), w: lw + env.notchW + rw };
  }

  // he hopped up from the desktop: hidden while on his way, dropped into the card once he arrives
  let landed = { key: null, at: 0 };
  function arriving(el, key) {
    const where = S.pet || 'home';
    if (where === 'up') el.style.visibility = 'hidden';
    else if (where === 'there' || landed.key === key) {
      if (landed.key !== key) landed = { key, at: Date.now() };
      const age = Date.now() - landed.at;
      if (age < 700) { el.classList.add('landed'); el.style.animationDelay = -age + 'ms'; }   // survives a redraw mid-drop
    }
    return el;
  }

  /* ---------- the stage: your capybara, whole and alive ---------- */
  const stageCv = h('canvas', { width: Sprite.G, height: Sprite.G, class: 'stagecv', 'aria-hidden': 'true' });
  // living in the island: press on him and pull, and he comes out onto the desktop under the pointer. The island keeps
  // the mouse until you let go (macOS sends the release to the window the press began in), then gives it back
  let pull = null;   // { x, y, gx, gy, out }
  stageCv.addEventListener('mousedown', (e) => {
    if (!cfg || cfg.lives !== 'island' || e.button !== 0) return;
    const r = stageCv.getBoundingClientRect();
    pull = { x: e.clientX, y: e.clientY, gx: (e.clientX - r.left) / r.width, gy: (e.clientY - r.top) / r.height, out: false };
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!pull || pull.out || Math.hypot(e.clientX - pull.x, e.clientY - pull.y) < 6) return;
    pull.out = true;
    pressing = false; deferred = false;
    pet.island('drag-out', pull.gx, pull.gy).then((ok) => { if (!ok) { pull = null; pet.island('mouse', false); } });   // (refused: give the mouse back, or the island's window blocks the clicks under it)
    close(true, true);
  }, true);
  document.addEventListener('mouseup', () => { if (pull && pull.out) { pet.island('drag-end'); pet.island('mouse', false); } pull = null; }, true);
  window.__pulling = () => !!(pull && pull.out);   // for tests
  // where his stage will be once the island has finished opening (layout offsets ignore the opening animation's
  // transforms; the island is centred in its window), so he can take off at once instead of waiting for it to open
  window.__dockSpot = () => {
    const c = document.querySelector('.card.me .stagecv');
    if (!c || view !== 'open') return null;
    let x = 0, y = 0;
    for (let n = c; n && n !== root; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; if (n.offsetParent === null) return null; }
    return { x: (innerWidth - W_OPEN) / 2 + x, y, w: c.offsetWidth, h: c.offsetHeight };
  };
  const stageOff = document.createElement('canvas'); stageOff.width = stageOff.height = Sprite.G;
  let blinkAt = Date.now() + 2000;
  function drawStage() {
    if (!stageCv.isConnected) return;
    const l = live(), now = Date.now(), p = Object.assign(Sprite.defaultPose(), myPose(l));
    if (page === 'settings' && (custom === 'blushColor' || section === 'look' && lastSwatch === 'blushColor')) Object.assign(p, { blush: true, eyeMode: 'happy', mouth: 'smile' });   // choosing cheeks: show them off
    if (l.type === 'work' && l.search) { p.lx = Math.sin(now / 380) < 0 ? -1 : 0; p.scholarGlint = Math.floor(now / 666) % 3 === 0; }   // the eye sweeps; the monocle glints
    else if (l.type === 'work') { p.phone = true; p.phoneTick = Math.floor(now / 350); }
    if (l.type === 'done') p.jumpY = Math.round(Math.max(0, Math.sin(now / 110)) * 4);
    if (now > blinkAt + 150) blinkAt = now + 2500 + Math.random() * 3000;
    else if (now > blinkAt && (p.eyeMode === 'open' || p.eyeMode === 'wide')) p.eyeMode = 'blink';
    if (['none', 'friends', 'pomo'].includes(l.type) && coworker()) {   // working side by side: he types along
      const k = Math.floor(now / 140);
      Object.assign(p, { keys: true, pressL: k % 3 === 0, pressR: k % 3 === 1, ly: p.eyeMode === 'blink' ? 0 : 1, eyeMode: p.eyeMode === 'blink' ? 'blink' : 'content' });
      if ((now % 4000) > 2400 && (now % 4000) < 3200) Object.assign(p, { ly: 0, lx: 1, eyeMode: 'open', mouth: 'smile' });   // a glance at his friend
    }
    p.t = now / 1000;
    const sc = stageCv.getContext('2d');
    Sprite.renderFrame(sc, stageOff, 1, p, { furColor: myFur(), blushColor: (cfg && cfg.blushColor) || '#eca8a8', pattern: (cfg && cfg.pattern) || 'classic', accessory: (cfg && cfg.accessory) || 'carrot' });
    // the same signs as on the desktop, in the sprite's 2px cells
    if (l.type === 'error') Sprite.drawMat(sc, 2, 'cloud', 12, 0);
    if (l.type === 'limited' && Math.floor(now / 700) % 2) Sprite.drawMat(sc, 2, 'battery', 14, 2);
  }
  setInterval(() => { if (view === 'open') { drawStage(); drawBuddy(); } }, 110);
  // working side by side: you're focusing and so is a friend; the one you talked to last sits in, typing along
  const focusingNow = () => (pomo && pomo.running && pomo.phase === 'focus') || S.me.status === 'focusing';
  function coworker() {
    if (!focusingNow() || !S.friends.enabled) return null;
    const fs = S.friends.friends.filter((f) => f.online && f.status === 'focusing');
    return fs.sort((a, b) => lastAt(b.id) - lastAt(a.id))[0] || null;
  }
  const buddyCv = h('canvas', { width: Sprite.G, height: Sprite.G, class: 'buddy', 'aria-hidden': 'true' });
  const buddyOff = document.createElement('canvas'); buddyOff.width = buddyOff.height = Sprite.G;
  function drawBuddy() {
    const f = buddyCv.isConnected && coworker();
    if (!f) return;
    const now = Date.now(), k = Math.floor(now / 140 + 3), glance = (now % 4000) > 2400 && (now % 4000) < 3200;
    const p = Object.assign(Sprite.defaultPose(), { flip: true, keys: true, pressL: k % 3 === 0, pressR: k % 3 === 1, eyeMode: (now + 1700) % 3100 < 120 ? 'blink' : glance ? 'open' : 'content', lx: glance ? 1 : 0, ly: glance ? 0 : 1, mouth: glance ? 'smile' : 'none' });
    const l = f.look || {};
    Sprite.renderFrame(buddyCv.getContext('2d'), buddyOff, 1, p, { furColor: l.fur || f.fur || '#a76c4c', blushColor: l.blush || '#eca8a8', pattern: l.pattern || 'classic', accessory: l.acc || 'carrot' });
  }
  const myName = () => (cfg && cfg.name && cfg.name.trim()) || S.me.name || 'Your capybara';

  /* ---------- the header: tabs left of the notch, what's going on right of it ---------- */
  function header() {
    const reqs = S.friends.requests.length + Object.values(unread).reduce((a, b) => a + b, 0);
    const tab = (k, ic, name, badge) => h('button', { id: 'tab-' + k, class: 'tabb' + (page === k ? ' on' : ''), role: 'tab', 'aria-selected': String(page === k), 'aria-label': name, title: name,
      onclick: () => { page = userPage = k; menu = false; if (k === 'friends' && fsub !== 'add') { fsub = 'chat'; if (friendId) delete unread[friendId]; } if (k === 'usage') loadUsage(); if (k === 'ask') loadAsk(); if (k === 'now') refreshNow(); render(); } },
      icon(ic, 16), badge ? h('span', { class: 'badge', textContent: String(badge) }) : null);
    const n = S.agents.sessions.filter(running).length;
    const right = waiting().length ? h('span', { style: { color: 'var(--amber)' } }, dot('var(--amber)', 7, 'pulse'), 'Needs you')
      : asks().length ? h('span', { style: { color: 'var(--sky)' } }, dot('var(--sky)', 7, 'pulse'), 'Claude asks')
      : pomo && pomo.running ? h('span', { class: 'tab' }, dot(pomo.phase === 'focus' ? 'var(--lilac)' : 'var(--leaf)'), `${pomo.phase === 'focus' ? 'Focus' : 'Break'} ${clock(pomo.remaining * 1000)}`)
      : n ? h('span', {}, dot('var(--carrot)', 7, 'pulse'), `${n} running`)
      : S.friends.enabled && S.friends.connected ? h('span', {}, dot('var(--leaf)', 6), `${S.friends.friends.filter((f) => f.online).length} online`) : null;
    // a word from the app shows here on the pages that have no line of their own for it
    const told = note.text && !['friends', 'settings'].includes(page) && !(page === 'ask' && askView === 'setup') ? h('span', { id: 'hdr-note', class: 'hnote', role: 'status', title: note.text, style: { color: note.bad ? 'var(--danger)' : '' }, textContent: note.text }) : null;
    // a newer version: downloading by itself, then one click restarts into it (or, if it couldn't download, the website)
    const U = S.update, ready = U && U.phase === 'ready';
    const upd = !U ? null : U.phase === 'downloading' ? h('span', { id: 'update-pill', class: 'tab', title: `Downloading version ${U.version}` }, icon('down', 8, 'var(--sub)'), `${U.progress || 0}%`)
      : h('button', { id: 'update-pill', class: 'pilltog on', title: ready ? `Restart into version ${U.version}` : `Version ${U.version} is out`, onclick: () => pet.send('update-install') }, icon('down', 8), ready ? 'Restart to update' : 'Update');
    return h('div', { class: 'hdr' },
      h('div', { class: 'tabs', role: 'tablist' }, tab('home', 'home', 'Home'), nowTab() ? tab('now', 'note', 'Now') : null, tab('ask', 'spark', 'Ask'), tab('usage', 'gauge', 'Usage'), tab('friends', 'friends', 'Friends', reqs), tab('settings', 'sliders', 'Settings')),
      env.mode === 'notch' ? h('div', { class: 'gap' }) : h('div', { style: { flex: 1 } }),
      h('div', { class: 'hright' }, ...(told ? [told] : [upd, right, usePill()])));
  }

  /* ---------- home: you on the left, your agents on the right ---------- */
  function meCard() {
    const st = STATUS[S.me.status] || STATUS.available;
    const running = pomo && pomo.running;
    // he's out on the desktop: never in two places at once, so Home shows his empty cushion and a way to put him back
    const out = cfg && cfg.lives !== 'island' && cfg.island;
    stageCv.classList.toggle('grab', !!(cfg && cfg.lives === 'island'));
    // sent back and flying in: his spot waits empty from the moment he's sent until he lands (the 'lives' change can
    // arrive a moment before the flight does, and must not flash him onto the stage)
    stageCv.style.visibility = S.pet === 'dock' || (awaitingDock && Date.now() - awaitingDock < 4000) ? 'hidden' : '';
    const spot = out ? h('div', { class: 'nest' }, h('small', { textContent: 'On your desktop' }), h('span', { class: 'cushion', 'aria-hidden': 'true' }),
      h('button', { id: 'put-back', class: 'pillbtn', textContent: 'Put him back', onclick: () => { awaitingDock = Date.now(); pet.island('put-back'); } })) : stageCv;
    const buddy = out ? null : coworker();   // he sits in beside yours, so only while yours is here
    return h('div', { class: 'card me' }, spot, buddy ? buddyCv : null,
      h('div', { class: 'who' }, h('h1', { textContent: myName(), title: myName() }),
        buddy ? h('span', { id: 'cowork', class: 'with' }, dot('var(--lilac)', 6), `With ${buddy.name}`) : null,
        h('button', { class: 'pillbtn', 'aria-label': 'Change your status', 'aria-haspopup': 'menu', 'aria-expanded': String(menu), onclick: (e) => { e.stopPropagation(); menu = !menu; render(); } },
          dot(st.c, 7), S.me.statusMode === 'auto' ? `${st.label}, auto` : st.label, icon('down', 8)),
        h('button', { id: 'stage-focus', class: 'pillbtn' + (running ? ' on' : ''), 'aria-label': running ? 'Stop the focus timer' : 'Start a focus timer', onclick: () => pet.pomodoro(running ? 'stop' : 'start') },
          icon('timer', 8), running ? h('span', { class: 'tab', textContent: `${pomo.phase === 'focus' ? 'Focus' : 'Break'} ${clock(pomo.remaining * 1000)}` }) : `Focus ${cfg ? cfg.pomodoro.focus : 25} min`),
        menu ? statusMenu() : null));
  }
  function statusMenu() {
    return h('div', { class: 'menu', role: 'menu', onclick: (e) => e.stopPropagation() },
      ...['auto', 'available', 'coding', 'focusing', 'away', 'invisible'].map((k) => h('button', { role: 'menuitemradio', 'aria-checked': String(S.me.statusMode === k), onclick: () => { menu = false; pet.island('status', k); } },
        k === 'auto' ? icon('auto', 8, 'var(--sub)') : dot(STATUS[k].c, 7), STATUS[k].label,
        S.me.statusMode === k ? h('span', { class: 'tick' }, icon('check', 8, 'var(--carrot)')) : (k === 'auto' ? h('small', { textContent: 'from what you do' }) : null))));
  }
  const AGENTS = { claude: 'Claude Code', 'claude-desktop': 'Claude app' };
  const agentName = (a) => AGENTS[a || 'claude'] || a;
  const running = (s) => s.state !== 'done' && s.state !== 'idle';   // idle: open, but you haven't asked it anything yet
  const stateColor = (st) => (st === 'idle' ? 'var(--sub)' : st === 'done' ? 'var(--leaf)' : st === 'error' ? 'var(--danger)' : st === 'asking' || st === 'waiting' || st === 'limited' ? 'var(--amber)' : 'var(--carrot)');
  function stepLine(sess, x, cur) {
    const edit = x.diff != null;
    return h(edit ? 'button' : 'div', { class: 'tick' + (cur ? ' cur' : '') + (x.failed ? ' failed' : ''), title: x.text, onclick: edit ? () => openDiffOf(sess.id, x.diff) : undefined },
      h('span', { class: 'tt', textContent: x.text }),
      edit ? h('span', { class: 'ad tab', textContent: '+' + x.add }) : null, edit ? h('span', { class: 'rm tab', textContent: '−' + x.del }) : null);
  }
  function openDiffOf(sessionId, id) {
    openDiff = { session: sessionId, id, data: null };
    pet.island('diff', sessionId, id).then((d) => { if (openDiff && openDiff.id === id) { openDiff.data = d || { lines: [], gone: true }; render(); } });
    render();
  }
  function sessionView(sess) {
    const head = h('div', { class: 'ctitle' },
      h('span', { class: 'withback' }, h('button', { class: 'iconbtn back', 'aria-label': 'Back to sessions', onclick: () => { if (openDiff) openDiff = null; else openSession = null; render(); } }, icon('back', 16)), sess.project),
      h('span', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
        sess.agent && sess.agent !== 'claude' ? h('span', { class: 'pill', textContent: agentName(sess.agent) }) : null,
        sess.canJump ? h('button', { id: 'open-terminal', class: 'btn', style: { height: '26px' }, onclick: () => pet.island('open-terminal', sess.id) }, 'Open terminal') : null));
    if (openDiff && openDiff.session === sess.id) {
      const d = openDiff.data;
      const body = !d ? h('div', { class: 'empty', textContent: 'Loading the change…' })
        : d.gone ? h('div', { class: 'empty', textContent: 'This change is no longer kept.' })
        : d.tooLarge ? h('div', { class: 'empty', textContent: `${d.name}: +${d.add} −${d.del}. Too large to show here.` })
        : h('div', { class: 'diff' }, h('div', { class: 'dhead' }, h('b', { textContent: d.name, title: d.file }), h('span', { class: 'ad tab', textContent: '+' + d.add }), h('span', { class: 'rm tab', textContent: '−' + d.del })),
            ...d.lines.slice(0, 7).map(([k, t]) => h('div', { class: k === '+' ? 'la' : k === '-' ? 'lr' : k === '…' ? 'lg' : '', textContent: (k === '…' ? '⋯' : k + ' ') + t })),
            d.lines.length > 7 ? h('div', { class: 'lg', textContent: `${d.lines.length - 7} more lines` }) : null);
      return [head, body];
    }
    const steps = sess.steps || [];
    return [head,
      h('div', { class: 'ticker' }, ...(steps.length ? steps.slice(-4).map((x, i, all) => stepLine(sess, x, i === all.length - 1)) : [h('div', { class: 'empty', textContent: 'No steps yet.' })])),
      sess.state === 'error' ? h('div', { class: 'note bad', textContent: sess.error || 'Stopped with an error' })
        : sess.final ? h('div', { class: 'final', textContent: sess.final }) : null];
  }
  function agentsCard() {
    const ss = S.agents.sessions, n = ss.filter(running).length;
    const open = openSession && ss.find((x) => x.id === openSession);
    if (open) return h('div', { class: 'card agents' }, ...sessionView(open));
    const body = !ss.length
      ? (S.claude ? [h('div', { class: 'empty', textContent: 'No agents running. Start Claude Code and its sessions show up here, with their requests.' })]
        : [h('div', { class: 'empty', textContent: 'Connect Claude Code to watch your agents here and approve their requests from the notch.' }),
          h('button', { class: 'btn primary', style: { marginTop: '10px' }, textContent: 'Connect', onclick: connectClaude })])
      : ss.slice(0, 12).map((s) => {
        const ask = s.state === 'asking' || s.state === 'waiting', done = s.state === 'done', last = (s.steps || [])[(s.steps || []).length - 1];
        const label = ask ? 'Needs you: ' + s.step : s.state === 'error' ? s.error || 'Stopped with an error' : s.state === 'limited' ? s.step : done && s.final ? s.final : s.state === 'idle' ? s.step || 'Ready' : s.step;
        return h('button', { class: 'agent', 'aria-label': `${s.project}: ${label}`, onclick: () => { openSession = s.id; openDiff = null; render(); } },
          done ? icon('check', 8, 'var(--leaf)') : dot(stateColor(s.state), 7, s.state === 'working' ? 'pulse' : ''),
          h('div', { class: 'proj', textContent: s.project, title: s.project }),
          s.agent && s.agent !== 'claude' ? h('span', { class: 'pill', textContent: agentName(s.agent) }) : null,
          h('div', { class: 'stepx' + (done || ask || s.state === 'idle' || s.state === 'error' || s.state === 'limited' ? ' plain' : ''), style: { color: s.state === 'working' ? '' : stateColor(s.state) }, textContent: label, title: label }),
          last && last.diff != null && !done ? h('span', { class: 'ad tab', textContent: '+' + last.add }) : null,
          h('div', { class: 'time', textContent: done ? ago(s.updated) : clock(Date.now() - (s.started || s.updated)), dataset: done ? { ago: s.updated } : { start: s.started || s.updated } }));
      });
    return h('div', { class: 'card agents' }, h('div', { class: 'ctitle' }, 'Agents', h('span', { textContent: ss.length ? `${n} running` : S.claude ? 'Claude Code connected' : '' })), ...body);
  }

  /* ---------- Home's right side: what matters now ---------- */
  // your agents while Claude Code has sessions; otherwise what's playing, your friends, or a focus timer. When more
  // than one has something, the dots switch between them (your pick stays while it has something to show)
  const SIDES = { agents: 'Agents', now: 'Playing', friends: 'Friends', focus: 'Focus' };
  let sidePick = null;
  function sideCard() {
    const sides = [];
    if (openSession || S.agents.sessions.length) sides.push('agents');
    if (nowTab() && nowP) sides.push('now');
    if (S.friends.enabled && S.friends.friends.length) sides.push('friends');
    sides.push('focus');
    const cur = sides.includes(sidePick) ? sidePick : sides[0];
    const card = cur === 'agents' ? agentsCard() : cur === 'now' ? sideNow() : cur === 'friends' ? sideFriends() : sideFocus();
    card.dataset.side = cur;
    if (sides.length > 1) card.appendChild(h('div', { class: 'sidedots', role: 'tablist', 'aria-label': 'Show on the right' },
      ...sides.map((k) => h('button', { id: 'side-' + k, role: 'tab', class: k === cur ? 'on' : '', 'aria-selected': String(k === cur), 'aria-label': SIDES[k], title: SIDES[k], onclick: () => { sidePick = k; render(); } }))));
    return card;
  }
  function sideNow() {
    const n = nowP, c = srcColor(n.source), video = n.source === 'youtube' || n.source === 'browser';
    const art = n.art ? h('img', { class: 'sideart' + (video ? ' wide' : ''), src: n.art, alt: '' }) : h('div', { class: 'sideart empty', style: { '--c': c } }, icon('note', 16, c));
    const b = (id, ic, label, fn) => h('button', { id, class: 'nbtn', title: label, 'aria-label': label, onclick: fn }, icon(ic, 16));
    return h('div', { class: 'card homeside', style: { '--c': c } },
      h('div', { class: 'ctitle' }, 'Playing', h('span', { textContent: srcLabel(n) })),
      h('button', { id: 'side-now-open', class: 'siderow', 'aria-label': 'Open what\'s playing', onclick: () => { page = userPage = 'now'; render(); } }, art,
        h('div', { class: 'sidetext' }, h('b', { textContent: n.title || (n.app ? n.app + ' is playing' : 'Playing'), title: n.title || '' }), h('small', { textContent: [n.artist, n.album].filter(Boolean).join(' · ') || (video ? n.channel || 'Video' : '') }))),
      h('div', { class: 'sidectl' }, b('side-now-prev', 'prev', 'Previous', nowCmd('previous')),
        h('button', { id: 'side-now-toggle', class: 'nplay', title: n.playing ? 'Pause' : 'Play', 'aria-label': n.playing ? 'Pause' : 'Play', onclick: nowCmd('toggle') }, icon(n.playing ? 'pause' : 'play', 16)),
        b('side-now-next', 'next', 'Next', nowCmd('next'))));
  }
  function sideFriends() {
    const all = S.friends.friends, on = all.filter((f) => f.online), list = [...on, ...all.filter((f) => !f.online)].slice(0, 3);
    return h('div', { class: 'card homeside' },
      h('div', { class: 'ctitle' }, 'Friends', h('span', { textContent: `${on.length} online` })),
      ...list.map((f) => { const st = statusOf(f); return h('button', { class: 'siderow friend', 'aria-label': `${f.name}, ${st.label}`, onclick: () => openFriend(f.id) }, faceOf(f, 2),
        h('div', { class: 'sidetext' }, h('b', { textContent: f.name, title: f.name }), h('small', { style: { color: f.online ? st.c : '' }, textContent: st.label })),
        unread[f.id] ? h('span', { class: 'badge', textContent: String(unread[f.id]) }) : null); }));
  }
  function sideFocus() {
    const running = pomo && pomo.running, p = cfg ? cfg.pomodoro : { focus: 25, rest: 5 };
    return h('div', { class: 'card homeside focus' },
      h('div', { class: 'ctitle' }, 'Focus', h('span', { textContent: running ? (pomo.phase === 'focus' ? 'Focusing' : 'On a break') : `${p.focus} min, then ${p.rest} min break` })),
      h('div', { class: 'sideclock tab', style: { color: running ? (pomo.phase === 'focus' ? 'var(--lilac)' : 'var(--leaf)') : '' }, textContent: running ? clock(pomo.remaining * 1000) : `${p.focus}:00` }),
      h('button', { id: 'side-focus', class: running ? 'btn' : 'btn primary', textContent: running ? 'Stop' : 'Start focus', onclick: () => pet.pomodoro(running ? 'stop' : 'start') }));
  }

  /* ---------- Claude's questions: the options as buttons, one question at a time ---------- */
  let qStep = { id: null, i: 0, picks: {} };
  function questionCard() {
    const q = asks()[0];
    if (qStep.id !== q.id) qStep = { id: q.id, i: 0, picks: {} };
    const x = q.questions[qStep.i], n = q.questions.length, picked = qStep.picks[x.question];
    const send = () => {
      answered.add(q.id);
      pet.island('answer', q.id, qStep.picks).then((ok) => { if (!ok) { answered.delete(q.id); render(); } });
      if (autoOpened && alerting() === 0) { autoOpened = false; close(true); } else render();
    };
    const next = () => { if (qStep.i < n - 1) { qStep.i++; render(); } else send(); };
    const choose = (label) => {
      if (x.multiSelect) { const cur = new Set(picked || []); cur.has(label) ? cur.delete(label) : cur.add(label); qStep.picks[x.question] = [...cur]; render(); }
      else { qStep.picks[x.question] = label; next(); }
    };
    const other = () => { const i = document.getElementById('q-other'), v = i && i.value.trim(); if (v) { qStep.picks[x.question] = v; next(); } };
    return h('div', { class: 'card ask qcard', role: 'alertdialog', 'aria-label': x.question, dataset: { q: q.id } },
      h('div', { class: 'askpet' }, arriving(head(myFur(), { eyeMode: 'wide', brow: 'worry' }, 3, false, myLook()), 'q:' + q.id), h('span', { class: 'alert q', textContent: '?' })),
      h('div', { class: 'askbody' },
        h('div', { class: 'askhdr' }, h('h2', { textContent: x.header || 'Claude asks' }), h('span', { class: 'meta', textContent: 'Claude Code in ' + q.project }), n > 1 ? h('span', { class: 'of tab', textContent: `${qStep.i + 1} of ${n}` }) : null),
        h('div', { class: 'qtext', textContent: x.question }),
        h('div', { class: 'qopts' }, ...x.options.map((o) => h('button', { class: 'qopt' + ((x.multiSelect ? (picked || []).includes(o.label) : picked === o.label) ? ' on' : ''), title: o.description || o.label, 'aria-pressed': String(x.multiSelect ? (picked || []).includes(o.label) : picked === o.label), onclick: () => choose(o.label) }, o.label))),
        h('div', { class: 'decide' },
          x.multiSelect ? null : h('input', { id: 'q-other', class: 'tf', type: 'text', maxLength: 500, dataset: { draft: `q:${q.id}:${qStep.i}` }, placeholder: 'Other…', spellcheck: false, 'aria-label': 'Another answer', onfocus: focusIn, onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) other(); } }),
          x.multiSelect ? h('button', { class: 'dbtn light', disabled: !(picked && picked.length), textContent: qStep.i < n - 1 ? 'Next' : 'Send', onclick: next }) : null,
          h('div', { class: 'asklinks' }, h('button', { textContent: 'Answer in terminal', onclick: () => { answered.add(q.id); pet.island('answer', q.id, null); if (autoOpened && alerting() === 0) { autoOpened = false; close(true); } else render(); } })))));
  }

  /* ---------- a session finished: its last message for a few seconds ---------- */
  let finished = null, finishedOpened = false;
  const finishedNow = () => !!(finished && finished.until > Date.now() && S.agents.sessions.some((x) => x.id === finished.id));
  function finishedCard() {
    const sess = S.agents.sessions.find((x) => x.id === finished.id);
    const done = () => { finished = null; if (finishedOpened && !engaged) { finishedOpened = false; close(); } else render(); };
    return h('div', { class: 'card ask fin', role: 'status', 'aria-label': sess.project + ' finished' },
      h('div', { class: 'askpet' }, head(myFur(), { eyeMode: 'happy', mouth: 'smile', blush: true }, 3, false, myLook()), h('span', { class: 'alert ok' }, icon('check', 8, '#0d2a10'))),
      h('div', { class: 'askbody' },
        h('div', { class: 'askhdr' }, h('h2', { textContent: sess.project }), h('span', { class: 'meta', textContent: agentName(sess.agent) + ' finished' })),
        h('div', { class: 'qtext', textContent: sess.final || 'All done.' }),
        h('div', { class: 'decide' },
          sess.canJump ? h('button', { class: 'dbtn light', textContent: 'Open terminal', onclick: () => { pet.island('open-terminal', sess.id); done(); } }) : null,
          h('button', { class: 'dbtn', textContent: 'OK', onclick: done }))));
  }
  setInterval(() => {   // the finished card folds by itself
    if (finished && finished.until <= Date.now()) { finished = null; if (finishedOpened && !engaged && !inside && view === 'open') { finishedOpened = false; close(); } else { finishedOpened = false; render(); } }
  }, 500);
  function connectClaude() { close(true); pet.island('connect-claude'); }

  /* ---------- the approval takes the whole strip until answered ---------- */
  function approvalCard() {
    const open = waiting(), p = open[0], n = open.length;
    const act = (d) => () => {
      answered.add(p.id);
      pet.island('settle', p.id, d, p.fp);
      if (!alerting() && autoOpened) { autoOpened = false; view = 'closed'; engaged = false; pet.island('blur'); }
      render();
    };
    const long = p.detail && (p.detail.length > 160 || p.detail.split('\n').length > 3);
    return h('div', { class: 'card ask', role: 'alertdialog', 'aria-label': p.title, dataset: { req: p.id } },
      h('div', { class: 'askpet' }, arriving(head(myFur(), { eyeMode: 'wide', brow: true }, 3, false, myLook()), 'r:' + p.id), h('span', { class: 'alert', textContent: '!' })),
      h('div', { class: 'askbody' },
        h('div', { class: 'askhdr' }, h('h2', { textContent: p.title }), h('span', { class: 'meta', textContent: 'Claude Code in ' + p.project, title: p.project }), n > 1 ? h('span', { class: 'of tab', textContent: `1 of ${n}` }) : null),
        p.detail ? h('div', { class: 'cmd' + (fullCmd.has(p.id) ? ' all' : '') }, h('div', { textContent: p.detail }),
          long ? h('button', { class: 'more', textContent: fullCmd.has(p.id) ? 'Show less' : 'Show all', onclick: () => { fullCmd.has(p.id) ? fullCmd.delete(p.id) : fullCmd.add(p.id); render(); } }) : null) : null,
        h('div', { class: 'decide' },
          h('button', { class: 'dbtn', textContent: 'Deny', onclick: act('deny') }),
          p.cut ? h('span', { class: 'cutnote', textContent: 'Too long to show in full: check it in the terminal.' }) : h('button', { class: 'dbtn light', textContent: 'Allow', onclick: act('allow') }),
          h('div', { class: 'asklinks' },
            p.canAlways && !p.cut ? h('button', { textContent: 'Always allow in ' + p.project, title: 'Always allow in ' + p.project, onclick: act('always') }) : null,
            h('button', { textContent: 'Answer in terminal', onclick: act(null) })))));
  }

  /* ---------- usage: Claude plan limits and today's tokens (usage.js in the main process) ---------- */
  let usageData = null, usageAt = 0, usageLoading = false;
  function loadUsage(force) {
    if (usageLoading || (!force && Date.now() - usageAt < 60000)) return;
    usageLoading = true;
    pet.island('usage', !!force).then((d) => { if (d) { usageData = d; usageAt = Date.now(); } }).catch(() => {}).finally(() => { usageLoading = false; render(); });
  }
  const sessionUse = () => (usageData && usageData.limits && usageData.limits.session) || null;
  const level = (p) => (p > 80 ? 'var(--danger)' : p >= 50 ? 'var(--amber)' : 'var(--leaf)');
  // the 5-hour limit on every tab, coloured by how much is used; click for the Usage tab
  function usePill() {
    const u = sessionUse();
    if (!u) return null;
    const pct = Math.round(u.used), r = resetIn(u);
    return h('button', { id: 'usage-pill', class: 'upill tab', style: { '--c': level(u.used) }, title: 'Claude 5-hour limit' + (r ? ', ' + r : ''), 'aria-label': `${pct}% of the 5-hour limit used, open Usage`,
      onclick: () => { page = 'usage'; menu = false; loadUsage(); render(); } }, `${pct}%`, h('small', { textContent: '5 h' }));
  }
  const money = (n) => (n >= 100 ? '$' + Math.round(n) : '$' + n.toFixed(2));
  const big = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n));
  function resetIn(w) {
    if (!w.resets) return w.resetsText ? 'resets ' + w.resetsText : '';
    const m = Math.round((w.resets - Date.now()) / 60000);
    if (m <= 0) return 'resets now';
    if (m < 60) return `resets in ${m} min`;
    if (m < 1440) return `resets in ${Math.floor(m / 60)} h ${m % 60} min`;
    const d = new Date(w.resets);
    return 'resets ' + d.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  function meter(id, name, w) {
    const pct = Math.round(w.used);
    return h('div', { class: 'meter', id },
      h('div', { class: 'mtop' }, h('b', { textContent: name }), h('span', { class: 'tab', textContent: pct + '% used' })),
      h('div', { class: 'mbar', role: 'meter', 'aria-label': name, 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i', { style: { width: Math.max(2, w.used) + '%', background: level(w.used) } })),
      h('small', { textContent: resetIn(w) }));
  }
  function limitsCard() {
    const L = usageData && usageData.limits;
    const plan = L && L.plan ? 'Claude ' + L.plan[0].toUpperCase() + L.plan.slice(1) : '';
    const head = h('div', { class: 'ctitle' }, 'Plan limits', h('span', { textContent: plan }));
    if ((!cfg || !cfg.usageLimits) && !(L && (L.session || L.weekly))) {
      return h('div', { class: 'card limits' }, head,
        h('div', { class: 'empty', textContent: 'See how much of your 5-hour and weekly Claude allowance is left. The island uses the Claude Code sign-in already on this computer, only to ask Anthropic.' }),
        h('button', { id: 'usage-limits-on', class: 'btn primary', style: { marginTop: '12px' }, textContent: 'Show my limits', onclick: () => { save({ usageLimits: true }); setTimeout(() => loadUsage(true), 300); } }));
    }
    if (!L) return h('div', { class: 'card limits' }, head, h('div', { class: 'empty', textContent: 'Checking your limits…' }));
    if (!L.session && !L.weekly) {
      return h('div', { class: 'card limits' }, head, h('div', { class: 'empty', textContent: L.error || 'No limits reported for this account.' }),
        h('button', { id: 'usage-retry', class: 'btn', style: { marginTop: '12px' }, textContent: 'Try again', onclick: () => loadUsage(true) }));
    }
    const rows = [L.session && meter('use-session', 'Session (5 h)', L.session), L.weekly && meter('use-week', 'Week, all models', L.weekly),
      ...(L.models || []).slice(0, 2).map((m) => meter('use-' + m.name.toLowerCase(), 'Week, ' + m.name, m))].filter(Boolean);
    if (L.extra) rows.push(h('div', { class: 'extra' }, h('b', { textContent: 'Extra usage' }), h('span', { class: 'tab', textContent: money(L.extra.used || 0) + (L.extra.limit != null ? ' of ' + money(L.extra.limit) : '') })));
    return h('div', { class: 'card limits' }, head, h('div', { class: 'meters' }, ...rows));
  }
  function todayCard() {
    const U = usageData && usageData.local;
    const head = (right) => h('div', { class: 'ctitle' }, 'Today', h('span', { textContent: right || '' }));
    if (!U) return h('div', { class: 'card today' }, head(), h('div', { class: 'empty', textContent: 'Reading Claude Code\'s logs…' }));
    if (!U.found) return h('div', { class: 'card today' }, head(), h('div', { class: 'empty', textContent: 'Claude Code hasn\'t written any sessions on this computer yet.' }));
    const t = U.today, y = U.yesterday, max = Math.max(0.01, ...U.week.map((d) => d.cost));
    const diff = y.cost > 0.005 ? Math.round(((t.cost - y.cost) / y.cost) * 100) : null;
    const stat = (k, v) => h('div', { class: 'stat' }, h('b', { class: 'tab', textContent: String(v) }), h('span', { textContent: k }));
    const top = (title, list) => h('div', { class: 'top' }, h('div', { class: 'toph', textContent: title }),
      ...(list.length ? list : [{ name: 'Nothing yet', cost: 0 }]).map((x) => h('div', { class: 'topr' }, h('span', { textContent: x.name, title: x.name }), h('b', { class: 'tab', textContent: x.cost ? money(x.cost) : '' }))));
    return h('div', { class: 'card today' }, head(diff == null ? '' : `${diff >= 0 ? '+' : ''}${diff}% vs yesterday`),
      h('div', { class: 'tgrid' },
        h('div', {}, h('div', { class: 'cost' }, h('b', { class: 'tab', textContent: money(t.cost) }), h('small', { textContent: 'at API prices' })),
          h('div', { class: 'stats' }, stat('tokens', big(t.tokens)), stat('replies', t.messages), stat('sessions', t.sessions))),
        h('div', { class: 'week', role: 'img', 'aria-label': 'Estimated cost, last 7 days: ' + U.week.map((d) => `${d.label} ${money(d.cost)}`).join(', ') },
          ...U.week.map((d, i) => h('div', { class: 'wd' + (i === U.week.length - 1 ? ' now' : ''), title: `${d.day}: ${money(d.cost)}` },
            h('i', { style: { height: Math.max(2, Math.round((d.cost / max) * 46)) + 'px' } }), h('span', { textContent: d.label }))))),
      h('div', { class: 'tops' }, top('Projects', U.projects), top('Models', U.models)));
  }
  function usagePage() {
    if (!usageData) loadUsage();
    return h('div', { class: 'usagegrid' }, limitsCard(), todayCard());
  }


  /* ---------- ask: a question to Claude (or another provider), a shelf of dropped files, dictation ---------- */
  // one card, three layers: the top line (who answers, web, new), the middle (the capybara and his answer, the shelf,
  // or a picker) and the field at the bottom. Nothing scrolls: long answers turn pages, long lists turn pages too.
  let askInfo = null, askView = 'chat', attached = null, listening = false, dictBase = '', chatSeq = 0, draft = '';
  let ansPage = 0, ansPages = 1, shelfPage = 0, shelfSel = null, modelPage = 0, modelFilter = '', keyEdit = false;
  const askModels = {};     // provider -> [{ id, name }] | 'loading'
  const SHELF_PER = 6, MODELS_PER = 12;
  let chat = { id: null, q: '', a: '', status: '', sources: [], error: '', fix: null, busy: false, file: null };
  const forgetEmpty = () => { for (const k of Object.keys(askModels)) if (Array.isArray(askModels[k]) && !askModels[k].length) delete askModels[k]; };   // Ollama wasn't open yet, or there was no internet: ask again
  function loadAsk() { forgetEmpty(); pet.island('ask-info').then((i) => { if (i) { askInfo = i; render(); } }).catch(() => {}); }
  const provider = () => (askInfo && askInfo.providers.find((p) => p.id === ((cfg && cfg.askProvider) || 'anthropic'))) || { id: 'anthropic', name: 'Claude', key: true, hasKey: false };
  const askReady = () => { const p = provider(); return !p.key || p.hasKey; };
  const shelfItem = (id) => askInfo && askInfo.shelf.find((x) => x.id === id);
  const size = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' B');
  const ext = (name) => { const m = /\.([a-z0-9]{1,5})$/i.exec(name); return m ? m[1].toUpperCase() : 'FILE'; };
  function modelsFor(p) {
    if (!askModels[p]) { askModels[p] = 'loading'; pet.island('ask-models', p).then((l) => { askModels[p] = l || []; render(); }).catch(() => { askModels[p] = []; render(); }); }
    return askModels[p] === 'loading' ? null : askModels[p];
  }
  // what the top line calls the model: its name from the provider's list, else the id as typed
  function modelName() {
    const p = provider(), id = cfg && cfg.askModel, list = modelsFor(p.id) || [];
    if (id) return (list.find((m) => m.id === id) || { name: id }).name;
    return list[0] ? list[0].name : '';
  }
  // a file's picture: its Quick Look thumbnail, or a sheet with the extension on it
  const fileArt = (x, cls = '') => h('span', { class: 'fart ' + cls },
    x && x.thumb ? h('img', { src: x.thumb, alt: '' }) : h('span', { class: 'fsheet' }, h('b', { textContent: x ? ext(x.name) : '' })));

  /* tiny Markdown: paragraphs, lists, headings, code, bold, italics, links. Text nodes only, never HTML */
  function inline(s) {
    const out = [], re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
    let last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(document.createTextNode(s.slice(last, m.index)));
      const t = m[0];
      if (t.startsWith('**')) out.push(h('b', { textContent: t.slice(2, -2) }));
      else if (t.startsWith('`')) out.push(h('code', { textContent: t.slice(1, -1) }));
      else if (t.startsWith('[')) { const [, label, url] = /^\[([^\]]+)\]\((.+)\)$/.exec(t); out.push(h('button', { class: 'mdlink', title: url, textContent: label, onclick: () => pet.island('open-url', url) })); }
      else out.push(h('i', { textContent: t.slice(1, -1) }));
      last = m.index + t.length;
    }
    if (last < s.length) out.push(document.createTextNode(s.slice(last)));
    return out;
  }
  function md(text) {
    const box = document.createDocumentFragment(), lines = String(text || '').replace(/\r/g, '').split('\n');
    let list = null, code = null, para = [];
    const flush = () => { if (para.length) { box.append(h('p', {}, ...inline(para.join(' ')))); para = []; } };
    for (const raw of lines) {
      if (/^\s*```/.test(raw)) { if (code) { box.append(h('pre', { textContent: code.join('\n') })); code = null; } else { flush(); list = null; code = []; } continue; }
      if (code) { code.push(raw); continue; }
      const li = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(raw), hd = /^\s*#{1,6}\s+(.*)$/.exec(raw);
      if (li) { flush(); const tag = li[1] ? 'ol' : 'ul'; if (!list || list.tagName.toLowerCase() !== tag) { list = h(tag); box.append(list); } list.append(h('li', {}, ...inline(li[2]))); continue; }
      list = null;
      if (hd) { flush(); box.append(h('p', { class: 'mdh' }, ...inline(hd[1]))); continue; }
      if (!raw.trim()) { flush(); continue; }
      para.push(raw.trim());
    }
    if (code) box.append(h('pre', { textContent: code.join('\n') }));
    flush();
    return box;
  }

  function sendAsk() {
    const text = draft.trim();
    if (!text || chat.busy) return;
    if (listening) dictate(false);
    chat = { id: 'a' + (++chatSeq), q: text, a: '', status: '', sources: [], error: '', fix: null, busy: true, file: attached };
    draft = ''; attached = null; ansPage = 0; askView = 'chat';
    pet.island('ask', { id: chat.id, text, file: chat.file });
    render();
  }
  // another provider starts afresh too: the old answer came from someone else
  function clearChat() { pet.island('ask-new'); chat = { id: null, q: '', a: '', status: '', sources: [], error: '', fix: null, busy: false, file: null }; ansPage = 0; }
  function newChat() { clearChat(); render(); focusField(); }
  const focusField = () => setTimeout(() => { const e = document.getElementById('askInput'); if (e) e.focus(); }, 0);
  function dictate(on) {
    if (on) {
      dictBase = draft.trim() ? draft.trim() + ' ' : '';
      pet.island('dictate', true).then((ok) => { listening = !!ok; if (!ok) say('Dictation isn\'t available on this computer', true); else render(); });
    } else { pet.island('dictate', false); listening = false; render(); }
  }
  pet.on('island-ask', (m) => {
    if (!m || m.id !== chat.id) return;
    if (m.status) chat.status = m.status;
    if (m.delta) { chat.a += m.delta; chat.status = ''; }
    if (m.done) {
      chat.busy = false; chat.status = '';
      if (m.sources) chat.sources = m.sources;
      if (m.error) { chat.error = m.error; chat.fix = m.fix || null; }
      if (m.partial && !chat.a) chat.a = m.partial;
      return render();
    }
    paintAnswer();
  });
  pet.on('island-dictation', (m) => {
    if (m.text !== undefined) { draft = dictBase + m.text; const e = document.getElementById('askInput'); if (e) e.value = draft; }
    if (m.error) { listening = false; say(m.error, true); }
    else if (m.done) { listening = false; render(); focusField(); }
  });

  // streaming text only redraws the answer (the capybara keeps chewing, buttons stay under the pointer)
  function paintAnswer() {
    const flow = document.getElementById('ask-flow');
    if (!flow) return render();
    flow.textContent = '';
    flow.append(chat.a ? md(chat.a) : h('p', { class: 'thinking', textContent: chat.status || 'Thinking' }));
    layoutAnswer();
  }
  // pages: the answer flows into columns as wide as the box; a page is one column, shown by sliding the flow
  function layoutAnswer() {
    const box = document.getElementById('ask-pages'), flow = document.getElementById('ask-flow');
    if (!box || !flow) return;
    const w = box.clientWidth, gap = 32;
    flow.style.columnWidth = w + 'px'; flow.style.columnGap = gap + 'px';
    ansPages = Math.max(1, Math.round((flow.scrollWidth + gap) / (w + gap)));
    if (ansPage > ansPages - 1) ansPage = ansPages - 1;
    flow.style.transform = `translateX(${-ansPage * (w + gap)}px)`;
    const pager = document.getElementById('ask-pager');
    if (pager) {
      pager.hidden = ansPages < 2;
      pager.querySelector('span').textContent = `${ansPage + 1} of ${ansPages}`;
      pager.querySelector('[data-dir="-1"]').disabled = ansPage === 0;
      pager.querySelector('[data-dir="1"]').disabled = ansPage >= ansPages - 1;
    }
  }
  const pager = (id, i, n, go) => h('span', { class: 'pager', id, hidden: n < 2 },
    h('button', { class: 'iconbtn sm', 'data-dir': '-1', 'aria-label': 'Previous page', disabled: i === 0, onclick: () => go(-1) }, icon('back', 8)),
    h('span', { class: 'tab', textContent: `${i + 1} of ${n}` }),
    h('button', { class: 'iconbtn sm', 'data-dir': '1', 'aria-label': 'Next page', disabled: i >= n - 1, onclick: () => go(1) }, icon('chev', 8)));

  function askPage() {
    if (!askInfo) { loadAsk(); return h('div', { class: 'card askcard' }, h('div', { class: 'empty', textContent: 'One moment…' })); }
    if (!askReady() && askView !== 'models') askView = 'setup';
    if (askView === 'setup') return setupCard();
    if (askView === 'models') return modelsCard();
    return h('div', { class: 'card askcard' }, askTop(), askView === 'shelf' ? shelfMid() : chatMid(), askField());
  }
  function askTop() {
    const p = provider(), claude = p.id === 'anthropic', web = claude && !!(cfg && cfg.askWeb), name = modelName();
    if (askView === 'shelf') {
      const n = askInfo.shelf.length, pages = Math.max(1, Math.ceil(n / SHELF_PER));
      return h('div', { class: 'asktop' },
        h('span', { class: 'withback' }, h('button', { id: 'shelf-back', class: 'iconbtn back', 'aria-label': 'Back to the answer', onclick: () => { askView = 'chat'; shelfSel = null; render(); } }, icon('back', 16)), 'Shelf'),
        h('span', { class: 'sub', textContent: n ? `${n} file${n > 1 ? 's' : ''}` : '' }),
        h('span', { style: { flex: 1 } }),
        pager('shelf-pager', shelfPage, pages, (d) => { shelfPage = Math.min(pages - 1, Math.max(0, shelfPage + d)); render(); }));
    }
    return h('div', { class: 'asktop' },
      h('button', { id: 'ask-model-btn', class: 'answerer', title: 'Choose who answers', onclick: () => { askView = 'setup'; render(); } },
        // "Claude Opus 5.5" already says who; "OpenAI gpt-4o" needs both
        name && name.startsWith(p.name) ? h('b', { textContent: name }) : [h('b', { textContent: p.name }), name ? h('span', { textContent: name }) : h('span', { class: 'warn', textContent: 'Pick a model' })], icon('down', 8)),
      claude ? h('button', { id: 'ask-web', class: 'pilltog' + (web ? ' on' : ''), 'aria-pressed': String(web), title: web ? 'Claude may search the web' : 'No web search', onclick: () => save({ askWeb: !web }) }, icon('globe', 8), 'Web') : null,
      h('span', { style: { flex: 1 } }),
      chat.q ? h('button', { id: 'ask-new', class: 'pilltog', title: 'Start a new conversation', onclick: newChat }, icon('plus', 8), 'New') : null);
  }
  function talker() {   // the capybara answering: two frames, his mouth moves while words arrive
    const look = myLook(), fur = myFur(), err = chat.error && !chat.busy;
    const a = head(fur, { eyeMode: err ? 'squint' : chat.busy ? 'content' : 'happy', mouth: chat.busy ? 'open' : err ? 'none' : 'smile', blush: !err }, 3, false, look);
    const b = head(fur, { eyeMode: 'content', mouth: 'smile', blush: true }, 3, false, look);
    return h('div', { class: 'talker' + (chat.busy ? ' talking' : ''), 'aria-hidden': 'true' }, a, b);
  }
  function chatMid() {
    const p = provider(), name = modelName();
    if (!chat.q) {
      const n = askInfo.shelf.length;
      return h('div', { class: 'askmid hello' }, talker(),
        h('div', { class: 'hellotext' },
          h('h2', { textContent: 'What do you want to know?' }),
          h('div', { class: 'empty', textContent: `${name ? name + ' answers' : p.name + ' answers'}. Drop a file on the notch to ask about it.` }),
          n ? h('button', { id: 'open-shelf', class: 'shelfpeek', onclick: () => { askView = 'shelf'; shelfPage = 0; render(); } },
            ...askInfo.shelf.slice(0, 4).map((x) => fileArt(x, 'mini')), h('span', { textContent: `Shelf, ${n} file${n > 1 ? 's' : ''}` }), icon('chev', 8)) : null));
    }
    const file = chat.file && shelfItem(chat.file);
    const fixBtn = chat.error && chat.fix ? h('button', { id: 'ask-fix', class: 'btn', textContent: chat.fix === 'key' ? 'Check the key' : 'Pick a model', onclick: () => { askView = chat.fix === 'key' ? 'setup' : 'models'; keyEdit = chat.fix === 'key'; render(); } }) : null;
    const flow = h('div', { class: 'flow' + (chat.error ? ' err' : ''), id: 'ask-flow', 'aria-live': 'polite' });
    if (chat.error) { if (chat.a) flow.append(md(chat.a)); flow.append(h('p', { class: 'errline', textContent: chat.error })); }
    else flow.append(chat.a ? md(chat.a) : h('p', { class: 'thinking', textContent: chat.status || 'Thinking' }));
    return h('div', { class: 'askmid' }, talker(),
      h('div', { class: 'answer' },
        h('div', { class: 'askq', title: chat.q }, file ? fileArt(file, 'mini') : null, file ? h('span', { textContent: file.name }) : null, file ? h('span', { class: 'dotsep', textContent: '·' }) : null, h('span', { textContent: chat.q })),
        h('div', { class: 'pages', id: 'ask-pages' }, flow),
        h('div', { class: 'afoot' },
          ...(chat.busy ? [] : chat.sources.map((x) => h('button', { class: 'src', title: x.url, onclick: () => pet.island('open-url', x.url) }, icon('globe', 8), h('span', { textContent: x.title })))),
          fixBtn,
          h('span', { style: { flex: 1 } }),
          pager('ask-pager', ansPage, ansPages, (d) => { ansPage = Math.min(ansPages - 1, Math.max(0, ansPage + d)); layoutAnswer(); }),
          chat.a && !chat.busy ? h('button', { id: 'ask-copy', class: 'iconbtn sm', title: 'Copy the answer', 'aria-label': 'Copy the answer', onclick: () => { navigator.clipboard.writeText(chat.a).catch(() => {}); say('Copied the answer'); } }, icon('copy', 8)) : null)));
  }
  function shelfMid() {
    const list = askInfo.shelf, pages = Math.max(1, Math.ceil(list.length / SHELF_PER));
    if (shelfPage > pages - 1) shelfPage = pages - 1;
    const sel = shelfSel && shelfItem(shelfSel);
    if (!list.length) return h('div', { class: 'askmid hello' }, head(myFur(), { eyeMode: 'content' }, 3, false, myLook()), h('div', { class: 'hellotext' }, h('h2', { textContent: 'The shelf is empty' }), h('div', { class: 'empty', textContent: 'Drag a file onto the notch. He keeps it here so you can ask about it or email it.' })));
    const tile = (x) => h('button', { class: 'tile' + (x.id === shelfSel ? ' on' : '') + (x.id === attached ? ' att' : ''), id: 'tile-' + x.id, title: x.name, 'aria-pressed': String(x.id === shelfSel),
      onclick: () => { shelfSel = shelfSel === x.id ? null : x.id; render(); }, ondblclick: () => attach(x.id) },
      fileArt(x), h('span', { class: 'tname', textContent: x.name }), h('small', { textContent: size(x.size) }));
    return h('div', { class: 'askmid shelfmid' },
      h('div', { class: 'tiles' }, ...list.slice(shelfPage * SHELF_PER, shelfPage * SHELF_PER + SHELF_PER).map(tile)),
      h('div', { class: 'tileacts' }, sel ? [
        h('span', { class: 'tsel', textContent: sel.name }),
        h('button', { id: 'tile-ask', class: 'btn primary', onclick: () => attach(sel.id) }, icon('spark', 8), 'Ask about it'),
        h('button', { id: 'tile-email', class: 'btn', onclick: () => emailFile(sel) }, icon('mail', 8), 'Email'),
        h('button', { id: 'tile-open', class: 'btn', onclick: () => pet.island('shelf-open', sel.id) }, 'Open'),
        h('button', { id: 'tile-remove', class: 'btn danger', onclick: () => removeFile(sel.id) }, 'Remove')]
        : h('span', { class: 'tsel hint', textContent: 'Choose a file to ask about, email or open.' })));
  }
  function attach(id) { attached = id; shelfSel = null; askView = 'chat'; render(); focusField(); }
  function removeFile(id) { pet.island('shelf-remove', id).then((sh) => { if (sh) askInfo.shelf = sh; if (attached === id) attached = null; shelfSel = null; render(); }); }
  function emailFile(x) { pet.island('shelf-email', x.id).then((ok) => say(ok ? 'A new message with the file is open in Mail' : 'That file was moved or deleted', !ok)); }
  function askField() {
    const af = attached && shelfItem(attached);
    return h('div', { class: 'askfield' + (listening ? ' rec' : '') },
      h('button', { id: 'ask-attach', class: 'fbtn', title: 'Attach a file from the shelf', 'aria-label': 'Attach a file from the shelf', 'aria-pressed': String(askView === 'shelf'), onclick: () => { askView = askView === 'shelf' ? 'chat' : 'shelf'; render(); } }, icon('plus', 16)),
      af ? h('span', { class: 'attached', title: af.name }, fileArt(af, 'mini'), h('span', { textContent: af.name }),
        h('button', { class: 'x', 'aria-label': 'Remove ' + af.name, onclick: () => { attached = null; render(); focusField(); } }, icon('x', 8))) : null,
      h('input', { id: 'askInput', type: 'text', maxLength: 4000, value: draft, placeholder: listening ? 'Listening… speak now' : af ? 'Ask about ' + af.name : 'Ask anything', spellcheck: false, 'aria-label': 'Your question',
        onfocus: focusIn, oninput: (e) => { draft = e.target.value; const g = document.getElementById('ask-send'); if (g) g.classList.toggle('ready', !!draft.trim()); }, onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) sendAsk(); } }),
      askInfo.dictation ? h('button', { id: 'ask-mic', class: 'fbtn' + (listening ? ' rec' : ''), title: listening ? 'Stop listening' : 'Dictate', 'aria-label': listening ? 'Stop listening' : 'Dictate', 'aria-pressed': String(listening), onclick: () => dictate(!listening) }, icon('mic', 16)) : null,
      chat.busy ? h('button', { id: 'ask-stop', class: 'go stop', title: 'Stop the answer', 'aria-label': 'Stop the answer', onclick: () => { pet.island('ask-stop'); chat.busy = false; chat.status = ''; render(); } }, icon('stop', 12))
        : h('button', { id: 'ask-send', class: 'go' + (draft.trim() ? ' ready' : ''), title: 'Ask', 'aria-label': 'Ask', onclick: sendAsk }, icon('up', 16)));
  }

  /* who answers: provider, key, model, web search */
  function setupCard() {
    const p = provider(), claude = p.id === 'anthropic', ready = askReady();
    const keyUrl = { anthropic: 'https://console.anthropic.com/settings/keys', openai: 'https://platform.openai.com/api-keys', google: 'https://aistudio.google.com/apikey', openrouter: 'https://openrouter.ai/keys' }[p.id];
    const company = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', openrouter: 'OpenRouter' }[p.id] || p.name;
    const saveKey = () => {
      const e = document.getElementById('ask-key'), v = e ? e.value.trim() : '';
      if (!v) return say('Paste the key first', true);
      pet.island('ask-key', p.id, v).then((i) => {
        if (!i) return say('That doesn\'t look like an API key', true);
        const first = !p.hasKey && !askInfo.providers.some((x) => x.key && x.hasKey);   // the very first key: straight on to asking
        askInfo = i; delete askModels[p.id]; keyEdit = false; say('Key saved');
        if (first) { askView = 'chat'; render(); focusField(); } else render();
      });
    };
    const status = (x) => (!x.key ? 'On this device' : x.hasKey ? 'Key saved' : 'Needs a key');
    const keyRow = !p.key ? null : p.hasKey && !keyEdit
      ? h('div', { class: 'srow' }, h('div', { class: 'l' }, h('b', { textContent: 'API key' }), h('small', { textContent: `Saved and encrypted. Sent only to ${company}` })),
        h('button', { id: 'ask-key-replace', class: 'btn', textContent: 'Replace', onclick: () => { keyEdit = true; render(); setTimeout(() => { const e = document.getElementById('ask-key'); if (e) e.focus(); }, 0); } }),
        h('button', { id: 'ask-key-remove', class: 'btn danger', textContent: 'Remove', onclick: () => pet.island('ask-key', p.id, '').then((i) => { if (i) { askInfo = i; delete askModels[p.id]; say('Key removed'); render(); } }) }))
      : h('div', { class: 'srow' }, h('div', { class: 'l' }, h('b', { textContent: 'API key' }), h('small', { textContent: `Sent only to ${company}, kept encrypted` })),
        h('input', { id: 'ask-key', class: 'tf', type: 'password', maxLength: 400, placeholder: `Paste your ${company} key`, spellcheck: false, autocomplete: 'off', 'aria-label': `${p.name} API key`, onfocus: focusIn, onkeydown: (e) => { if (e.key === 'Enter') saveKey(); if (e.key === 'Escape' && p.hasKey) { keyEdit = false; render(); } } }),
        h('button', { id: 'ask-key-save', class: 'btn primary', textContent: 'Save', onclick: saveKey }),
        keyUrl ? h('button', { id: 'ask-key-get', class: 'btn', textContent: 'Get a key', onclick: () => pet.island('open-url', keyUrl) }) : null);
    const name = modelName();
    return h('div', { class: 'card askcard setup' },
      h('div', { class: 'asktop' },
        ready ? h('span', { class: 'withback' }, h('button', { id: 'ask-back', class: 'iconbtn back', 'aria-label': 'Back to Ask', onclick: () => { askView = 'chat'; keyEdit = false; render(); focusField(); } }, icon('back', 16)), 'Who answers')
          : h('span', { class: 'withback plain' }, 'Set up Ask'),
        h('span', { style: { flex: 1 } }), note.text ? h('span', { class: 'sub' + (note.bad ? ' bad' : ''), role: 'status', textContent: note.text }) : null),
      h('div', { class: 'provs', role: 'radiogroup', 'aria-label': 'Who answers' }, ...askInfo.providers.map((x) => h('button', { id: 'ask-p-' + x.id, class: 'prov' + (x.id === p.id ? ' on' : ''), role: 'radio', 'aria-checked': String(x.id === p.id),
        onclick: () => { if (x.id !== p.id) { keyEdit = false; modelPage = 0; modelFilter = ''; clearChat(); save({ askProvider: x.id, askModel: '' }); } } },
      h('b', { textContent: x.name }), h('small', { class: x.key && !x.hasKey ? '' : 'ok', textContent: status(x) })))),
      keyRow,
      h('div', { class: 'srow' }, h('div', { class: 'l' }, h('b', { textContent: 'Model' }), h('small', { textContent: p.key && !p.hasKey ? 'You can choose once the key is saved' : 'Which of its models answers' })),
        h('button', { id: 'ask-model-pick', class: 'btn picker', disabled: p.key && !p.hasKey, onclick: () => { forgetEmpty(); askView = 'models'; modelPage = 0; modelFilter = ''; render(); setTimeout(() => { const e = document.getElementById('model-filter'); if (e) e.focus(); }, 0); } },
          h('span', { textContent: name || 'Choose' }), icon('chev', 8))),
      claude ? toggle('ask-web-toggle', cfg && cfg.askWeb, 'Search the web', 'Claude may look things up (Anthropic bills each search)', (v) => save({ askWeb: v })) : null);
  }
  function modelsCard() {
    const p = provider(), all = modelsFor(p.id), cur = cfg && cfg.askModel;
    const q = modelFilter.trim().toLowerCase();
    const list = (all || []).filter((m) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
    // offer the typed text as a model of its own when nothing matches, or when it looks like a model id (llama3:8b, org/model)
    const custom = q && !(all || []).some((m) => m.id.toLowerCase() === q) && (!list.length || (/[-:/.]/.test(q) && !/\s/.test(q))) ? modelFilter.trim() : null;
    const items = [...(custom ? [{ id: custom, name: `Use “${custom}”`, custom: true }] : []), ...list];
    const pages = Math.max(1, Math.ceil(items.length / MODELS_PER));
    if (modelPage > pages - 1) modelPage = pages - 1;
    const pick = (id) => { save({ askModel: id }); askView = 'setup'; render(); };
    const cell = (m) => h('button', { class: 'mcell' + (m.id === cur ? ' on' : '') + (m.custom ? ' custom' : ''), title: m.id, onclick: () => pick(m.id) },
      h('b', { textContent: m.name }), m.custom || m.name === m.id ? null : h('small', { textContent: m.id }), m.id === cur ? h('span', { class: 'tick' }, icon('check', 8, 'var(--carrot)')) : null);
    return h('div', { class: 'card askcard models' },
      h('div', { class: 'asktop' },
        h('span', { class: 'withback' }, h('button', { id: 'models-back', class: 'iconbtn back', 'aria-label': 'Back', onclick: () => { askView = 'setup'; render(); } }, icon('back', 16)), p.name + ' models'),
        h('input', { id: 'model-filter', class: 'tf', type: 'text', maxLength: 200, value: modelFilter, placeholder: 'Find or type a model', spellcheck: false, 'aria-label': 'Find a model',
          onfocus: focusIn, oninput: (e) => { modelFilter = e.target.value; modelPage = 0; render(); }, onkeydown: (e) => { if (e.key === 'Enter' && items[0]) pick(items[0].id); } }),
        h('span', { style: { flex: 1 } }),
        all ? h('span', { class: 'sub', textContent: q ? `${list.length} match${list.length === 1 ? '' : 'es'}` : `${all.length} models` }) : null,
        pager('models-pager', modelPage, pages, (d) => { modelPage = Math.min(pages - 1, Math.max(0, modelPage + d)); render(); })),
      !all ? h('div', { class: 'empty', textContent: 'Asking ' + p.name + ' for its models…' })
        : !items.length ? h('div', { class: 'empty', textContent: p.key ? 'No models came back. Check the key, or type a model name above.' : `${p.name} isn't running, or has no models yet. Type a model name above.` })
          : h('div', { class: 'mgrid' }, ...items.slice(modelPage * MODELS_PER, modelPage * MODELS_PER + MODELS_PER).map(cell)));
  }
  // a refresh after the window is laid out: answer pages need real widths
  function afterAskRender() { if (page === 'ask' && view === 'open') layoutAnswer(); }

  /* ---------- a file dropped on the notch: he eats it, and it lands on the shelf ---------- */
  let dropping = null;   // { phase: 'hover' | 'eating' | 'done', ids, name }
  function dropCard() {
    const d = dropping, eating = d.phase === 'eating';
    const it = d.ids && d.ids.length && shelfItem(d.ids[0]);
    const a = head(myFur(), { eyeMode: d.phase === 'done' ? 'happy' : 'content', mouth: d.phase === 'done' ? 'smile' : 'open', blush: true }, 4, false, myLook());
    const b = head(myFur(), { eyeMode: 'happy', mouth: 'smile', blush: true }, 4, false, myLook());
    const more = d.ids && d.ids.length > 1 ? ` and ${d.ids.length - 1} more` : '';
    return h('div', { class: 'card ask dropcard ' + d.phase, role: 'status' },
      h('div', { class: 'munch' + (eating ? ' talking' : ''), 'aria-hidden': 'true' }, a, eating ? b : null, d.phase !== 'done' ? h('span', { class: 'snack' }, d.art || fileArt(null)) : null),
      h('div', { class: 'askbody' },
        d.phase === 'hover' ? [h('h2', { textContent: 'Feed it to him' }), h('div', { class: 'qtext', textContent: 'Let go to drop it. He keeps files on the shelf so you can ask about them or email them.' })]
          : eating ? [h('h2', { textContent: 'Munch munch' }), h('div', { class: 'qtext', textContent: d.name || '' })]
            : !it ? [h('h2', { textContent: 'He couldn\'t eat that' }), h('div', { class: 'qtext', textContent: 'Only files work, not folders.' }), h('div', { class: 'decide' }, h('button', { id: 'drop-ok', class: 'dbtn', textContent: 'OK', onclick: () => { dropping = null; render(); } }))]
              : [h('h2', { textContent: 'Got it' }), h('div', { class: 'qtext', textContent: it.name + more + (more ? ' are' : ' is') + ' on the shelf.' }),
                h('div', { class: 'decide' },
                  h('button', { id: 'drop-ask', class: 'dbtn light', textContent: 'Ask about it', onclick: () => { dropping = null; page = 'ask'; attach(it.id); } }),
                  h('button', { id: 'drop-email', class: 'dbtn', textContent: 'Email it', onclick: () => { dropping = null; emailFile(it); render(); } }),
                  h('button', { id: 'drop-ok', class: 'dbtn', textContent: 'Done', onclick: () => { dropping = null; render(); } }))]));
  }
  // a file is being dragged over the island: keep the mouse until it's dropped or really leaves (the page hears no
  // pointer moves during a drag, so the usual inside/outside logic can't tell)
  let dragOverAt = 0;
  function startDrop() {
    dragOverAt = Date.now();
    pet.island('mouse', true);
    if (dropping) return;
    dropping = { phase: 'hover' }; view = 'open'; engaged = true; lastActivity = Date.now(); if (!askInfo) loadAsk(); render();
  }
  function dropPaths(paths) {
    paths = (paths || []).filter(Boolean);
    if (!paths.length) { dropping = { phase: 'done', ids: [] }; view = 'open'; engaged = true; render(); return; }
    view = 'open'; engaged = true;
    pet.island('drop', paths).then((r) => {
      if (r) { askInfo = askInfo || { providers: [], shelf: [], dictation: false }; askInfo.shelf = r.shelf; }
      const first = r && r.added.length && r.shelf.find((x) => x.id === r.added[0]);
      dropping = { phase: 'eating', name: first ? first.name : paths[0].split(/[\\/]/).pop(), art: first ? fileArt(first) : null, ids: r ? r.added : [] };
      render();
      setTimeout(() => { if (dropping && dropping.phase === 'eating') { dropping = { phase: 'done', ids: dropping.ids }; render(); } }, 1100);   // long enough to see him chew
    });
  }
  window.__dropPaths = dropPaths;   // tests: the same path a real drop takes, with files the test made
  const filesDrag = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  document.addEventListener('dragenter', (e) => { if (filesDrag(e)) { e.preventDefault(); startDrop(); } });
  document.addEventListener('dragover', (e) => { if (filesDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; dragOverAt = Date.now(); } });
  // a redraw under the pointer also fires dragleave: only a drag that has stopped moving over the window has left
  document.addEventListener('dragleave', () => {
    if (!dropping || dropping.phase !== 'hover') return;
    setTimeout(() => { if (dropping && dropping.phase === 'hover' && Date.now() - dragOverAt > 280) { dropping = null; pet.island('mouse', inside); close(); } }, 320);
  });
  document.addEventListener('drop', (e) => { e.preventDefault(); if (filesDrag(e)) { dropPaths([...e.dataTransfer.files].map((f) => pet.pathFor(f))); pet.island('mouse', inside); } });
  // the app saw a press carried over the notch; if it's a file drag the dragenter above opens the drop card
  // the press ended; the drop itself may still be on its way, so give it a moment before putting the card away
  pet.on('island-drag', (over) => { if (!over) setTimeout(() => { if (dropping && dropping.phase === 'hover') { dropping = null; pet.island('mouse', inside); if (!inside) close(); else render(); } else if (!dropping) pet.island('mouse', inside); }, 350); });

  /* ---------- now playing: Spotify, YouTube, any player (nowplaying.js in the app) ---------- */
  let nowP = null;   // { source, app, browser, title, artist, album, duration, elapsed, at, playing, art, canSeek, extras }
  const nowShown = () => !!(nowP && cfg && cfg.nowPlaying !== false);
  const playingNow = () => nowShown() && nowP.playing;
  // the Now tab is always there (music on in Settings), on a Mac and on Windows: what starts playing shows in it straight away
  const nowTab = () => (env.platform === 'darwin' || env.platform === 'win32') && !!cfg && cfg.nowPlaying !== false;
  const SOURCE = { spotify: ['Spotify', '#1ed760'], youtube: ['YouTube', '#ff4e45'], music: ['Music', '#fa586a'], browser: ['', '#8ab4f8'], app: ['', 'var(--carrot)'] };
  const srcColor = (s) => (SOURCE[s] || SOURCE.app)[1];
  const srcLabel = (n) => n.source === 'youtube' ? (n.ytMusic ? 'YouTube Music' : 'YouTube') + (n.browser ? ' · ' + n.browser : '') : (SOURCE[n.source] || SOURCE.app)[0] || n.browser || n.app || 'Playing';
  const bars = (src) => h('span', { class: 'bars', style: { '--c': srcColor(src) }, 'aria-label': 'Playing' }, h('i'), h('i'), h('i'), h('i'));
  const mmss = (t) => { t = Math.max(0, Math.round(t || 0)); return t >= 3600 ? `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  const nowAt = () => (!nowP ? 0 : Math.min(nowP.duration || Infinity, (nowP.elapsed || 0) + (nowP.playing ? (Date.now() - (nowP.at || Date.now())) / 1000 : 0)));
  function refreshNow() { pet.island('now-get').then((n) => { if (n) { nowP = n; if (page === 'now') render(); } }).catch(() => {}); }
  pet.on('island-now', (n) => {
    const had = !!nowP;
    nowP = n && (n.title || n.playing) ? { ...n, extras: n.extras || (nowP && nowP.extras) } : null;
    if (nowP && nowP.source === 'spotify') refreshNow();   // shuffle, repeat and volume come with the full reading
    render();
  });
  const nowCmd = (c, arg) => () => { pet.island('now-cmd', c, arg); if (c === 'toggle' && nowP) { nowP = { ...nowP, elapsed: nowAt(), at: Date.now(), playing: !nowP.playing }; render(); } };
  function nowPage() {
    if (!nowP) return h('div', { class: 'card nowcard idle' }, h('div', { class: 'nowart-wrap' }, h('div', { class: 'nowart empty' }, icon('note', 32, 'var(--sub)')), h('span', { class: 'nowpet', 'aria-hidden': 'true' }, head(myFur(), { headphones: true, eyeMode: 'open' }, 2, false, myLook()))),
      h('div', { class: 'nowmain' }, h('h2', { class: 'nowtitle', textContent: 'Nothing is playing' }), h('div', { class: 'nowsub', textContent: 'Play something in Spotify, Music, YouTube or any app, and it shows up here.' })));
    const n = nowP, video = n.source === 'youtube' || n.source === 'browser', c = srcColor(n.source), ex = n.source === 'spotify' && n.extras;
    const art = n.art ? h('img', { class: 'nowart' + (video ? ' wide' : ''), src: n.art, alt: '' })
      : h('div', { class: 'nowart empty' + (video ? ' wide' : ''), style: { '--c': c } }, icon('note', 32, c));
    const t = nowAt(), d = n.duration || 0;
    const seekTo = (e) => { if (!n.canSeek || !d) return; const r = e.currentTarget.getBoundingClientRect(); const target = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d; pet.island('now-cmd', 'seek', target - nowAt()); nowP = { ...nowP, elapsed: target, at: Date.now() }; render(); };
    const btn = (id, ic, label, fn, cls = '') => h('button', { id, class: 'nbtn ' + cls, title: label, 'aria-label': label, onclick: fn }, icon(ic, 16));
    return h('div', { class: 'card nowcard', style: { '--c': c } },
      h('div', { class: 'nowart-wrap' }, art, h('span', { class: 'nowpet', 'aria-hidden': 'true' }, head(myFur(), { headphones: true, eyeMode: n.playing ? 'content' : 'open', mouth: n.playing ? 'smile' : 'none' }, 2, false, myLook()))),
      h('div', { class: 'nowmain' },
        h('div', { class: 'nowtop' },
          h('div', { class: 'nowtext' },
            h('div', { class: 'nowsrc' }, h('i', { class: 'dot', style: { background: c } }), h('span', { textContent: srcLabel(n) })),
            h('h2', { class: 'nowtitle', title: n.title || '', textContent: n.title || (n.app ? n.app + ' is playing' : 'Playing') }),
            h('div', { class: 'nowsub', textContent: [n.artist, n.album].filter(Boolean).join(' · ') || (video ? (n.channel || 'Video') : '') })),
          h('button', { id: 'now-open', class: 'pilltog', title: 'Open ' + (n.browser || n.app || 'the app'), onclick: () => pet.island('now-open') }, 'Open', icon('chev', 8))),
        d ? h('div', { class: 'nowprog' },
          h('span', { class: 'tab', id: 'now-t', textContent: mmss(t) }),
          h('div', { class: 'track' + (n.canSeek ? ' seekable' : ''), id: 'now-track', role: 'slider', 'aria-label': 'Position', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(d)), 'aria-valuenow': String(Math.round(t)), onclick: seekTo },
            h('i', { id: 'now-fill', style: { width: (100 * t / d).toFixed(2) + '%' } })),
          h('span', { class: 'tab', id: 'now-left', textContent: '-' + mmss(d - t) })) : h('div', { class: 'nowprog' }),
        h('div', { class: 'nowctl' },
          btn('now-prev', 'prev', 'Previous', nowCmd('previous')),
          video && n.canSeek ? btn('now-rew', 'rew', 'Back 10 seconds', nowCmd('seek', -10)) : null,
          h('button', { id: 'now-toggle', class: 'nplay', title: n.playing ? 'Pause' : 'Play', 'aria-label': n.playing ? 'Pause' : 'Play', onclick: nowCmd('toggle') }, icon(n.playing ? 'pause' : 'play', 16)),
          video && n.canSeek ? btn('now-fwd', 'fwd', 'Forward 10 seconds', nowCmd('seek', 10)) : null,
          btn('now-next', 'next', 'Next', nowCmd('next')),
          h('span', { style: { flex: 1 } }),
          ex ? [
            btn('now-shuffle', 'shuffle', ex.shuffle ? 'Shuffle on' : 'Shuffle off', () => pet.island('now-extra', 'shuffle').then((x) => { if (x) { nowP.extras = x; render(); } }), ex.shuffle ? 'on' : ''),
            btn('now-repeat', 'repeat', ex.repeat ? 'Repeat on' : 'Repeat off', () => pet.island('now-extra', 'repeat').then((x) => { if (x) { nowP.extras = x; render(); } }), ex.repeat ? 'on' : ''),
            h('span', { class: 'nvol', role: 'group', 'aria-label': 'Spotify volume' },
              h('button', { id: 'now-vol-down', 'aria-label': 'Quieter', onclick: () => pet.island('now-extra', 'volume', ex.volume - 10).then((x) => { if (x) { nowP.extras = x; render(); } }) }, icon('minus', 8)),
              icon('vol', 8), h('span', { class: 'tab', id: 'now-vol', textContent: ex.volume + '%' }),
              h('button', { id: 'now-vol-up', 'aria-label': 'Louder', onclick: () => pet.island('now-extra', 'volume', ex.volume + 10).then((x) => { if (x) { nowP.extras = x; render(); } }) }, icon('plus', 8)))] : null)));
  }
  // the clock and the bar move by themselves (no redraw)
  setInterval(() => {
    if (!nowP || view !== 'open' || page !== 'now') return;
    const t = nowAt(), d = nowP.duration || 0, a = document.getElementById('now-t'), b = document.getElementById('now-left'), f = document.getElementById('now-fill');
    if (a) a.textContent = mmss(t); if (b) b.textContent = '-' + mmss(d - t); if (f && d) f.style.width = (100 * t / d).toFixed(2) + '%';
  }, 500);

  /* ---------- friends: who's around on the left, the chat with one of them on the right ---------- */
  // nothing scrolls: the rail pages 4 friends at a time, the chat as many lines as fit (Earlier / Latest)
  const RAIL = 4, SHOWN = 8;
  const REACTS = [['+1', null], ['heart', 'hearts'], ['haha', 'haha'], ['wow', 'wow']];
  const ACT_DONE = { wave: 'waved', poke: 'poked', snack: 'threw a snack', hearts: 'sent hearts', visit: 'came to visit' };
  let railPage = 0, chatBack = 0, reactOn = null, fitted = SHOWN;
  const chatOf = (id) => (S.friends.chats || {})[id] || [];
  const lastAt = (id) => { const c = chatOf(id); return c.length ? c[c.length - 1].at : 0; };
  const hm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const reactIcon = (k, size = 8) => { const ic = (REACTS.find(([x]) => x === k) || [])[1]; return ic ? icon(ic, size) : h('span', { textContent: '+1' }); };

  function friendsPage() {
    const F = S.friends;
    if (!F.enabled) {
      return h('div', { class: 'card hero' }, head(myFur(), { eyeMode: 'happy', mouth: 'smile' }, 4, false, myLook()),
        h('div', {}, h('h2', { textContent: 'Capybaras are better together' }),
          h('div', { class: 'empty', textContent: 'Friends\' capybaras can wave, poke and message yours. Only people you both say yes to can reach you, and only you two can read what you send. Turning this on sends your name and a friend code to the Capybara Pet friends server.' }),
          h('button', { class: 'btn primary', style: { marginTop: '12px' }, textContent: 'Turn on friends', onclick: () => pet.friends('enable') })));
    }
    if (F.moved) {
      return h('div', { class: 'card hero' }, head(myFur(), { eyeMode: 'content' }, 4, false, myLook()),
        h('div', {}, h('h2', { textContent: 'Your friends are on your other computer' }),
          h('div', { class: 'empty', textContent: 'Friends live on one computer at a time. You can start fresh here: your other computer keeps its friends, and you add them again with their codes.' }),
          h('button', { id: 'friends-here', class: 'btn primary', style: { marginTop: '12px' }, textContent: 'Start fresh here', onclick: () => pet.friends('takeover') })));
    }
    if (fsub === 'add' || !F.friends.length) return addCard();
    const list = [...F.friends].sort((a, b) => (b.online - a.online) || (lastAt(b.id) - lastAt(a.id)) || a.name.localeCompare(b.name));
    if (!friend(friendId)) { friendId = [...list].sort((a, b) => lastAt(b.id) - lastAt(a.id))[0].id; chatBack = 0; }
    const pages = Math.ceil(list.length / RAIL);
    railPage = Math.min(railPage, pages - 1);
    const reqs = F.requests.length;
    return h('div', { class: 'card chatcard' },
      h('div', { class: 'rail' },
        ...list.slice(railPage * RAIL, railPage * RAIL + RAIL).map(railRow),
        h('div', { class: 'railfoot' },
          h('button', { id: 'friends-add', class: 'railbtn', onclick: () => { fsub = 'add'; render(); } }, icon('plus', 8), reqs ? `Requests ${reqs}` : 'Add', reqs ? h('span', { class: 'badge' }) : null),
          pages > 1 ? h('div', { class: 'fpager' },
            h('button', { class: 'iconbtn sm', 'aria-label': 'Previous friends', disabled: railPage === 0, onclick: () => { railPage--; render(); } }, icon('back', 8)),
            h('span', { class: 'tab', textContent: `${railPage + 1}/${pages}` }),
            h('button', { class: 'iconbtn sm', 'aria-label': 'More friends', disabled: railPage >= pages - 1, onclick: () => { railPage++; render(); } }, icon('chev', 8))) : null)),
      thread(friend(friendId)));
  }
  function railRow(f) {
    const st = statusOf(f), on = f.id === friendId;
    return h('button', { class: 'pal' + (on ? ' on' : ''), title: f.name, 'aria-label': `${f.name}, ${st.label}`, 'aria-current': on ? 'true' : 'false', onclick: () => openFriend(f.id) },
      h('span', { class: 'hd' }, faceOf(f, 2)),
      h('span', { class: 'meta' }, h('b', { textContent: f.name }),
        h('small', { style: { color: f.online && !f.muted ? st.c : '' } }, dot(st.c, 5), f.muted ? 'Muted' : f.online || !f.seen ? st.label : since(f.seen))),
      unread[f.id] ? h('span', { class: 'un', textContent: String(unread[f.id]) }) : null);
  }
  function requestRow(r) {
    return h('div', { class: 'req' }, faceOf(r, 2),
      h('div', { class: 't' }, h('b', { textContent: r.name }), h('span', { textContent: 'wants to be friends' })),
      h('button', { class: 'btn', textContent: 'Decline', onclick: () => pet.friends('decline', r.id) }),
      h('button', { class: 'btn primary', textContent: 'Accept', onclick: () => pet.friends('accept', r.id) }));
  }
  function openFriend(id) { friendId = id; delete unread[id]; page = userPage = 'friends'; fsub = 'chat'; chatBack = 0; reactOn = null; const i = S.friends.friends.findIndex((f) => f.id === id); render(); }
  const backBtn = () => h('button', { class: 'iconbtn back', 'aria-label': 'Back to friends', onclick: () => { fsub = 'chat'; render(); } }, icon('back', 16));

  function thread(f) {
    const st = statusOf(f), sub = fsub === 'more' || fsub === 'verify' ? fsub : 'chat';
    const lock = f.changed ? h('button', { id: 'friend-key', class: 'tpill warn', title: 'Their safety code changed. Compare it again.', onclick: () => { fsub = 'verify'; render(); } }, icon('lock', 8), 'Key changed')
      : h('button', { id: 'friend-key', class: 'tpill' + (f.verified ? ' ok' : ''), title: f.verified ? 'You compared safety codes: nobody is in between.' : 'End-to-end encrypted. Compare safety codes to be sure.', onclick: () => { fsub = 'verify'; render(); } }, icon(f.verified ? 'check' : 'lock', 8), f.verified ? 'Verified' : 'Encrypted');
    return h('div', { class: 'thread' },
      h('div', { class: 'thead' },
        h('b', { textContent: f.name, title: f.name }),
        h('span', { class: 'st', style: { color: f.online ? st.c : '' } }, f.online || !f.seen ? st.label : 'Seen ' + since(f.seen)),
        h('span', { class: 'right' },
          sub === 'chat' ? h('button', { id: 'chat-earlier', class: 'earlier', hidden: chatOf(f.id).length - chatBack <= SHOWN, onclick: () => { chatBack += fitted; reactOn = null; render(); } }, icon('down', 8), 'Earlier') : null,
          sub === 'chat' && chatBack ? h('button', { id: 'chat-latest', class: 'earlier', onclick: () => { chatBack = 0; render(); } }, 'Latest') : null,
          lock,
          h('button', { id: 'friend-more', class: 'iconbtn sm' + (sub === 'more' ? ' on' : ''), 'aria-label': sub === 'chat' ? `More for ${f.name}` : 'Back to the chat', 'aria-expanded': String(sub === 'more'), onclick: () => { fsub = sub === 'chat' ? 'more' : 'chat'; render(); } }, icon(sub === 'chat' ? 'dots' : 'x', 8)))),
      sub === 'more' ? morePane(f) : sub === 'verify' ? verifyPane(f) : messages(f),
      sub === 'chat' ? compose(f) : null,
      h('div', { class: 'note' + (note.bad ? ' bad' : ''), role: 'status', textContent: note.text }));
  }
  function messages(f) {
    const all = chatOf(f.id), end = Math.max(0, all.length - chatBack), lines = all.slice(Math.max(0, end - SHOWN), end), kids = [];
    if (!all.length) kids.push(h('div', { class: 'quiet', textContent: f.ready ? `Say hi to ${f.name}. Only you two can read this, and it's gone after 7 days.` : `${f.name} needs to update Capybara Pet before you can chat.` }));
    for (const l of lines) {
      if (l.k !== 'message') { kids.push(h('div', { class: 'act' }, icon(l.k === 'visit' ? 'home' : l.k, 8), l.k === 'visit' && l.me ? `You visited ${f.name}` : `${l.me ? 'You' : f.name} ${ACT_DONE[l.k] || 'said hi'}`, h('time', { textContent: hm(l.at) }))); continue; }
      const r = l.me ? (l.rx || {}).them : (l.rx || {}).me;
      const bub = h(l.me ? 'div' : 'button', { class: 'bub' + (l.me ? ' me' : '') + (reactOn === l.id ? ' picking' : ''), title: hm(l.at), 'aria-label': l.me ? undefined : `React to: ${l.x}`, 'aria-expanded': l.me ? undefined : String(reactOn === l.id), onclick: l.me ? undefined : () => { reactOn = reactOn === l.id ? null : l.id; render(); } },
        h('span', { textContent: l.x }), r ? h('span', { class: 'rx', title: r }, reactIcon(r)) : null);
      // their messages: click to react; the reactions open beside the bubble, so nothing moves
      kids.push(l.me ? bub : h('div', { class: 'brow' }, bub, reactOn === l.id ? h('div', { class: 'reactbar', role: 'group', 'aria-label': 'Reactions' }, ...REACTS.map(([k]) => h('button', { 'aria-label': k, 'aria-pressed': String(r === k),
        onclick: () => { pet.friends('react', f.id, l.id, r === k ? '' : k); reactOn = null; render(); } }, reactIcon(k, 16)))) : null));
    }
    const last = all[all.length - 1];
    if (!chatBack && last && last.me && last.st && last.st !== 'sent') kids.push(h('div', { class: 'rcpt' + (last.st === 'failed' ? ' bad' : ''), textContent: { sending: 'Sending…', waiting: `${f.name} gets it when they're back`, failed: 'Not delivered' }[last.st] || '' }));
    return h('div', { class: 'cmsgs' }, ...kids);
  }
  // after drawing: drop the oldest lines until the chat fits (a long message takes two lines), and page by what fit
  function fitChat() {
    const box = root.querySelector('.cmsgs');
    if (!box) return;
    const lines = () => [...box.children].filter((e) => e.matches('.bub, .act, .brow'));
    let n = lines().length;
    const over = () => box.firstElementChild && box.firstElementChild.offsetTop < 0;   // lines grow upward from the bottom (offsetTop ignores the opening animation)
    while (over() && lines().length > 1) {
      const e = document.getElementById('chat-earlier'); if (e) e.hidden = false;
      lines()[0].remove(); n--;
    }
    fitted = Math.max(1, n);
  }
  function compose(f) {
    const go = () => document.getElementById('say-go');
    const changed = (i) => { const n = i.value.length, g = go(), left = document.getElementById('say-left'); if (g) g.classList.toggle('ready', !!i.value.trim()); if (left) left.textContent = n >= 60 ? String(80 - n) : ''; };
    const send = () => { const i = document.getElementById('sayInput'), t = i.value.trim(), cool = ((friend(f.id) || f).cool || {}).message; if (!t || !f.ready) return; if (cool && cool.at > Date.now()) return say('One moment, then press Enter again.', true); pet.friends('send', f.id, 'message', t); i.value = ''; changed(i); chatBack = 0; };
    return h('div', { class: 'compose' },
      h('div', { class: 'quick' }, ...ACTS.map(([k, text]) => h('button', { class: 'fbtn', 'data-kind': k, 'data-off': f.ready ? '' : '1', 'aria-label': text, title: text, disabled: !f.ready, onclick: () => { pet.friends('send', f.id, k); chatBack = 0; } }, icon(k, 16))),
        // your capybara goes over to theirs (they're asked the first time)
        h('button', { id: 'friend-visit', class: 'fbtn', 'data-kind': 'visit', 'data-off': f.ready && f.online ? '' : '1', 'aria-label': `Visit ${f.name}`, title: f.online ? `Visit ${f.name}` : `${f.name} is offline`, disabled: !f.ready || !f.online, onclick: () => { pet.friends('send', f.id, 'visit'); chatBack = 0; say(`Your capybara went over to ${f.name}.`); } }, icon('home', 16))),
      h('div', { class: 'askfield sayfield' },
        h('input', { id: 'sayInput', type: 'text', maxLength: 80, dataset: { draft: 'say:' + f.id }, disabled: !f.ready, placeholder: f.online ? `Message ${f.name}` : `${f.name} gets it when back`, spellcheck: false, autocomplete: 'off', 'aria-label': `Message to ${f.name}`,
          onfocus: focusIn, oninput: (e) => changed(e.target), onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) send(); } }),
        h('span', { id: 'say-left', class: 'sayleft tab', 'aria-live': 'polite' }),
        h('button', { id: 'say-go', class: 'go', 'data-kind': 'message', 'data-off': f.ready ? '' : '1', 'aria-label': 'Send', disabled: !f.ready, onclick: send }, icon('up', 16))));
  }
  // cooldowns: a button that was just used fills back up as a ring and can't be pressed until it's full
  setInterval(() => {
    const f = view === 'open' && page === 'friends' && friend(friendId);
    if (!f) return;
    const now = Date.now();
    root.querySelectorAll('[data-kind]').forEach((b) => {
      const c = (f.cool || {})[b.dataset.kind], left = c ? c.at - now : 0;
      b.classList.toggle('cool', left > 0);
      b.style.setProperty('--p', left > 0 ? (1 - left / c.gap).toFixed(3) : '1');
      b.disabled = b.dataset.off === '1' || left > 0;
      if (b.dataset.kind === 'visit' && left > 0) b.title = `You can visit ${f.name} again in ${Math.ceil(left / 60000)} min`;
    });
  }, 200);
  function morePane(f) {
    const row = (id, title, sub, btn) => h('div', { class: 'mrow' }, h('b', { textContent: title }), sub ? h('small', { textContent: sub }) : null, btn);
    return h('div', { class: 'fmore' },
      row('mute', f.muted ? 'Muted' : 'Mute', f.muted ? 'Their messages wait here quietly' : 'Nothing pops up for their messages',
        h('button', { id: 'friend-mute', class: 'sw', role: 'switch', 'aria-checked': String(!!f.muted), 'aria-label': 'Mute ' + f.name, onclick: () => pet.friends('mute', f.id, !f.muted) })),
      row('visits', 'Visits', f.visits ? `${f.name}'s capybara can come over` : `${f.name} asks first`,
        h('button', { id: 'friend-visits', class: 'sw', role: 'switch', 'aria-checked': String(!!f.visits), 'aria-label': 'Allow visits from ' + f.name, onclick: () => pet.friends('allowVisits', f.id, !f.visits) })),
      row('safety', 'Safety code', f.verified ? 'Verified' : 'Compare it with ' + f.name, h('button', { class: 'btn', textContent: 'Compare', onclick: () => { fsub = 'verify'; render(); } })),
      row('leave', 'This chat', 'Block also stops new requests',
        h('div', { class: 'links' },
          confirmBtn('clear-' + f.id, 'Clear', 'Sure?', () => { pet.friends('clear', f.id); fsub = 'chat'; render(); }, 'btn'),
          confirmBtn('remove-' + f.id, 'Remove', 'Sure?', () => { pet.friends('remove', f.id); fsub = 'chat'; friendId = null; render(); }, 'btn'),
          confirmBtn('block-' + f.id, 'Block', 'Sure?', () => { pet.friends('block', f.id); fsub = 'chat'; friendId = null; render(); }, 'btn danger'))));
  }
  function verifyPane(f) {
    return h('div', { class: 'verify' },
      h('div', { class: 'codes', 'aria-label': 'Safety code ' + f.safety }, f.safety || '…'),
      h('div', { class: 'vside' },
        h('div', { class: 'vtext', textContent: f.changed ? `${f.name}'s key changed, probably a new computer. Check the code again on a call or in person.` : `The same 20 digits show on ${f.name}'s island. If they match, nobody can read your chats but you two.` }),
        h('div', { class: 'vbtns' },
          f.verified && !f.changed ? h('button', { id: 'verify-undo', class: 'btn', textContent: 'Unmark', onclick: () => { pet.friends('verify', f.id, false); fsub = 'chat'; render(); } })
            : h('button', { id: 'verify-yes', class: 'btn primary', textContent: 'They match', onclick: () => { pet.friends('verify', f.id, true); fsub = 'chat'; render(); } }),
          h('button', { class: 'btn', textContent: 'Not now', onclick: () => { fsub = 'chat'; render(); } }))));
  }
  const inviteLink = (code) => 'https://capybarapet.app/f/?c=' + String(code).replace(/^CAPY-/, '');
  function addCard() {
    const F = S.friends, code = F.me ? F.me.code : '…';
    const add = () => { const i = document.getElementById('codeInput'), c = i.value.trim(); if (!c) return; pet.friends('add', c); i.value = ''; };
    return h('div', { class: 'card' },
      h('div', { class: 'ctitle' }, h('span', { class: 'withback' + (F.friends.length ? '' : ' solo') }, F.friends.length ? backBtn() : null, F.friends.length ? 'Add a friend' : 'Your first friend'), h('span', { class: 'note' + (note.bad ? ' bad' : ''), role: 'status', textContent: note.text })),
      h('div', { class: 'two' },
        h('div', {}, h('div', { class: 'lab' }, 'Your code: send it to a friend', confirmBtn('newcode', 'New code', 'Old one stops working. Sure?', () => pet.friends('newCode'), 'linkbtn')),
          h('div', { class: 'line' }, h('div', { class: 'code mycode', textContent: code }),
            h('button', { id: 'copy-invite', class: 'btn', title: 'A link that opens Capybara Pet with your code filled in', onclick: async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(inviteLink(code)); b.lastChild.textContent = 'Link copied'; } catch (err) { say('Select the code and copy it.', true); } } }, icon('copy', 8), h('span', { textContent: 'Copy link' })),
            )),
        h('div', {}, h('div', { class: 'lab', textContent: 'Or paste theirs' }),
          h('div', { class: 'line' }, h('input', { id: 'codeInput', class: 'tf', type: 'text', maxLength: 60, placeholder: 'CAPY-… or their link', spellcheck: false, 'aria-label': 'Friend\'s code', onfocus: focusIn, onkeydown: (e) => { if (e.key === 'Enter') add(); } }),
            h('button', { class: 'btn primary', textContent: 'Add', onclick: add })))),
      F.requests.length || F.sent.length ? h('div', { class: 'reqs' }, ...F.requests.map(requestRow), ...F.sent.map((r) => h('div', { class: 'hint', textContent: `Waiting for ${r.name} to accept.` }))) : null);
  }

  /* ---------- settings: categories on the left, one pane on the right ---------- */
  const saveTimers = {};
  function save(patch, delay = 0) {
    Object.assign(cfg, patch);
    const key = Object.keys(patch).join(',');
    clearTimeout(saveTimers[key]);
    saveTimers[key] = setTimeout(() => pet.saveSettings(patch), delay);
    render();
  }
  const text = (key, value, delay = 400) => { cfg[key] = value; clearTimeout(saveTimers[key]); saveTimers[key] = setTimeout(() => pet.saveSettings({ [key]: value.trim() }), delay); };
  const lbl = (id, title, sub) => h('div', { class: 'l', id: id + '-l', title: sub || undefined }, h('b', { textContent: title }), sub ? h('small', { textContent: sub }) : null);
  const toggle = (id, on, title, sub, onChange) => h('div', { class: 'row' }, lbl(id, title, sub),
    h('button', { id, class: 'sw', role: 'switch', 'aria-checked': String(!!on), 'aria-labelledby': id + '-l', onclick: () => onChange(!on) }));
  const stepper = (id, title, sub, value, { min, max, step = 1, unit = 'min', off }, onChange) => h('div', { class: 'row' }, lbl(id, title, sub),
    h('div', { class: 'step', role: 'group', 'aria-labelledby': id + '-l' },
      h('button', { id: id + '-minus', 'aria-label': 'Less', disabled: value <= min, onclick: () => onChange(Math.max(min, value - step)) }, icon('minus', 8)),
      h('span', { id, textContent: off && value === 0 ? 'Off' : `${value} ${unit}` }),
      h('button', { id: id + '-plus', 'aria-label': 'More', disabled: value >= max, onclick: () => onChange(Math.min(max, value + step)) }, icon('plus', 8))));
  const segmented = (id, title, value, opts, onChange) => h('div', { class: 'row' }, lbl(id, title),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': id + '-l' }, ...opts.map(([v, l]) => h('button', { id: `${id}-${v}`, class: value === v ? 'on' : '', role: 'radio', 'aria-checked': String(value === v), onclick: () => onChange(v) }, l))));
  let lastSwatch = null;   // the colour row you touched last (cheeks: the preview blushes)
  function swatches(id, title, value, list) {
    const isCustom = !list.some(([c]) => c === value.toLowerCase());
    return h('div', { class: 'row' }, lbl(id, title),
      h('div', { class: 'swatches', role: 'radiogroup', 'aria-labelledby': id + '-l' },
        ...list.map(([c, n]) => h('button', { class: value.toLowerCase() === c ? 'on' : '', role: 'radio', 'aria-checked': String(value.toLowerCase() === c), 'aria-label': n, title: n, style: { background: c }, onclick: () => { lastSwatch = id; save({ [id]: c }); } })),
        // your own colour sits with the presets; "+" (pick any colour) is always the last one
        isCustom ? h('button', { class: 'on', role: 'radio', 'aria-checked': 'true', 'aria-label': 'Your colour', title: 'Your colour', style: { background: value }, onclick: () => { custom = id; render(); } }) : null,
        h('button', { id: id + '-any', class: 'any', title: 'Any colour', 'aria-label': `Any ${title.toLowerCase()} colour`, onclick: () => { custom = id; render(); } }, icon('plus', 8, 'var(--sub)'))));
  }
  // a colour however it's typed: ff8800, #FF8800, f80, #f80 -> '#ff8800' (or null)
  const hexOf = (t) => {
    let v = String(t || '').trim().toLowerCase().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/.test(v)) v = v.split('').map((c) => c + c).join('');
    return /^[0-9a-f]{6}$/.test(v) ? '#' + v : null;
  };
  // any colour, picked right here: the system colour panel would open behind the island
  const hexToHsl = (hex) => {
    const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    const hh = !d ? 0 : mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [Math.round((hh * 60 + 360) % 360), Math.round(s * 100), Math.round(l * 100)];
  };
  const hslToHex = (hh, ss, ll) => {
    const s1 = ss / 100, l1 = ll / 100, k = (n) => (n + hh / 30) % 12, a1 = s1 * Math.min(l1, 1 - l1);
    const f = (n) => Math.round(255 * (l1 - a1 * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, '0');
    return '#' + f(0) + f(8) + f(4);
  };
  function customPane(id) {
    const name = id === 'furColor' ? 'fur' : 'cheeks';
    let [hh, ss, ll] = hexToHsl(cfg[id]);
    const apply = (hex, final) => {
      cfg[id] = hex; drawStage();
      const sw = document.getElementById('cp-swatch'), tf = document.getElementById(id + '-custom');
      if (sw) sw.style.background = hex;
      if (tf && document.activeElement !== tf) tf.value = hex;
      document.querySelectorAll('.cp input[type=range]').forEach((r) => r.style.setProperty('--h', hh));
      clearTimeout(saveTimers[id]); saveTimers[id] = setTimeout(() => pet.saveSettings({ [id]: hex }), final ? 0 : 120);
    };
    const slider = (key, label, max, value, set) => h('div', { class: 'row' }, h('div', { class: 'l' }, h('b', { textContent: label })),
      h('input', { id: 'cp-' + key, class: 'range ' + key, type: 'range', min: 0, max, value, 'aria-label': `${label} of the ${name} colour`, style: { '--h': hh },
        oninput: (e) => { set(Number(e.target.value)); apply(hslToHex(hh, ss, ll)); }, onchange: () => apply(hslToHex(hh, ss, ll), true) }));
    return [h('div', { class: 'cp' },
      h('div', { class: 'row' }, h('i', { id: 'cp-swatch', class: 'dot', style: { background: cfg[id], width: '24px', height: '24px', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.2)' } }),
        h('div', { class: 'l' }, h('b', { textContent: `Any ${name} colour` })),
        h('input', { id: id + '-custom', class: 'tf', style: { maxWidth: '100px', fontFamily: 'var(--mono)' }, type: 'text', maxLength: 7, value: cfg[id], spellcheck: false, 'aria-label': `${name} colour as hex`, onfocus: focusIn,
          oninput: (e) => { const v = hexOf(e.target.value); if (v) { [hh, ss, ll] = hexToHsl(v); apply(v, true); } },
          onkeydown: (e) => { if (e.key === 'Enter') { const v = hexOf(e.target.value); if (v) { cfg[id] = v; custom = null; save({ [id]: v }); } } } }),
        h('button', { class: 'btn primary', textContent: 'Done', onclick: () => { custom = null; save({ [id]: cfg[id] }); } })),
      slider('hue', 'Hue', 359, hh, (v) => { hh = v; }),
      slider('sat', 'Colour', 100, ss, (v) => { ss = v; }),
      slider('light', 'Lightness', 100, ll, (v) => { ll = v; }))];
  }
  const SECTIONS = [['look', 'Look', 'look'], ['reminders', 'Reminders', 'bell'], ['focus', 'Focus', 'timer'], ['claude', 'Claude Code', 'spark'], ['island', 'Island', 'island'], ['general', 'General', 'sliders']];
  function settingsPage() {
    if (!cfg) return h('div', { class: 'card' }, h('div', { class: 'empty', textContent: 'Loading…' }));
    const body = { look: lookPane, reminders: remindersPane, focus: focusPane, claude: claudePane, island: islandPane, general: generalPane }[section]();
    return h('div', { class: 'card settings' },
      h('div', { class: 'side', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'Settings' }, ...SECTIONS.map(([k, name, ic]) =>
        h('button', { id: 'sec-' + k, class: section === k ? 'on' : '', role: 'tab', 'aria-selected': String(section === k), onclick: () => { section = k; render(); } },
          k === 'look' ? h('i', { class: 'dot', style: { background: cfg.furColor, width: '10px', height: '10px', margin: '0 3px' } }) : icon(ic, 16), name)),
        h('button', { id: 'open-source', class: 'linkbtn', title: `Capybara Pet ${S.version || ''}, free and open source`, onclick: () => pet.send('open-link', 'source') }, 'Open source')),
      h('div', { id: 'pane-' + section, class: 'pane', role: 'tabpanel' }, ...body));
  }
  // what he wears on his head: every option drawn on your own capybara, so you pick by looking
  const accName = (id) => (Sprite.ACCESSORIES.find((a) => a.id === id) || Sprite.ACCESSORIES[0]).name;
  function accessoryPane() {
    const cur = cfg.accessory || 'carrot';
    return [h('div', { class: 'row', style: { minHeight: '36px', padding: '0 0 6px' } }, h('div', { class: 'l' }, h('b', { textContent: 'Accessory' }), h('small', { textContent: accName(cur) })),
      h('button', { class: 'btn primary', textContent: 'Done', onclick: () => { custom = null; render(); } })),
    h('div', { class: 'accs', role: 'radiogroup', 'aria-label': 'Accessory' }, ...Sprite.ACCESSORIES.map((a) =>
      h('button', { id: 'acc-' + a.id, class: cur === a.id ? 'on' : '', role: 'radio', 'aria-checked': String(cur === a.id), 'aria-label': a.name, title: a.name, onclick: () => save({ accessory: a.id }) },
        head(myFur(), {}, 2, false, { ...myLook(), acc: a.id }))))];
  }
  function lookPane() {
    return [h('div', { class: 'split' }, h('div', { class: 'preview' }, stageCv),
      h('div', { class: 'rows' }, ...custom === 'accessory' ? accessoryPane() : custom ? customPane(custom) : [
        h('div', { class: 'row' }, lbl('set-acc', 'Accessory'),
          h('button', { id: 'set-accessory', class: 'btn', 'aria-labelledby': 'set-acc-l', onclick: () => { custom = 'accessory'; render(); } }, accName(cfg.accessory || 'carrot'), icon('chev', 8))),
        swatches('furColor', 'Fur', cfg.furColor, FURS), swatches('blushColor', 'Cheeks', cfg.blushColor, CHEEKS),
        segmented('set-pattern', 'Markings', cfg.pattern, PATTERNS, (v) => save({ pattern: v })),
        segmented('set-scale', 'Size', String(cfg.scale), SIZES, (v) => save({ scale: Number(v) }))]))];
  }
  function remindersPane() {
    const saveMsgs = (delay) => { clearTimeout(saveTimers.msgs); saveTimers.msgs = setTimeout(() => pet.saveSettings({ messages: cfg.messages }), delay); };
    return [
      h('div', { class: 'cols' },
        stepper('set-stretch', 'Stretch', null, cfg.stretchEvery, { min: 0, max: 600, step: 5, off: true }, (v) => save({ stretchEvery: v })),
        stepper('set-water', 'Water', null, cfg.waterEvery, { min: 0, max: 600, step: 5, off: true }, (v) => save({ waterEvery: v }))),
      h('div', { class: 'row' }, lbl('set-note', 'Pinned note'),
        h('input', { id: 'set-note', class: 'tf', type: 'text', maxLength: 80, value: cfg.fixedMessage || '', placeholder: 'Stays above him', 'aria-labelledby': 'set-note-l', onfocus: focusIn, oninput: (e) => text('fixedMessage', e.target.value) })),
      h('div', { class: 'row', style: { borderBottom: 0 } }, lbl('msgs', 'Messages at a set time', cfg.messages.length ? null : 'He says these every day'),
        h('button', { id: 'msg-add', class: 'btn', onclick: () => { cfg.messages.push({ time: '09:30', text: '' }); render(); setTimeout(() => { const e = document.getElementById('msg-text-' + (cfg.messages.length - 1)); if (e) e.focus(); }, 0); } }, icon('plus', 8), 'Add')),
      cfg.messages.length ? h('div', { class: 'msgs' }, ...cfg.messages.map((m, i) => h('div', { class: 'mline' },
        h('input', { id: 'msg-time-' + i, class: 'tf time', type: 'time', value: m.time, 'aria-label': `Message ${i + 1} time`, onfocus: focusIn, onchange: (e) => { if (!e.target.value) return; m.time = e.target.value; saveMsgs(0); } }),
        h('input', { id: 'msg-text-' + i, class: 'tf', type: 'text', maxLength: 120, value: m.text, placeholder: 'What should he say?', 'aria-label': `Message ${i + 1} text`, onfocus: focusIn, oninput: (e) => { m.text = e.target.value; saveMsgs(400); } }),
        h('button', { class: 'iconbtn', 'aria-label': `Remove message ${i + 1}`, onclick: () => { cfg.messages.splice(i, 1); saveMsgs(0); render(); } }, icon('x', 8))))) : null];
  }
  function focusPane() {
    const running = pomo && pomo.running;
    return [
      stepper('set-focus', 'Focus', null, cfg.pomodoro.focus, { min: 1, max: 180, step: 5 }, (v) => save({ pomodoro: { ...cfg.pomodoro, focus: v } })),
      stepper('set-rest', 'Break', null, cfg.pomodoro.rest, { min: 1, max: 60, step: 1 }, (v) => save({ pomodoro: { ...cfg.pomodoro, rest: v } })),
      h('div', { class: 'row' }, lbl('pomo', running ? `${pomo.phase === 'focus' ? 'Focusing' : 'On a break'}, ${clock(pomo.remaining * 1000)} left` : 'Pomodoro timer', 'Friends\' messages wait quietly while you focus'),
        h('button', { id: 'pomo-btn', class: running ? 'btn' : 'btn primary', textContent: running ? 'Stop' : 'Start', onclick: () => pet.pomodoro(running ? 'stop' : 'start') }))];
  }
  function claudePane() {
    return [
      h('div', { class: 'row' }, lbl('conn', 'Connection', S.claude ? 'Sessions and requests show up on Home. Other agents: 127.0.0.1:' + (cfg._agentPort || 47831) + '/event/thinking, /done, /idle' : 'Not connected yet'),
        S.claude ? h('span', { class: 'ok' }, icon('check', 8), 'Connected') : h('button', { id: 'claude-connect', class: 'btn primary', textContent: 'Connect', onclick: connectClaude })),
      toggle('set-agent', cfg.agentReactions, 'React to agents', 'Phone while an agent works, a hop when it\'s done', (v) => save({ agentReactions: v })),
      toggle('set-hop', cfg.hopToIsland, 'Hop up to the notch', 'When Claude needs you he jumps into the island, then back down', (v) => save({ hopToIsland: v })),
      toggle('set-approvals', cfg.approvals, 'Approve requests here', 'Unanswered for 2 minutes: back to the terminal', (v) => save({ approvals: v })),
      toggle('set-usage-limits', cfg.usageLimits, 'Show plan limits', 'Uses the Claude Code sign-in on this computer, only to ask Anthropic', (v) => { save({ usageLimits: v }); setTimeout(() => loadUsage(true), 300); })];
  }
  function islandPane() {
    const named = String(cfg.islandDisplay).startsWith('display:') ? cfg.islandDisplay.slice(8) : null;
    const screens = cfg._displays || [];
    const which = named ? 'named' : cfg.islandDisplay;
    return [
      h('div', { class: 'cols' },
        toggle('set-island', cfg.island, 'Show the island', 'Menu bar icon brings it back', (v) => save({ island: v })),
        env.mode === 'line' ? null : toggle('set-hide-idle', cfg.islandHideIdle, 'Hide when idle', env.mode === 'notch' ? 'Only the notch till needed' : 'A small pill till needed', (v) => save({ islandHideIdle: v })),
        toggle('set-now', cfg.nowPlaying !== false, 'Show what\'s playing', 'Spotify, YouTube and other players, with controls', (v) => save({ nowPlaying: v }))),
      env.platform === 'darwin' ? null : segmented('set-style', 'Look', cfg.islandStyle || 'line', [['line', 'A line at the top'], ['pill', 'Always the pill']], (v) => save({ islandStyle: v })),
      segmented('set-display', 'Screen', which, [['auto', env.platform === 'darwin' ? 'Notch or main' : 'Main screen'], ...(env.platform === 'darwin' ? [['menubar', 'Menu bar']] : []), ['mouse', 'Follow pointer'], ...(screens.length > 1 ? [['named', 'Choose']] : [])],
        (v) => save({ islandDisplay: v === 'named' ? 'display:' + (named || screens[0]) : v })),
      which === 'named' ? h('div', { class: 'row' }, lbl('set-screen', 'On this screen', screens.includes(named) ? null : 'Not connected: using the notch screen for now'),
        h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': 'set-screen-l' }, ...[...new Set([...screens, named])].map((n, i) =>
          h('button', { id: 'set-screen-' + i, class: n === named ? 'on' : '', role: 'radio', 'aria-checked': String(n === named), title: n, onclick: () => save({ islandDisplay: 'display:' + n }) }, n.length > 18 ? n.slice(0, 17) + '…' : n)))) : null,
      h('div', { class: 'cols' },
        stepper('set-autoclose', 'Close after', null, cfg.islandAutoClose, { min: 0, max: 600, step: 15, unit: 's', off: true }, (v) => save({ islandAutoClose: v })),
        stepper('set-away', 'When away', null, cfg.islandAway, { min: 0, max: 60, step: 1, unit: 'min', off: true }, (v) => save({ islandAway: v })))];
  }
  function generalPane() {
    return [
      h('div', { class: 'row' }, lbl('set-name', 'Your name', 'He greets you with it. Friends see it too.'),
        h('input', { id: 'set-name', class: 'tf', style: { maxWidth: '160px' }, type: 'text', maxLength: 24, value: cfg.name || '', placeholder: 'Name', 'aria-labelledby': 'set-name-l', onfocus: focusIn, oninput: (e) => text('name', e.target.value) })),
      cfg.island ? segmented('set-lives', 'Where he lives', cfg.lives === 'island' ? 'island' : 'desktop', [['desktop', 'On the desktop'], ['island', 'In the island']], (v) => save({ lives: v })) : null,
      h('div', { class: 'cols' },
        toggle('set-friends', S.friends.enabled, 'Friends', S.friends.enabled ? 'Chats stay 7 days, on this computer only' : null, (v) => pet.friends(v ? 'enable' : 'disable')),
        S.friends.enabled ? toggle('set-anims', cfg.friendAnimations !== false, 'Friends\' animations', 'Snacks, greetings and visits play out; off, they only show in the chat', (v) => save({ friendAnimations: v })) : null,
        toggle('set-sound', cfg.sound, 'Squeaks', null, (v) => save({ sound: v })),
        toggle('set-peek', cfg.peek, 'Peek mode', 'Tucks him below the screen edge, out of videos', (v) => save({ peek: v })),
        toggle('set-login', cfg.launchAtLogin, 'Start at login', null, (v) => save({ launchAtLogin: v })),
        toggle('set-share', cfg.shareActivity !== false, 'Share activity', 'Friends may see Coding or Focusing; off, only Online or Away', (v) => save({ shareActivity: v }))),
      S.update ? h('div', { id: 'set-version', class: 'row' }, lbl('ver', `Version ${S.update.version} is out`, { ready: `Downloaded and ready. You have ${S.version}; it restarts in a few seconds (it also updates by itself when you quit).`, downloading: `Downloading… ${S.update.progress || 0}%. You have ${S.version}.` }[S.update.phase] || `You have ${S.version}. Download it from the website and install it over this one.`),
        S.update.phase === 'downloading' ? null : h('button', { id: 'update-download', class: 'btn primary', textContent: S.update.phase === 'ready' ? 'Restart to update' : 'Download', onclick: () => pet.send('update-install') })) : null,
      S.friends.enabled && S.friends.connected ? h('div', { id: 'set-friends-delete', class: 'row' }, lbl('fdel', 'Delete friends account', 'Removes you, your friends list and anything waiting from the friends server'),
        confirmBtn('friends-delete', 'Delete', 'Click again', () => pet.friends('deleteAccount'))) : null];
  }

  /* ---------- incoming message ---------- */
  function msgCard() {
    if (msg.reminder) {
      const title = { stretch: 'Stretch', water: 'Water', hello: 'Hi!' }[msg.kind] || 'Reminder';
      return [h('div', { style: { height: (env.mode === 'notch' ? env.notchH : 10) + 'px' } }),
        h('div', { class: 'msg' }, head(myFur(), { eyeMode: 'happy', mouth: 'smile', blush: true }, 2, true, myLook()),
          h('div', { class: 't' }, h('span', { textContent: title }), h('b', { textContent: msg.text })),
          h('div', { class: 'btns' }, h('button', { id: 'reminder-ok', class: 'btn primary', textContent: 'OK', onclick: () => endMsg() })))];
    }
    if (msg.moment) {   // who it's from and what they did, over the animation
      const f = msg.from || {};
      return [h('div', { style: { height: (env.mode === 'notch' ? env.notchH : 10) + 'px' } }),
        h('div', { class: 'momentwrap' }, momentCv, msg.caption ? h('div', { class: 'momentcap' }, f.name ? faceOf(f, 1, true) : null, h('span', { textContent: f.name && !/^You /.test(msg.caption) ? `${f.name} ${msg.caption}` : msg.caption })) : null)];
    }
    const f = msg.from;
    if (msg.kind === 'visit' && msg.ask) {   // the first time a friend wants to visit: ask
      return [h('div', { style: { height: (env.mode === 'notch' ? env.notchH : 10) + 'px' } }),
        h('div', { class: 'msg' }, faceOf(f, 2, true),
          h('div', { class: 't' }, h('span', { textContent: f.name }), h('b', { textContent: 'wants to come over to visit' })),
          h('div', { class: 'btns' },
            h('button', { id: 'visit-no', class: 'btn', textContent: 'Not now', onclick: () => endMsg() }),
            h('button', { id: 'visit-yes', class: 'btn primary', textContent: 'Let him in', title: `Visits from ${f.name} are allowed from now on (change it in your chat with ${f.name})`, onclick: () => { pet.friends('allowVisits', f.id, true); pet.friends('visitNow', f.id); delete unread[f.id]; endMsg(); } })))];
    }
    const ACT_TEXT = { wave: 'waved at you', poke: 'poked you', snack: 'threw you a snack', hearts: 'sent you hearts', visit: 'came to visit' };
    return [h('div', { style: { height: (env.mode === 'notch' ? env.notchH : 10) + 'px' } }),   // clear the hardware notch; nothing to clear elsewhere
      h('div', { class: 'msg' }, faceOf(f, 2, true),
        h('div', { class: 't' }, h('span', { textContent: f.name }), h('b', { textContent: msg.kind === 'message' ? msg.text : ACT_TEXT[msg.kind] || 'said hi' }),
          msg.kind === 'wave' && cfg && cfg.friendAnimations !== false ? h('small', { class: 'hint', textContent: 'Wave back for a greeting' }) : null),
        h('div', { class: 'btns' },
          h('button', { class: 'btn', 'aria-label': 'Wave back', title: 'Wave back', onclick: () => { pet.friends('send', f.id, 'wave'); delete unread[f.id]; endMsg(); } }, icon('wave', 16)),
          h('button', { class: 'btn', 'aria-label': 'Open the chat', title: 'Open the chat', onclick: () => { endMsg(true); view = 'open'; engaged = true; openFriend(f.id); focusIn(); } }, icon('friends', 16)))),
      // answer right here: Enter sends and the island folds away
      h('div', { class: 'msgreply' }, h('div', { class: 'askfield sayfield' },
        h('input', { id: 'replyInput', type: 'text', maxLength: 80, dataset: { draft: 'say:' + f.id }, placeholder: `Reply to ${f.name}`, spellcheck: false, autocomplete: 'off', 'aria-label': `Reply to ${f.name}`,
          onfocus: () => { clearTimeout(msgTimer); focusIn(); },
          oninput: (e) => { const g = document.getElementById('reply-go'); if (g) g.classList.toggle('ready', !!e.target.value.trim()); },
          onkeydown: (e) => { if (e.isComposing) return; if (e.key === 'Enter') sendReply(); else if (e.key === 'Escape') endMsg(); } }),
        h('button', { id: 'reply-go', class: 'go', 'aria-label': 'Send reply', onclick: () => sendReply() }, icon('up', 16))))];
  }
  function sendReply() {
    const i = document.getElementById('replyInput'), t = i && i.value.trim();
    if (!t || !msg || !msg.from) return;
    const cool = ((friend(msg.from.id) || {}).cool || {}).message;
    if (cool && cool.at > Date.now()) return;   // (a second after the last one: it stays in the box)
    i.value = '';
    pet.friends('send', msg.from.id, 'message', t);
    delete unread[msg.from.id];
    endMsg();
    pet.island('blur');   // back to what you were doing
  }
  // a message's (or moment's) timer may fire after the island was opened some other way: then it only drops the message
  function endMsg(keep) { clearTimeout(msgTimer); const showing = view === 'msg'; msg = null; playing = null; if (!keep && showing) view = 'closed'; render(); }

  /* ---------- a friends moment, when he lives in the island: it plays in a slide-out of its own (src/moments.js) ---------- */
  const momentCv = h('canvas', { class: 'momentcv', 'aria-hidden': 'true' });
  let playing = null;
  // one at a time, none dropped: while it can't play (a request is up, a full-screen app, another one playing, or
  // you're typing in the open island) it waits, and plays as soon as it can
  const momentQueue = [];
  pet.on('island-moment', (m) => {
    if (m.from && m.from.id && !(view === 'open' && page === 'friends' && friendId === m.from.id)) unread[m.from.id] = (unread[m.from.id] || 0) + 1;
    if (momentQueue.length < 4) momentQueue.push(m);
    nextMoment();
  });
  const canPlayMoment = () => !playing && !alerting() && !env.fullscreen && !(view === 'open' && typing()) && !(view === 'msg' && msg && !msg.moment && typing());
  setInterval(() => { if (momentQueue.length) nextMoment(); }, 500);
  function nextMoment() {
    if (!momentQueue.length || !canPlayMoment()) return;
    const m = momentQueue.shift();
    clearTimeout(msgTimer);
    playing = { ...m, t0: performance.now() };
    msg = { moment: true, from: m.from, caption: m.caption }; view = 'msg';
    render();
    const dpr = window.devicePixelRatio || 1, ctx = momentCv.getContext('2d');
    momentCv.width = MOMENT.w * dpr; momentCv.height = MOMENT.h * dpr;
    const k = MOMENT.S / 2;   // the scenes' design offsets: yours at 0, theirs at 220, so the pair is centred
    const L = { S: MOMENT.S, x: MOMENT.w / 2 - 110 * k, floor: MOMENT.h - 12, dir: 1, notch: { x: MOMENT.w / 2, y: 0 }, bottom: MOMENT.h, me: m.me, friend: m.friend };
    const dur = Moments.duration(m.name), mine = playing;
    (function frame() {
      if (playing !== mine) return;
      const t = (performance.now() - mine.t0) / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, momentCv.width, momentCv.height); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      Moments.draw(ctx, m.name, Math.min(t, dur), L);
      if (t < dur) requestAnimationFrame(frame);
      else { playing = null; if (momentQueue.length) setTimeout(nextMoment, 350); else if (view === 'msg' && msg && msg.moment) endMsg(); }
    })();
  }

  /* ---------- render ---------- */
  let pressing = false, deferred = false, overlaid = false;   // overlaid: a request took the page you were on
  const drafts = {};   // what's typed and not sent yet, by who (or what) it's for: it outlives redraws, requests and other chats
  document.addEventListener('mousedown', () => { pressing = true; engaged = view !== 'closed'; }, true);
  // the button came up somewhere we didn't hear it: nothing would ever be drawn again
  document.addEventListener('mousemove', (e) => { if (pressing && e.isTrusted && !e.buttons && !window.__syntheticOnly) { pressing = false; if (deferred) { deferred = false; render(); } } }, true);
  document.addEventListener('mouseup', () => { pressing = false; if (deferred) setTimeout(() => { deferred = false; render(); }, 0); }, true);
  function render() {
    if (pressing || picking) { deferred = true; return; }   // never swap a control out from under a click or the colour picker
    document.body.className = env.mode + (env.mode === 'line' ? ' pill' : '') + (env.platform === 'darwin' ? '' : ' win');
    root.style.setProperty('--nw', env.notchW + 'px');
    root.style.setProperty('--nh', env.notchH + 'px');
    if (alerting()) { if (view === 'closed') autoOpened = true; if (view !== 'open') view = 'open'; page = 'home'; overlaid = true; }
    else if (overlaid) { overlaid = false; if (!finishedOpened) page = userPage; }   // answered: back to what you were doing
    // keep what is being typed (and where) across re-renders
    const a = document.activeElement, keep = a && a.id && a.type !== 'color' ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
    const vals = {}; ['codeInput', 'ask-key', 'model-filter'].forEach((id) => { const e = document.getElementById(id); if (e) vals[id] = e.value; });
    if (a && a.id && a.type === 'text' && a.classList.contains('tf') && !a.dataset.draft) vals[a.id] = a.value;   // the field you're in keeps exactly what you typed
    root.querySelectorAll('[data-draft]').forEach((e) => { if (e.value) drafts[e.dataset.draft] = e.value; else delete drafts[e.dataset.draft]; });
    if (invited && page === 'friends' && fsub === 'add' && S.friends.enabled) { vals.codeInput = invited; invited = null; }

    root.textContent = '';
    let w, kids;
    if (view === 'closed') { const c = compact(); kids = [c.el]; w = c.w; shown = ''; }
    else if (view === 'msg' && msg) { kids = msgCard(); w = msg.moment ? MOMENT.w : W_MSG; }
    else {
      const content = dropping && !alerting() ? dropCard() : page === 'friends' ? friendsPage() : page === 'settings' ? settingsPage() : page === 'usage' && !alerting() ? usagePage() : page === 'ask' && !alerting() ? askPage() : page === 'now' && !alerting() ? nowPage() : waiting().length ? approvalCard() : asks().length ? questionCard() : finishedNow() ? finishedCard() : h('div', { class: 'homegrid' }, meCard(), sideCard());
      const key = (dropping && !alerting() ? 'drop:' + dropping.phase : page) + ':' + (page === 'friends' ? fsub : page === 'settings' ? section : page === 'ask' ? askView + (askView === 'shelf' ? shelfPage : askView === 'models' ? modelPage : '') : waiting().length ? 'ask' : asks().length ? 'q:' + asks()[0].id + ':' + qStep.i : finishedNow() ? 'fin' : '');
      kids = [h('div', { class: 'panel' }, header(), h('div', { class: 'content' + (key !== shown ? ' enter' : '') }, content))];
      shown = key;
      w = W_OPEN;
    }
    if (view === 'open') kids.push(h('div', { class: 'countdown', 'aria-hidden': 'true' }));
    const inner = h('div', { class: 'inner', style: { width: w + 'px' } }, ...kids);
    root.append(inner);
    root.dataset.page = view === 'open' ? page : '';
    root.dataset.section = view === 'open' && page === 'settings' ? section : '';
    root.dataset.sub = view === 'open' && page === 'friends' ? fsub : '';
    root.classList.toggle('open', view !== 'closed');
    root.classList.toggle('glow', !!alerting() && view === 'closed');
    root.classList.toggle('hidden', (env.fullscreen || (away && env.mode !== 'line')) && view === 'closed' && !alerting() && !msg);   // away, the line stays a line
    root.classList.toggle('rest', resting());
    root.style.width = w + 'px';
    const m = root.querySelector('.menu');
    root.style.height = (view === 'closed' ? (resting() ? 14 : env.notchH) : Math.max(inner.offsetHeight, m ? m.getBoundingClientRect().bottom - root.getBoundingClientRect().top + 12 : 0)) + 'px';
    if (view === 'open') { drawStage(); afterAskRender(); fitChat(); }

    root.querySelectorAll('[data-draft]').forEach((e) => { const v = drafts[e.dataset.draft]; if (v) { e.value = v; if (e.oninput) e.oninput({ target: e }); else e.dispatchEvent(new Event('input')); } });
    for (const [id, v] of Object.entries(vals)) { const e = document.getElementById(id); if (e) e.value = v; }
    if (keep) { const e = document.getElementById(keep.id); if (e) { e.focus(); try { e.setSelectionRange(keep.s, keep.e); } catch (err) { /* not a text field */ } } }
  }

  /* ---------- open / close ---------- */
  function close(force, keepMouse) {
    if (alerting() && !force) return;          // a request or a question stays up until it is answered
    view = 'closed'; menu = false; autoOpened = false; engaged = false; picking = false; confirming = null; page = userPage; custom = null; peeking = false; openSession = null; openDiff = null; finishedOpened = false; if (askView !== 'chat') askView = 'chat'; keyEdit = false; shelfSel = null; if (dropping && dropping.phase !== 'eating') dropping = null;
    if (cfg) cfg.messages = cfg.messages.filter((m) => m.text.trim());
    if (fsub !== 'add') fsub = 'chat';
    reactOn = null;
    inside = false;
    if (!keepMouse) pet.island('mouse', false);   // mid-pull the island keeps the mouse until the button comes up
    pet.island('blur');
    render();
  }
  const typing = () => { const a = document.activeElement; return a && a.tagName === 'INPUT' && (a.type === 'text' || a.type === 'password') && a.value.trim(); };

  document.addEventListener('mousemove', (e) => {
    if (window.__syntheticOnly && e.isTrusted) return;   // tests drive the pointer; ignore the real one resting nearby
    if (pull && pull.out) return;                         // he's being pulled out: nothing here reacts to the pointer
    const r = root.getBoundingClientRect();
    const now = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom + 2 && !root.classList.contains('hidden');
    if (now === inside) return;
    inside = now;
    pet.island('mouse', inside);
    clearTimeout(hoverTimer); clearTimeout(leaveTimer); clearTimeout(peekTimer);
    if (inside) {
      if (view === 'msg') clearTimeout(msgTimer);
      // hidden when idle: he pops out of the notch first, and the island opens if you stay
      const hidden = view === 'closed' && cfg && cfg.islandHideIdle && quiet() && !peeking;
      if (hidden) { peeking = true; render(); }
      if (view === 'closed') hoverTimer = setTimeout(() => { if (inside) { view = 'open'; peeking = false; lastActivity = Date.now(); loadUsage(); render(); } }, hidden ? 560 : 140);
    } else if (view === 'closed' && peeking) peekTimer = setTimeout(() => { if (!inside) { peeking = false; render(); } }, 600);
    else if (view === 'msg') msgTimer = setTimeout(() => { if (!typing()) endMsg(); }, 2500);
    // just hovering: leaving closes it. Once you've clicked inside, it stays until you click elsewhere or press Esc
    else if (view !== 'closed' && !engaged) leaveTimer = setTimeout(() => { if (!inside && !engaged && !menu) close(); }, 450);
  });
  document.addEventListener('click', () => { if (menu) { menu = false; render(); } });
  // auto-close: an island you clicked into folds after a while with nothing happening in it; the last 10 seconds show
  // as a shrinking line. Never during a request, while the pointer is on it, or while you're typing
  // any click, key or scroll the island receives happened in it; a pointer move counts while it's over the island
  ['mousemove', 'mousedown', 'keydown', 'wheel'].forEach((ev) => document.addEventListener(ev, () => { if (inside || ev !== 'mousemove') lastActivity = Date.now(); }, true));
  setInterval(() => {
    const line = root.querySelector('.countdown');
    const limit = window.__autoCloseMs || (cfg ? cfg.islandAutoClose * 1000 : 0);
    if (view !== 'open' || !engaged || !limit || alerting() || inside || typing() || picking) { if (line) line.style.width = '0'; return; }
    const left = limit - (Date.now() - lastActivity), warn = Math.min(10000, limit / 3);
    if (left <= 0) return close();
    if (line) line.style.width = left < warn ? Math.round((left / warn) * 160) + 'px' : '0';
  }, 200);
  window.addEventListener('blur', () => { if (window.__keepOpenOnBlur) return; setTimeout(() => { if (!picking && !inside && view !== 'closed' && view !== 'msg' && !typing()) close(); }, 150); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (menu) { menu = false; render(); } else close(); } });

  /* ---------- data from the app ---------- */
  pet.on('island-env', (e) => { env = e; render(); });
  pet.on('island-away', (a) => { away = !!a; render(); });
  // new plan limits from Claude Code's status line (it reports after each reply); at most one refresh every 3 s
  let usageNudged = 0;
  pet.on('island-usage', () => { if (Date.now() - usageNudged > 3000) { usageNudged = Date.now(); usageAt = 0; loadUsage(); } });
  pet.on('island', (s) => {
    for (const x of s.agents.sessions) {
      if (x.state === 'done' && lastStates[x.id] && lastStates[x.id] !== 'done') { doneUntil = Date.now() + 4000; finished = { id: x.id, until: Date.now() + 5200 }; }
    }
    lastStates = Object.fromEntries(s.agents.sessions.map((x) => [x.id, x.state]));
    const hadPending = alerting();
    S = s;
    if (!s.friends.enabled || s.friends.connected) for (const id of Object.keys(unread)) if (!s.friends.enabled || !friend(id)) delete unread[id];   // removed or blocked: their badge goes too
    for (const id of [...answered]) if (!S.agents.pending.some((p) => p.id === id) && !(S.agents.questions || []).some((q) => q.id === id)) answered.delete(id);
    if (qStep.id && !(S.agents.questions || []).some((q) => q.id === qStep.id)) qStep = { id: null, i: 0, picks: {} };
    if (openSession && !S.agents.sessions.some((x) => x.id === openSession)) { openSession = null; openDiff = null; }
    if (finished && view === 'closed' && !alerting() && !away && !env.fullscreen && finished.until > Date.now()) { view = 'open'; page = 'home'; finishedOpened = true; }
    if (hadPending && !alerting() && autoOpened) { autoOpened = false; view = 'closed'; engaged = false; pet.island('blur'); }
    render();
  });
  // he flew in from the desktop and landed on his stage: a little settle, and if it was the app that opened the island
  // for him (the menu, Settings), it folds again once he's home
  let dockOpened = false, awaitingDock = 0;
  pet.on('island-docked', () => {
    awaitingDock = 0;
    stageCv.classList.remove('settle'); void stageCv.offsetWidth; stageCv.classList.add('settle');
    if (dockOpened) setTimeout(() => { if (dockOpened && !inside && view === 'open' && page === 'home') { dockOpened = false; close(); } }, 1400);
  });
  pet.on('island-open', (o) => {        // "Settings…" from the menu bar / right-click menu
    if (o && o.dock) { dockOpened = view !== 'open'; if (view === 'open' && page === 'home') return render(); view = 'open'; page = 'home'; engaged = dockOpened ? false : engaged; lastActivity = Date.now(); render(); return; }
    view = 'open'; engaged = true; lastActivity = Date.now();
    page = userPage = o && o.tab === 'friends' ? 'friends' : o && o.tab === 'agents' ? 'home' : o && o.tab === 'usage' ? 'usage' : o && o.tab === 'ask' ? 'ask' : 'settings';
    if (page === 'ask') loadAsk();
    if (page === 'usage') loadUsage();
    if (o && o.invite) { fsub = 'add'; invited = o.invite; }
    if (o && o.friend && page === 'friends') { friendId = o.friend; fsub = 'chat'; chatBack = 0; delete unread[o.friend]; }   // Reply on the desktop card: that chat
    if (page === 'settings') section = (o && o.section && (SECTION_MAP[o.section] || o.section)) || 'general';
    if (!['look', 'reminders', 'focus', 'claude', 'island', 'general'].includes(section)) section = 'general';
    focusIn();
    render();
  });
  // none is lost: one that comes while something else is showing (another message, a request, an animation, a
  // full-screen app, the open island) waits its turn; from the same friend only the newest waits
  const msgWaiting = [];
  pet.on('island-msg', (m) => {
    const reading = view === 'open' && page === 'friends' && fsub !== 'add' && friendId === m.from.id;
    if (reading) return render();
    unread[m.from.id] = (unread[m.from.id] || 0) + 1;
    if (m.quiet) return render();   // focus time: waits in Friends
    if (!msgFree()) {
      const i = msgWaiting.findIndex((x) => x.from.id === m.from.id);
      if (i >= 0) msgWaiting.splice(i, 1);
      msgWaiting.push({ ...m, waitedFrom: Date.now() });
      if (msgWaiting.length > 4) msgWaiting.shift();
      return render();
    }
    showMsg(m);
  });
  const msgFree = () => view === 'closed' && !env.fullscreen && !alerting() && !playing && !momentQueue.length;
  function showMsg(m) {
    msg = m; view = 'msg'; clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { if (!inside && !typing()) endMsg(); }, 6000);
    render();
  }
  setInterval(() => {
    // read in the chat meanwhile, or waiting over a minute (old news: it's in the chat, it doesn't pop up late)
    for (let i = msgWaiting.length - 1; i >= 0; i--) if (!unread[msgWaiting[i].from.id] || Date.now() - msgWaiting[i].waitedFrom > 60000) msgWaiting.splice(i, 1);
    if (msgWaiting.length && msgFree()) showMsg(msgWaiting.shift());
  }, 700);
  // he lives in the island: stretch, water and timed messages slide out of the notch instead of his speech bubble
  // one at a time, none lost: it waits while a request, a message, an animation, a full-screen app or the open island is up
  const reminders = [];
  const nextReminder = () => { if (reminders.length && msgFree()) showReminder(reminders.shift()); };
  pet.on('island-reminder', (r) => {
    if (r.kind === 'stretch' || r.kind === 'water') { const i = reminders.findIndex((x) => x.kind === r.kind); if (i >= 0) reminders.splice(i, 1); }   // (after a long film: one stretch, not four)
    reminders.push(r); if (reminders.length > 6) reminders.shift(); nextReminder(); });
  setInterval(nextReminder, 1000);
  function showReminder(r) { msg = { reminder: true, kind: r.kind, text: r.text, from: {} }; view = 'msg'; clearTimeout(msgTimer); msgTimer = setTimeout(() => { if (!inside) endMsg(); }, 8000); render(); }
  pet.on('settings', (s) => {
    if (cfg && cfg.lives !== 'island' && s.lives === 'island') awaitingDock = Date.now();   // sent back: keep his spot empty until he lands
    // the app leaves out a timed message with no words yet: while you're filling the list in, yours is the right one
    if (cfg && view === 'open' && page === 'settings' && section === 'reminders') s = { ...s, messages: cfg.messages };
    if (!picking) { cfg = s; if (view !== 'closed') render(); }
  });
  pet.on('pomodoro', (p) => { pomo = p; render(); });
  pet.on('friends-info', (m) => say(m.msg, m.kind === 'error'));
  // timers tick in place; only the collapsed island (no buttons) is redrawn, so "Done" can time out
  setInterval(() => {
    root.querySelectorAll('[data-start]').forEach((e) => { e.textContent = clock(Date.now() - Number(e.dataset.start)); });
    root.querySelectorAll('[data-ago]').forEach((e) => { e.textContent = ago(Number(e.dataset.ago)); });
    if (view === 'closed' && doneUntil && Date.now() > doneUntil) { doneUntil = 0; render(); }
  }, 1000);
  setInterval(() => { if (view === 'open' && page === 'usage') loadUsage(); }, 60000);
  window.__islandState = () => ({ now: nowP && { ...nowP, art: nowP.art ? 'art' : '' }, dropping: dropping && dropping.phase, askView, ansPage, ansPages, shelfPage, modelPage, attached, draft, listening, chat: { ...chat }, view, page, section, fsub, openSession, finished: finishedNow(), engaged, pressing, picking, inside, deferred, menu, autoOpened, peeking, away, mode: env.mode, notchW: env.notchW, waiting: waiting().length });   // for tests
  pet.getSettings().then((s) => { cfg = s; render(); });
  pet.island('ready');
  render();
})();
