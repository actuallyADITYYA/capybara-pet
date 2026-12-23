/* Capybara behaviour engine (runs inside the transparent pet window). */
(() => {
  'use strict';

  const G = Sprite.G;
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const off = document.createElement('canvas');
  off.width = off.height = G;
  const bubbleEl = document.getElementById('bubble');
  const noteEl = document.getElementById('note');
  const pomoEl = document.getElementById('pomo');

  let cfg = null;
  let S = 4;
  const now = () => performance.now() / 1000;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const st = {
    cur: { x: -9999, y: -9999 },        // cursor in window coordinates
    samples: [], speed: 0, vx: 0, lean: 0,              // global cursor samples → px/s
    lastActive: now(),
    lastKey: -99, lastKeyL: -99, lastKeyR: -99, parity: 0, keys: [],
    heat: 0,
    wheelAt: -99, paperLen: 0, paperDir: 1,
    petMeter: 0, purr: false,
    huntAt: -99,
    dragging: false, downAt: 0, downPos: null, grabY: 40,
    pivot: Sprite.GROUND, k: 0, kv: 0, shakeE: 0, revs: [], lastDir: 0, lastGX: null,
    thinking: false, thinkingAt: 0,
    celebrateAt: -99, pokeAt: -99,
    queue: [], reminder: null,
    blinkAt: now() + 3, blinkUntil: 0,
    pomo: { running: false, phase: 'focus', remaining: 0 },
    particles: [], emitAt: { steam: 0, heart: 0, z: 0, star: 0, sweat: 0, note: 0, drop: 0 },
    ac: null,
    flip: false, nextIdleHop: now() + 8, idleHopAt: -99,
    shakeSince: 0, lastShakeAt: -99, dizzyUntil: -99,
    yawnAt: -99, nextYawn: 0,
    music: false,                      // something is playing sound (experiment)
    mood: null, moodAt: -99,           // from agents: approval | question | error | limited | searching
    emote: null, emoteAt: -99,         // short ones: proud | wink
    pokes: [], annoyedUntil: -99,      // three quick pokes make him dizzy; more after that annoy him
    fly: null, flyAt: -99, landAt: -99,// the hop into the notch: up | down
    dock: null,                        // flying into his spot on the island's Home card: { at, ms, scale, jump }
    sign: null,                        // a sign floating over his head this frame
    sink: 0, sinkTo: 0, sinkSet: false,// peek: how far he's sunk below the edge (0 out .. 1 peeking)
  };

  /* ───────────── settings ───────────── */
  function applySettings(s) {
    if (!st.sinkSet) { st.sinkTo = st.sink = s.peek ? 1 : 0; st.sinkSet = true; }   // start already peeking (the app's first 'peek' can come before this script)
    cfg = s;
    S = s.scale;
    canvas.width = canvas.height = G * S;
    canvas.style.width = canvas.style.height = G * S + 'px';
    document.documentElement.style.setProperty('--S', S);
    const msg = (s.fixedMessage || '').trim();
    noteEl.hidden = !msg;
    noteEl.textContent = msg;
  }
  pet.getSettings().then(applySettings);
  pet.on('settings', applySettings);

  /* ───────────── input from the main process ───────────── */
  pet.on('media', (on) => { st.music = !!on; if (on) st.lastActive = now(); });
  pet.on('cursor', (c) => {
    const t = now();
    st.cur.x = c.x; st.cur.y = c.y;
    st.samples.push({ t, x: c.gx, y: c.gy });
    if (st.dragging && st.lastGX != null) {
      const dx = c.gx - st.lastGX;           // shake detection
      if (Math.abs(dx) > 5) {
        const dir = Math.sign(dx);
        if (st.lastDir && dir !== st.lastDir) st.revs.push(t);
        st.lastDir = dir;
        st.revs = st.revs.filter((r) => t - r < 0.8);
        if (st.revs.length >= 4) {
          st.shakeE = 1;
          if (t - st.lastShakeAt > 0.5) st.shakeSince = t;     // a new shaking spell
          st.lastShakeAt = t;
          if (t - st.shakeSince >= 1 && t > st.dizzyUntil) { st.dizzyUntil = t + 3; chirp(3); }
        }
      }
    }
    st.lastGX = c.gx;
  });

  pet.on('key', () => {
    const t = now();
    st.lastKey = t; st.lastActive = t;
    st.parity ^= 1;
    if (st.parity) st.lastKeyL = t; else st.lastKeyR = t;
    st.keys.push(t);
  });

  pet.on('wheel', (rot) => {
    const t = now();
    st.wheelAt = t; st.lastActive = t;
    st.paperDir = rot >= 0 ? 1 : -1;
    st.paperLen = Math.min(12, st.paperLen + 0.7);
    st.parity ^= 1;
    if (st.parity) st.lastKeyL = t; else st.lastKeyR = t;
  });

  pet.on('agent', (kind) => {
    const t = now();
    if (kind === 'thinking') { st.thinking = true; st.thinkingAt = t; }
    else if (kind === 'done') { st.thinking = false; celebrate(); }
    else if (kind === 'proud') { st.emote = 'proud'; st.emoteAt = t; }
    else st.thinking = false;
  });
  // peek: his window sits on the screen's bottom edge and he sinks inside it; the first word comes before he's drawn
  pet.on('peek', (v) => { st.sinkTo = v ? 1 : 0; if (!st.sinkSet) { st.sink = st.sinkTo; st.sinkSet = true; } });
  pet.on('mood', (m) => { if (m !== st.mood) { st.mood = m; st.moodAt = now(); if (m === 'error') chirp(1); } });
  pet.on('emote', (e) => { st.emote = e; st.emoteAt = now(); if (e === 'proud') sparkle(5); });
  // put back: he flies into his spot on Home, shrinking to its size; the app moves the window along the same arc
  pet.on('dock', (d) => { st.dock = d ? { at: now(), ms: d.ms / 1000, scale: d.scale, jump: d.jump } : null; if (d) { chirp(1); if (st.dragging) endDrag(false); } });
  pet.on('fly', (phase) => {
    const t = now();
    if (phase === 'land') { st.fly = null; st.landAt = t; st.kv -= 3.2; chirp(1); return; }
    st.fly = phase; st.flyAt = t;
    if (phase === 'up') chirp(2);
    if (st.dragging) endDrag(true);
  });

  // a friends moment plays over the screen and draws him there for a few seconds: hide this one meanwhile
  pet.on('moment-hide', (on) => { canvas.style.visibility = on ? 'hidden' : ''; });
  pet.on('pomodoro', (p) => {
    st.pomo = p;
    pomoEl.hidden = !p.running;
    if (p.running) {
      const mm = String(Math.floor(p.remaining / 60)).padStart(2, '0');
      const ss = String(p.remaining % 60).padStart(2, '0');
      pomoEl.className = 'px ' + p.phase;
      pomoEl.innerHTML = '<i class="dot"></i>' + mm + ':' + ss;
    }
  });

  pet.on('reminder', (r) => {
    const text = buildText(r);
    if (st.reminder) st.queue.push({ ...r, text }); else showReminder({ ...r, text });
  });

  pet.on('drag-ended', () => { if (st.dragging) endDrag(false); });
  // pulled out of the island: the app already holds him under the pointer, so this is a drag from its first frame
  pet.on('drag-begin', (d) => {
    st.dragging = true; st.downAt = now(); st.downPos = { x: 0, y: 0 };
    st.grabY = clamp((d && d.grabY) || 45, 30, 85); st.pivot = st.grabY;
    st.revs = []; st.lastDir = 0; st.lastGX = null; st.fly = null;
    st.kv += 2;   // a stretch as he comes out
    setIgnore(false);
  });

  // a friend waved / poked / sent something: react, then show who it was from
  pet.on('friend', (f) => {
    if (f.kind === 'poke') poke(); else celebrate();
    const r = { kind: 'friend', text: f.text, at: Date.now() };
    if (st.reminder) st.queue.push(r); else showReminder(r);
  });

  /* ───────────── reminders ───────────── */
  function buildText(r) {
    const n = (cfg && cfg.name || '').trim();
    if (r.kind === 'stretch') return n ? `${n}, time to stretch! Reach for the sky.` : 'Time to stretch! Reach for the sky.';
    if (r.kind === 'water') return n ? `${n}, have a sip of water!` : 'Have a sip of water!';
    if (r.kind === 'friend') return r.text;
    return n ? `${n}: ${r.text}` : r.text;
  }
  function showReminder(r) {
    const t = now();
    st.reminder = { ...r, start: t, until: t + (r.kind === 'stretch' ? 9 : 8) };
    bubbleEl.textContent = r.text;   // (the words show on the card beside him now: main.js showCard; the bubble stays hidden)
    chirp(r.kind === 'stretch' ? 1 : 2);
  }
  function endReminder() {
    st.reminder = null;
    bubbleEl.classList.remove('show');
    // a friend's line that waited more than a minute behind others is old news: it's in the chat, not said late
    st.queue = st.queue.filter((q) => q.kind !== 'friend' || Date.now() - q.at < 60000);
    if (st.queue.length) setTimeout(() => { if (st.queue.length && !st.reminder) showReminder(st.queue.shift()); }, 700);
    else pet.send('reminder-done');
  }

  /* ───────────── sound ───────────── */
  function chirp(n) {
    if (!cfg || !cfg.sound) return;
    try {
      st.ac = st.ac || new AudioContext();
      const ac = st.ac;
      if (ac.state === 'suspended') ac.resume();
      for (let i = 0; i < n; i++) {
        const t0 = ac.currentTime + i * 0.22;
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(820, t0);
        o.frequency.exponentialRampToValueAtTime(1500, t0 + 0.09);
        o.frequency.exponentialRampToValueAtTime(1100, t0 + 0.17);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.14, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
        o.connect(g).connect(ac.destination);
        o.start(t0); o.stop(t0 + 0.22);
      }
    } catch (e) { /* audio is optional */ }
  }

  /* ───────────── particles ───────────── */
  function spawn(kind, x, y, vx, vy, life) {
    if (st.particles.length < 80) st.particles.push({ kind, x, y, vx, vy, life, max: life });
  }
  // mirror an x coordinate when the capybara is flipped (faces left)
  const mx = (x, w) => (st.flip ? Sprite.G - x - (w || 0) : x);
  function sparkle(n) {   // gold stars rising off him
    for (let i = 0; i < n; i++) spawn('spark', mx(20 + Math.random() * 40, 5), 24 + Math.random() * 10, (Math.random() - 0.5) * 10, -14 - Math.random() * 8, 1 + Math.random() * 0.4);
  }
  function celebrate() {
    st.celebrateAt = now();
    chirp(2);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      spawn('spark', mx(36, 5) + Math.cos(a) * 4, 42 + Math.sin(a) * 4, Math.cos(a) * 26 * (st.flip ? -1 : 1), Math.sin(a) * 26, 0.7);
    }
  }

  /* ───────────── mouse: click-through, drag, poke ───────────── */
  let ignoring = true;
  function setIgnore(v) { if (v !== ignoring) { ignoring = v; pet.send('set-ignore', v); } }
  function overCat(x, y) {
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return false;
    return ctx.getImageData(x | 0, y | 0, 1, 1).data[3] > 110;
  }
  window.addEventListener('mousemove', (e) => setIgnore(st.dragging ? false : !overCat(e.clientX, e.clientY)));
  document.addEventListener('mouseleave', () => { if (!st.dragging) setIgnore(true); });
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !overCat(e.clientX, e.clientY) || st.fly) return;
    st.dragging = true;
    st.downAt = now();
    st.downPos = { x: e.screenX, y: e.screenY };
    st.grabY = clamp(e.clientY / S, 60, 85);
    st.revs = []; st.lastDir = 0; st.lastGX = null;
    pet.send('drag-start');
  });
  window.addEventListener('mouseup', (e) => {
    if (!st.dragging) return;
    const moved = Math.hypot(e.screenX - st.downPos.x, e.screenY - st.downPos.y);
    const quick = now() - st.downAt < 0.35;
    endDrag(true);
    if (moved < 5 && quick) poke();
  });
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (overCat(e.clientX, e.clientY)) pet.send('open-menu');
  });
  function endDrag(notifyMain) {
    st.dragging = false;
    st.kv -= 2.6;                       // squash on landing
    if (notifyMain) pet.send('drag-end');
  }
  function poke() {
    const t = now();
    st.pokeAt = t;
    if (st.reminder) { endReminder(); }
    // three pokes inside 1.7 s and the world spins; poke him again while (or just after) he's dizzy and he's had enough
    st.pokes = st.pokes.filter((p) => t - p < 10).concat(t);
    const quick = st.pokes.filter((p) => t - p < 1.7).length;
    if (t < st.dizzyUntil + 4 && st.dizzyUntil > 0 && t > st.annoyedUntil) { st.annoyedUntil = t + 2.6; st.dizzyUntil = -99; st.pokes = []; huff(); return; }   // dizzy is over, and so is its after-window
    if (quick >= 3 && t > st.dizzyUntil) { st.dizzyUntil = t + 3; st.pokes = []; chirp(3); return; }
    if (st.pokes.length >= 6 && t > st.annoyedUntil) { st.annoyedUntil = t + 2.6; st.pokes = []; huff(); return; }
    chirp(1);
  }
  function huff() {   // a low, short "hmph"
    if (!cfg || !cfg.sound) return;
    try {
      st.ac = st.ac || new AudioContext();
      const ac = st.ac, t0 = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(420, t0); o.frequency.exponentialRampToValueAtTime(260, t0 + 0.16);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + 0.22);
    } catch (e) { /* audio is optional */ }
  }

  /* ───────────── per-frame brain ───────────── */
  function updateSpeed(t) {
    const s = st.samples;
    while (s.length && t - s[0].t > 0.15) s.shift();
    if (s.length < 2) { st.speed = 0; st.vx = 0; return; }
    const dt = s[s.length - 1].t - s[0].t;
    st.vx = dt > 0.02 ? (s[s.length - 1].x - s[0].x) / dt : 0;
    let path = 0;                                   // path length, so back-and-forth strokes count
    for (let i = 1; i < s.length; i++) path += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
    st.speed = dt > 0.02 ? path / dt : 0;
    if (st.speed > 40) st.lastActive = t;
  }

  const PEEK_SINK = 33;   // grid px he sinks when peeking: the head and its carrot stay above the edge
  const hop = (dt, dur, height) => Math.abs(Math.sin(Math.PI * clamp(dt / dur, 0, 1))) * height;

  let lastT = now();
  function frame() {
    const t = now();
    const dt = Math.min(0.05, t - lastT);
    lastT = t;
    if (!cfg) return requestAnimationFrame(frame);
    updateSpeed(t);

    const pose = Sprite.defaultPose();
    pose.t = t;   // accessories with a little idle animation (duckling, blossom, halo, ...)
    const spawnEvery = (key, every, fn) => { if (t - st.emitAt[key] > every) { st.emitAt[key] = t; fn(); } };

    /* face the cursor (the art is a three-quarter view) */
    const curX = st.cur.x / S, curY = st.cur.y / S;
    if (!st.dragging) {
      if (curX < Sprite.MID - 14) st.flip = true;       // the art faces right; flip to face left
      else if (curX > Sprite.MID + 14) st.flip = false;
    }
    pose.flip = st.flip;

    /* eye follow (screen space → sprite space) */
    const eyeX = st.flip ? Sprite.G - Sprite.EYE.x : Sprite.EYE.x;
    const ldx = curX - eyeX, ldy = curY - Sprite.EYE.y;
    const sdx = ldx > 10 ? 1 : ldx < -10 ? -1 : 0;
    pose.lx = st.flip ? -sdx : sdx;
    pose.ly = ldy > 10 ? 1 : ldy < -10 ? -1 : 0;

    /* blink */
    let blinking = false;
    if (t > st.blinkAt) { st.blinkUntil = t + 0.13; st.blinkAt = t + 2.5 + Math.random() * 4; }
    if (t < st.blinkUntil) blinking = true;

    /* typing → little hops, alternating lean; fast typing → overheat */
    const lift = Math.max(0, 1 - (t - st.lastKey) / 0.14);
    pose.jumpY += Math.round(lift * 2);
    pose.skew += (st.parity ? 1 : -1) * lift * 0.05;
    st.keys = st.keys.filter((k) => t - k < 1);
    if (st.keys.length >= 9) st.heat = Math.min(1, st.heat + dt * 0.9);
    else st.heat = Math.max(0, st.heat - dt * 0.4);
    pose.heat = st.heat > 0.05 ? st.heat : 0;
    if (t - st.lastKey < 1.2 && st.speed < 60) { pose.ly = 1; pose.lx = 0; }   // looking down at the keys
    pose.keys = t - st.lastKey < 2;                  // pad stays out while typing
    pose.pressL = t - st.lastKeyL < 0.09;
    pose.pressR = t - st.lastKeyR < 0.09;

    /* scrolling → paper unroll */
    const scrolling = t - st.wheelAt < 1.3;
    if (!scrolling) st.paperLen = Math.max(0, st.paperLen - 5 * dt);
    pose.paperLen = st.paperLen;
    pose.paperDir = st.flip ? -st.paperDir : st.paperDir;
    if (scrolling) { pose.ly = 1; pose.lx = 0; pose.jumpY += Math.floor(t * 10) % 2; }

    /* pet (stroke head) → purr */
    const H = Sprite.HEAD;
    const hx0 = st.flip ? Sprite.G - H.x1 : H.x0, hx1 = st.flip ? Sprite.G - H.x0 : H.x1;
    const inHead = curX > hx0 && curX < hx1 && curY > H.y0 && curY < H.y1;
    if (inHead && st.speed > 30 && st.speed < 1800 && !st.dragging) st.petMeter = Math.min(1.5, st.petMeter + dt);
    else st.petMeter = Math.max(0, st.petMeter - dt * 0.8);
    if (st.petMeter > 0.5) st.purr = true;
    else if (st.petMeter < 0.1) st.purr = false;

    /* mouse hunt */
    if (st.speed > 2200 && !inHead && !st.dragging) st.huntAt = t;
    const hunting = t - st.huntAt < 0.8;

    /* reminder timing */
    const R = st.reminder;
    if (R && t > R.until) endReminder();

    const celebrating = t - st.celebrateAt < 1.2;
    const poking = t - st.pokeAt < 0.35;
    const idleFor = t - st.lastActive;
    const sleepy = idleFor > 120 && !R && !st.thinking;
    const drowsy = idleFor > 60 && !sleepy && !R && !st.thinking;
    const dizzy = t < st.dizzyUntil;
    // yawns: now and then while drowsy, rarer once asleep
    if (!(drowsy || sleepy)) st.nextYawn = t + 4;
    else if (t > st.nextYawn) { st.yawnAt = t; st.nextYawn = t + (sleepy ? 14 : 7) + Math.random() * 5; }
    const yawnAge = t - st.yawnAt, yawning = yawnAge < 1.8 && (drowsy || sleepy);

    /* the odd idle hop, just to be alive */
    if (t > st.nextIdleHop) { st.idleHopAt = t; st.nextIdleHop = t + 9 + Math.random() * 8; }
    if (t - st.idleHopAt < 0.22 && !sleepy) pose.jumpY += Math.round(Math.sin(Math.PI * (t - st.idleHopAt) / 0.22) * 2);

    /* ── choose the expression (priority order) ── */
    let thinkingBubble = false;
    st.sign = null;
    const annoyed = t < st.annoyedUntil;
    const emoteAge = t - st.emoteAt, emoting = st.emote && emoteAge < (st.emote === 'proud' ? 2 : 1.3);
    const landing = t - st.landAt < 0.7;
    const moodAge = t - st.moodAt, mood = st.mood;
    if (st.dock) {
      // into the island: shrink to the Home stage's size and rise to his spot in the window, ending in the stage's own
      // pose (facing right, eyes open, no shadow) so the hand-over to the island is invisible
      const D = st.dock, k = clamp((t - D.at) / D.ms, 0, 1), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      pose.flip = false; pose.noShadow = true; pose.lx = 0; pose.ly = 0;
      pose.sx = pose.sy = 1 + (D.scale - 1) * e;
      pose.jumpY = D.jump * e;
      if (k < 0.82) { pose.eyeMode = 'happy'; pose.mouth = 'smile'; pose.skew += Math.sin(Math.PI * k) * 0.06; }
      if (k < 0.7) spawnEvery('star', 0.07, () => spawn('spark', 36 + Math.random() * 20, Sprite.GROUND - 6 - pose.jumpY, (Math.random() - 0.5) * 6, 16, 0.3));
    } else if (st.fly) {
      // the hop into the notch: crouch, launch and shrink away (up); grow back while falling home (down)
      const a = t - st.flyAt;
      pose.eyeMode = 'wide'; pose.mouth = 'open'; pose.lx = 0; pose.ly = st.fly === 'up' ? -1 : 1;
      if (st.fly === 'up') {
        if (a < 0.22) { const k = a / 0.22; pose.sy = 1 - 0.14 * k; pose.sx = 1 + 0.08 * k; }
        else { const k = clamp((a - 0.22) / 0.6, 0, 1); pose.sy = pose.sx = 1 - 0.65 * k; pose.sy *= 1.12; pose.jumpY += k * 24; }
        if (a > 0.22) spawnEvery('star', 0.06, () => spawn('spark', mx(36 + Math.random() * 20, 5), Sprite.GROUND - 4 - pose.jumpY, (Math.random() - 0.5) * 8, 22, 0.35));   // a trail under his feet
      } else {
        const k = clamp(a / 0.72, 0, 1);
        pose.sy = pose.sx = 0.35 + 0.65 * k; pose.sy *= 1.06;
        pose.skew += Math.sin(t * 16) * 0.04;
      }
    } else if (dizzy) {
      pose.eyeMode = 'spiral'; pose.spin = Math.floor(t * 10); pose.mouth = 'open';
      pose.skew += Math.sin(t * 7) * 0.08;                 // woozy sway
      pose.shakeX = Math.round(Math.sin(t * 5) * 1.5);
      spawnEvery('star', 0.18, () => { const a = t * 6; spawn('spark', mx(30 + Math.cos(a) * 12, 5), 20 + Math.sin(a) * 4, 0, 0, 0.25); });
    } else if (st.dragging) {
      pose.eyeMode = 'squint'; pose.mouth = 'open';
    } else if (annoyed) {
      // flat eyes, brows down, turned away from you, little puffs of steam
      pose.flip = !st.flip; pose.eyeMode = 'flat'; pose.brow = 'cross'; pose.lx = 0; pose.ly = 0;
      const a = st.annoyedUntil - t;
      if (a > 2.3) pose.shakeX = Math.round(Math.sin(t * 40) * 1);
      pose.sy = 0.98;
      spawnEvery('steam', 0.45, () => spawn('puff', pose.flip ? 26 : 62, 22, pose.flip ? -6 : 6, -10, 0.9));
    } else if (celebrating || landing) {
      pose.eyeMode = 'happy'; pose.mouth = 'smile'; pose.blush = true;
      pose.jumpY += hop((t - st.celebrateAt) % 0.6, 0.6, 8);
    } else if (emoting && st.emote === 'proud') {
      // chest out, eyes closed, very pleased with himself
      const k = Math.sin(Math.PI * clamp(emoteAge / 2, 0, 1));
      pose.eyeMode = 'content'; pose.mouth = 'smile'; pose.blush = true; pose.lx = 0; pose.ly = -1;
      pose.sx = 1 + 0.04 * k; pose.sy = 1 + 0.05 * k;
    } else if (emoting && st.emote === 'wink') {
      pose.eyeMode = emoteAge < 0.9 ? 'wink' : 'happy'; pose.mouth = 'smile'; pose.blush = true;
      pose.skew += 0.05 * Math.sin(Math.PI * clamp(emoteAge / 1.3, 0, 1));
      if (emoteAge < 0.05) spawn('spark', mx(20, 5), 40, st.flip ? 6 : -6, -10, 0.6);
    } else if (R) {
      const age = t - R.start;
      const ramp = clamp(Math.min(age, R.until - t) / 0.5, 0, 1);
      if (R.kind === 'stretch') {
        pose.eyeMode = 'content'; pose.mouth = 'open';
        const k = 1 + 0.11 * ramp + 0.02 * Math.sin(age * 3) * ramp;
        pose.sx = k; pose.sy = k;
      } else {
        pose.eyeMode = 'happy'; pose.mouth = 'smile'; pose.blush = true;
        pose.jumpY += age < 2.4 ? hop(age % 0.8, 0.8, 5) : 0;
      }
    } else if (mood === 'approval' || mood === 'question') {
      // he didn't hop up (that's off, or he's on another screen): ask from here, with a sign over his head
      const q = mood === 'question';
      pose.eyeMode = 'wide'; pose.brow = q ? 'worry' : 'up'; pose.lx = 0; pose.ly = 0;
      if (q) pose.skew += -0.1 * clamp(moodAge / 0.3, 0, 1);   // head tilted, puzzled
      st.sign = { name: q ? 'ask' : 'bang', x: q ? 28 : 32, y: Math.round(Math.sin(t * 3) * 1.5), w: q ? 12 : 6 };
    } else if (mood === 'error' && moodAge < 12) {
      // a shake, then a little rain cloud of his own
      pose.eyeMode = 'flat'; pose.lx = 0; pose.ly = 1; pose.sy = 0.96;
      if (moodAge < 0.8) pose.shakeX = Math.round(Math.sin(t * 34) * 1.6);
      else {
        st.sign = { name: 'cloud', x: 24, y: 0, w: 20 };
        spawnEvery('drop', 0.3, () => spawn('rain', mx(27 + Math.random() * 13, 1), 12, 0, 36, 0.5));
      }
    } else if (hunting) {
      pose.eyeMode = 'wide';
      pose.sy = 0.93; pose.sx = 1.04;
      pose.skew += Math.sin(t * 38) * 0.05;
      pose.shakeX = Math.round(Math.sin(t * 19) * 1.2);
    } else if (st.purr) {
      pose.eyeMode = 'happy'; pose.mouth = 'smile'; pose.blush = true;
      pose.shakeX = Math.floor(t * 14) % 2;           // purring vibration
      spawnEvery('heart', 0.55, () => spawn('heart', mx(22 + Math.random() * 14, 7), 30, (Math.random() - 0.5) * 5, -9, 1.4));
    } else if (st.heat > 0.5) {
      pose.eyeMode = 'squint'; pose.mouth = 'open';
    } else if (mood === 'searching') {
      // the researcher: monocle and moustache, the eye sweeping across, a glint on the glass now and then
      pose.scholar = true; pose.ly = 0; pose.scholarGlint = Math.floor(t * 1.5) % 3 === 0;
      pose.lx = Math.sin(t * 2.6) < 0 ? -1 : 0;   // back and forth, never into the monocle's rim
    } else if (mood === 'limited') {
      // out of juice: heavy eyelids, rings under the eye, a flat battery now and then
      pose.eyeMode = 'tired'; pose.bags = true; pose.brow = 'worry'; pose.lx = 0; pose.ly = 1;
      pose.sy = 0.97 + 0.015 * Math.sin(t * 1.3);
      if (moodAge < 8 || moodAge % 30 < 3) st.sign = { name: 'battery', x: 28, y: 4 + (Math.floor(t * 2) % 2), w: 20 };
      spawnEvery('sweat', 2.4, () => spawn('drop', mx(30 + Math.random() * 6, 3), 30, st.flip ? 4 : -4, 12, 0.8));
    } else if (st.thinking) {
      // nervously staring at a phone, sweating it out
      pose.phone = !pose.keys; pose.phoneTick = Math.floor(t * 3);   // your typing wins: pad out, phone away
      pose.ly = 1; pose.lx = 1; pose.brow = true;
      pose.eyeMode = Math.floor(t * 2) % 7 === 0 ? 'squint' : 'open';
      pose.skew += Math.sin(t * 2.2) * 0.02;                       // fidgety sway
      spawnEvery('sweat', 1.1, () => spawn('drop', mx(30 + Math.random() * 6, 3), 30, st.flip ? 4 : -4, 12, 0.8));
      thinkingBubble = true;
      if (t - st.thinkingAt > 180) st.thinking = false;   // no agent activity for 3 min (interrupted?) → stop
    } else if (st.music && !sleepy) {
      // listening / watching: headphones on, eyes closed, bobbing to the beat
      st.lastActive = t;
      pose.headphones = true;
      const beat = Math.floor(t * 2.2) % 2;
      pose.eyeMode = Math.floor(t / 3) % 4 === 3 ? 'open' : 'content';   // peeks at the screen now and then
      pose.mouth = 'smile';
      pose.jumpY += beat;
      pose.skew += Math.sin(t * Math.PI * 1.1) * 0.05;
      spawnEvery('note', 0.9, () => spawn('note', mx(56 + Math.random() * 10, 5), 22, (Math.random() - 0.3) * 6 * (st.flip ? -1 : 1), -10, 1.8));
    } else if (poking) {
      pose.eyeMode = 'happy'; pose.mouth = 'smile';
      pose.jumpY += hop(t - st.pokeAt, 0.35, 5);
    } else if (yawning) {
      const k = Math.sin(Math.PI * clamp(yawnAge / 1.8, 0, 1));   // grow into the yawn and back
      pose.eyeMode = 'blink'; pose.mouth = k > 0.25 ? 'open' : 'none'; pose.lx = 0; pose.ly = 0;
      pose.sy = 1 + 0.08 * k; pose.sx = 1 - 0.03 * k;
    } else if (sleepy) {
      pose.eyeMode = 'blink'; pose.lx = 0; pose.ly = 0;
      pose.sy = 1 + 0.02 * Math.sin(t * 1.6);              // slow sleepy breathing
      spawnEvery('z', 1.1, () => spawn('z', mx(26, 4), 36, st.flip ? 4 : -4, -7, 2.6));
    } else if (drowsy) {
      pose.eyeMode = Math.floor(t / 2.5) % 3 === 0 ? 'blink' : 'squint';   // heavy eyelids, nodding off
      pose.ly = 1; pose.lx = 0;
      pose.jumpY -= Math.floor(t / 2.5) % 3 === 0 ? 1 : 0;
    }
    if (blinking && pose.eyeMode === 'open') pose.eyeMode = 'blink';

    /* steam while overheated */
    if (st.heat > 0.35) {
      spawnEvery('steam', 0.14, () => spawn('steam', mx(36 + Math.random() * 14, 6), 12, (Math.random() - 0.5) * 4, -11, 1.0));
    }

    /* mochi drag: spring-driven stretch */
    const target = st.dragging ? 0.28 + clamp(st.speed / 2500, 0, 0.2) : 0;
    st.kv += ((target - st.k) * 170 - st.kv * 8) * dt;   // softer, bouncier spring → jelly wobble on release
    st.k += st.kv * dt;
    if (st.dragging || Math.abs(st.k) > 0.004 || Math.abs(st.kv) > 0.05) {
      // as much stretch as the 96px window allows around the grab point
      const room = Math.min((G - 1 - st.pivot) / Math.max(1, Sprite.GROUND - st.pivot), st.pivot / (st.pivot - Sprite.OY)) - 1;
      const k = clamp(st.k, -0.28, Math.max(0.12, room));
      pose.sy *= 1 + k;
      pose.sx *= 1 - k * 0.45;
    }
    // jelly lean: the body lags behind the drag direction, then springs back
    const leanTarget = st.dragging ? clamp(-st.vx / 2500, -0.35, 0.35) : 0;
    st.lean += (leanTarget - st.lean) * Math.min(1, dt * 10);
    pose.skew += st.lean;
    st.shakeE = Math.max(0, st.shakeE - dt * 1.4);
    if (st.shakeE > 0) pose.skew += Math.sin(t * 30) * 0.13 * st.shakeE;
    const pivotTarget = st.dragging ? st.grabY : Sprite.GROUND;
    st.pivot += (pivotTarget - st.pivot) * Math.min(1, dt * 12);
    pose.pivotY = st.pivot;

    /* peek: sink so only the head shows above the window's bottom edge (the screen edge); out while held or flying */
    const sinkTo = st.sinkTo && !st.dragging && !st.fly && !st.dock ? 1 : 0;
    st.sink += (sinkTo - st.sink) * Math.min(1, dt * 7);
    if (Math.abs(sinkTo - st.sink) < 0.002) st.sink = sinkTo;
    if (st.sink > 0) { pose.jumpY -= PEEK_SINK * st.sink; if (st.sink > 0.05) pose.noShadow = true; }

    /* ── draw ── */
    st.shown = pose;
    Sprite.renderFrame(ctx, off, S, pose, cfg);
    drawEffects(t, dt, pose, thinkingBubble);
    requestAnimationFrame(frame);
  }

  function drawEffects(t, dt, pose, thinkingBubble) {
    const ps = st.particles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      if (p.life <= 0) { ps.splice(i, 1); continue; }
      Sprite.drawMat(ctx, S, p.kind, p.x, p.y, Math.min(1, p.life / (p.max * 0.4)));
    }
    if (pose.heat > 0.5) Sprite.drawMat(ctx, S, 'drop', mx(32, 3), 38 + Math.floor(t * 4) % 2);
    if (thinkingBubble) Sprite.drawThinking(ctx, S, t, st.flip);
    // signs use the sprite's own 2px cells; they stay put while he moves under them
    if (st.sign && !st.fly) Sprite.drawMat(ctx, S * 2, st.sign.name, mx(st.sign.x, st.sign.w) / 2, st.sign.y / 2);
  }

  // for tests: what he shows right now (read-only), and a poke as a click would give
  window.__petState = () => { const p = st.shown || {}, t = now();
    return { sink: st.sink, docking: !!st.dock, dragging: st.dragging, bubble: !!st.reminder, mood: st.mood, emote: t - st.emoteAt < 2 ? st.emote : null, fly: st.fly, dizzy: t < st.dizzyUntil, annoyed: t < st.annoyedUntil, sign: st.sign && st.sign.name,
      eyeMode: p.eyeMode, brow: p.brow, scholar: !!p.scholar, bags: !!p.bags, flip: !!p.flip, faces: st.flip, sx: p.sx }; };
  window.__poke = poke;
  requestAnimationFrame(frame);
})();
