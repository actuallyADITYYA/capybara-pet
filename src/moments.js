/*
 * Friends moments: short scenes your capybara plays with a friend's (a snack thrown from the notch, a greeting when
 * you both wave, a visit, and the pieces for working side by side). Each scene is a pure function of time drawn on a
 * canvas, so the desktop overlay (moment.html) and the island draw the same thing at any size.
 *
 *   Moments.draw(ctx, name, t, L)   L = { S, x, floor, dir, notch: { x, y }, bottom, me, friend, seed }
 *     S: sprite scale; x / floor: where your capybara stands; dir: 1 = the friend comes in on his right, -1 on his left;
 *     notch: where the island is (snacks and visits come out of it); bottom: the screen's bottom edge (a friend standing
 *     near it rises up from below, elsewhere it pops in); me / friend: looks; seed: picks variations both sides agree on
 *   Moments.duration(name, L)  ->  seconds
 *   Moments.greeting(a, b)     ->  the greeting two waves (message ids) make: the same on both computers
 */
(function (root) {
  'use strict';
  // the sprite is only needed to draw (the app's main process just picks which moment to play)
  let Sprite, G, MID, GROUND, OX, OY, CELL, off, tmp;
  function boot() {
    if (Sprite) return;
    Sprite = root.Sprite;
    ({ G, MID, GROUND, OX, OY, CELL } = Sprite);
    off = document.createElement('canvas'); off.width = off.height = G;
    tmp = document.createElement('canvas');
  }

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const prog = (t, a, b) => clamp((t - a) / (b - a));
  const easeOut = (u) => 1 - Math.pow(1 - u, 3);
  const easeIn = (u) => u * u * u;
  const easeInOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const backOut = (u) => { const c = 1.6; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };
  const hop = (t, a, dur, h) => (t < a || t > a + dur ? 0 : Math.sin(Math.PI * (t - a) / dur) * h);
  const blinkAt = (t, seed) => ((t + seed) % 3.1) < 0.12;
  const freeze = (t, at, d) => (t < at ? t : t < at + d ? at : t - d);
  const pose = (o) => Object.assign(Sprite.defaultPose(), o);


  /* ---------- drawing, in screen pixels; k = S / 2 turns the scenes' design pixels (drawn at S = 2) into these ---------- */
  function painter(ctx, L) {
    const S = L.S, k = S / 2;
    const pet = (p, look, x, floor, scale = 1) => {
      const s = S * scale;
      tmp.width = tmp.height = Math.ceil(G * s);
      Sprite.renderFrame(tmp.getContext('2d'), off, s, p, look);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmp, Math.round(x - MID * s), Math.round(floor - GROUND * s));
    };
    const cellAt = (col, row, x, floor, p) => {
      const lx = OX + col * CELL + 1, ly = OY + row * CELL + 1;
      const dx = (p.flip ? MID - lx : lx - MID) * (p.sx || 1);
      return { x: x + dx * S, y: floor - (GROUND - ly) * S - (p.jumpY || 0) * S };
    };
    const mat = (name, x, y, scale, alpha = 1) => {
      ctx.save(); ctx.translate(Math.round(x), Math.round(y)); Sprite.drawMat(ctx, Math.max(1, Math.round(scale * k)), name, 0, 0, alpha); ctx.restore();
    };
    const pix = (rows, pal, x, y, s, flip) => rows.forEach((r, j) => [...r].forEach((ch, i) => {
      if (ch === '.') return;
      ctx.fillStyle = pal[ch];
      ctx.fillRect(Math.round(x + (flip ? r.length - 1 - i : i) * s), Math.round(y + j * s), s, s);
    }));
    const burst = (cx, cy, u, cols = ['#ffd84a', '#fff6c0'], n = 8, r0 = 14, r1 = 40) => {
      ctx.globalAlpha = 1 - easeIn(u);
      const d = Math.max(2, Math.round(4 * k));
      for (let i = 0; i < n; i++) {
        const ang = i * 2 * Math.PI / n + Math.PI / n, r = (r0 + r1 * easeOut(u)) * k;
        ctx.fillStyle = cols[i % cols.length];
        for (let j = 0; j < 2; j++) ctx.fillRect(Math.round(cx + Math.cos(ang) * (r + j * 5 * k)) - d / 2, Math.round(cy + Math.sin(ang) * (r + j * 5 * k)) - d / 2, d, d);
      }
      ctx.globalAlpha = 1;
    };
    return { S, k, pet, cellAt, mat, pix, burst };
  }
  const MELON = { rows: ['KKKKKKKKK', 'KrrkrrkrK', 'KrrrrrrrK', '.KrrkrrK.', '.KwwwwwK.', '..KgggK..', '...KKK...'],
    pal: { K: '#17110f', r: '#ff5a6a', k: '#2a1a14', w: '#f2f0d0', g: '#5fa83a' } };
  const melon = (P, x, y, flip) => { const s = Math.max(1, Math.round(3 * P.k)); P.pix(MELON.rows, MELON.pal, x - 4.5 * s, y - 3.5 * s, s, flip); };

  /* ---------- snacks: thrown out of the notch; one in five bonks him first ---------- */
  const throwPath = (t, a, b, from, to, lift) => { const u = prog(t, a, b); return { x: lerp(from.x, to.x, u), y: lerp(from.y, to.y, u * u) - Math.sin(Math.PI * u) * lift }; };
  function snackCatch(ctx, t, L) {
    const P = painter(ctx, L), { k } = P, X = L.x, F = L.floor, catchAt = 1.25, me0 = L.dir < 0;
    const p = pose({ flip: me0, eyeMode: blinkAt(t, 0.4) ? 'blink' : 'open' });
    const look = L.notch.x >= X ? 1 : -1;   // he looks toward the notch
    if (t > 0.45 && t < catchAt) {
      Object.assign(p, { flip: look < 0, eyeMode: 'wide', brow: 'up', ly: prog(t, 0.45, catchAt) < 0.6 ? -1 : 0, lx: 1, mouth: t > 0.95 ? 'open' : 'none' });
      p.jumpY = hop(t, 1.02, 0.36, 5);
    }
    if (t >= catchAt) {
      const chew = t < 2.3, c = Math.floor((t - catchAt) / 0.15) % 2, settle = 1 - prog(t, catchAt, catchAt + 0.25);
      Object.assign(p, { flip: look < 0, eyeMode: chew ? 'content' : 'happy', blush: true, mouth: chew ? (c ? 'smile' : 'none') : 'smile' });
      p.jumpY = hop(t, catchAt, 0.18, 2);
      p.sx = 1 + 0.05 * settle + (chew ? 0.012 * c : 0);
      p.sy = 1 - 0.04 * settle - (chew ? 0.012 * c : 0);
    }
    P.pet(p, L.me, X, F);
    const mouth = P.cellAt(23, 20, X, F, pose({ flip: look < 0, jumpY: hop(1.2, 1.02, 0.36, 5) }));
    if (t > 0.5 && t < catchAt) { const s = throwPath(t, 0.5, catchAt, L.notch, mouth, 70 * k); melon(P, s.x, s.y, Math.floor(t / 0.12) % 2 === 0); }
    if (t > catchAt && t < catchAt + 0.5) for (let i = 0; i < 3; i++) {
      const u = prog(t, catchAt, catchAt + 0.5);
      P.mat('puff', mouth.x + ((i - 1) * 18 * u + 6) * k * look, mouth.y + (-10 * Math.sin(Math.PI * u) + 10 * u) * k, 2, 1 - u);
    }
    if (t > 2.35) { const u = prog(t, 2.35, 3.3); P.mat('heart', X - 20 * k, F - (200 + 50 * easeOut(u)) * k, 3, 1 - easeIn(u)); }
  }
  function snackBonk(ctx, t, L) {
    const P = painter(ctx, L), { k } = P, F = L.floor, bonk = 1.2, landAt = 1.85;
    const look = L.notch.x >= L.x ? 1 : -1, floorX = L.x + 160 * k * look, endX = floorX - 72 * k * look;
    let x = L.x;
    const p = pose({ flip: look < 0, eyeMode: blinkAt(t, 1.3) ? 'blink' : 'open' });
    const top = P.cellAt(10, 2, L.x, F, pose({ flip: look < 0 }));
    if (t > 0.5 && t < bonk) Object.assign(p, { eyeMode: 'wide', brow: 'up', ly: -1 });
    if (t >= bonk && t < bonk + 0.45) {
      Object.assign(p, { eyeMode: 'squint', brow: 'cross', shakeX: Math.round(Math.sin((t - bonk) * 60) * 2 * (1 - prog(t, bonk, bonk + 0.45))) });
      p.sy = 1 - 0.06 * (1 - prog(t, bonk, bonk + 0.2));
    }
    if (t >= bonk + 0.45 && t < 2.15) Object.assign(p, { lx: 1, ly: 1, brow: 'up' });
    if (t >= 2.15 && t < 2.95) { x = lerp(L.x, endX, easeInOut(prog(t, 2.15, 2.95))); p.jumpY = hop(t, 2.15, 0.4, 6) + hop(t, 2.55, 0.4, 6); Object.assign(p, { lx: 1, ly: 1 }); }
    if (t >= 2.95) {
      x = endX;
      const eat = t < 3.25, chew = t >= 3.25 && t < 3.95, c = Math.floor(t / 0.15) % 2;
      Object.assign(p, eat ? { sy: 0.92, sx: 1.04, mouth: 'open', ly: 1, lx: 1 } : chew ? { eyeMode: 'content', blush: true, mouth: c ? 'smile' : 'none' } : { eyeMode: 'happy', blush: true, mouth: 'smile' });
      if (!eat && !chew) p.jumpY = hop(t, 4.0, 0.3, 4);
    }
    P.pet(p, L.me, x, F);
    if (t > 0.5 && t < bonk) { const s = throwPath(t, 0.5, bonk, L.notch, top, 60 * k); melon(P, s.x, s.y, Math.floor(t / 0.12) % 2 === 0); }
    if (t >= bonk && t < landAt) { const u = prog(t, bonk, landAt); melon(P, lerp(top.x, floorX, u), lerp(top.y, F - 8 * k, u * u) - Math.sin(Math.PI * u) * 70 * k, Math.floor(t / 0.09) % 2 === 0); }
    if (t >= landAt && t < 3.15) melon(P, floorX - Math.min(10, (t - landAt) * 30) * k * look, F - 8 * k - hop(t, landAt, 0.22, 10) * k, false);
    if (t >= bonk && t < bonk + 0.5) P.mat('spark', top.x - 4 * k, top.y - 22 * k, 3, 1 - prog(t, bonk, bonk + 0.5));
    if (t > 4.0) { const u = prog(t, 4.0, 4.8); P.mat('heart', x - 20 * k, F - (200 + 50 * easeOut(u)) * k, 3, 1 - easeIn(u)); }
  }

  /* ---------- greetings: you both waved within a few seconds. Their capybara comes in beside yours and leaves after ---------- */
  // near the screen's bottom edge it rises up from below; anywhere else it pops in with a puff
  function greet(ctx, t, L, end, draw) {
    const P = painter(ctx, L), { k } = P, d = L.dir;
    const fromBelow = L.bottom - L.floor < 40 * k;
    const rise = backOut(prog(t, 0.05, 0.5)), sink = easeIn(prog(t, end - 0.55, end - 0.05));
    const kf = fromBelow ? L.floor + 210 * k * (1 - rise) + 230 * k * sink : L.floor;
    const ks = fromBelow ? 1 : Math.max(0.001, rise * (1 - sink));
    const at = (o) => L.x + d * o * k;   // design offsets: yours at 0, theirs at 220
    const face = (seed, o) => pose(Object.assign({ eyeMode: blinkAt(t, seed) ? 'blink' : 'open' }, o));
    const meP = (o) => face(0.2, Object.assign({}, o, { flip: d < 0, skew: (o.skew || 0) * d }));
    const kaP = (o) => face(1.7, Object.assign({}, o, { flip: d > 0, skew: (o.skew || 0) * -d }));
    const ka = (p, x) => {   // rising from below: nothing of him shows under the screen's edge (or over the Dock)
      if (fromBelow) { ctx.save(); ctx.beginPath(); ctx.rect(-1e4, -1e4, 2e4, 1e4 + L.bottom); ctx.clip(); }
      P.pet(p, L.friend, x, kf, ks);
      if (fromBelow) ctx.restore();
    };
    draw({ P, k, at, meP, kaP, ka, me: (p, x) => P.pet(p, L.me, x, L.floor) });
    if (!fromBelow && ((t > 0.05 && t < 0.45) || (t > end - 0.5 && t < end))) { const u = t < 1 ? prog(t, 0.05, 0.45) : prog(t, end - 0.5, end); P.mat('puff', at(212), L.floor - 50 * k, 4, 1 - u); }
  }
  const happyBounce = (t, a) => hop(t, a, 0.26, 3) + hop(t, a + 0.3, 0.26, 3);
  const after = (t, a) => (t > a ? { eyeMode: 'happy', mouth: 'smile', blush: true } : {});

  function boop(ctx, t, L) {
    greet(ctx, t, L, 3.2, ({ P, k, at, meP, kaP, ka, me }) => {
      const tt = freeze(t, 1.15, 0.1), step = easeInOut(prog(tt, 0.55, 0.95)), lean = Math.sin(Math.PI * prog(tt, 0.95, 1.45));
      const o = { jumpY: hop(tt, 0.55, 0.4, 6) + happyBounce(tt, 1.6), skew: -0.13 * lean, ...(tt > 1.05 && tt < 1.6 ? { eyeMode: 'happy' } : {}), ...after(tt, 1.1) };
      ka(kaP(o), at(lerp(220, 172, step))); me(meP(o), at(lerp(0, 48, step)));
      if (t > 1.15 && t < 1.8) { const u = prog(t, 1.15, 1.8); P.mat('puff', at(106), L.floor - (120 + 6 * u) * k, 2, 1 - u); P.mat('heart', at(102), L.floor - (150 + 50 * easeOut(u)) * k, 3, 1 - easeIn(u)); }
    });
  }
  function bump(ctx, t, L) {
    greet(ctx, t, L, 3.4, ({ P, k, at, meP, kaP, ka, me }) => {
      const hit = 0.95, tt = freeze(t, hit, 0.08);
      const back = easeOut(prog(tt, 0.5, 0.72)), dash = easeIn(prog(tt, 0.72, hit)), recoil = easeOut(prog(tt, hit, 1.35));
      const squash = tt >= hit ? 1 - prog(tt, hit, hit + 0.22) : 0;
      const wob = tt > hit && tt < 1.6 ? Math.round(Math.sin((tt - hit) * 40) * 2 * (1 - prog(tt, hit, 1.6))) : 0;
      const o = { sx: 1 - 0.12 * squash, sy: 1 + 0.08 * squash, shakeX: wob, jumpY: hop(tt, hit, 0.4, 5) + happyBounce(tt, 1.75), skew: 0.06 * back * (1 - dash),
        ...(tt > 0.5 && tt < hit ? { eyeMode: 'squint', brow: 'cross' } : {}), ...(tt >= hit && tt < 1.5 ? { eyeMode: 'wide', mouth: 'open' } : {}), ...after(tt, 1.5) };
      const off = -14 * back * (1 - dash) + 64 * dash - 30 * recoil;
      ka(kaP(o), at(220 - off)); me(meP(o), at(off));
      if (t > hit && t < hit + 0.5) { const u = prog(t, hit, hit + 0.5); P.mat('puff', at(100 - 30 * u), L.floor - 50 * k, 3, 1 - u); P.mat('puff', at(106 + 30 * u), L.floor - 40 * k, 3, 1 - u); P.burst(at(110), L.floor - 60 * k, u, ['#fff6c0'], 6, 10, 26); }
    });
  }
  function clink(ctx, t, L) {
    greet(ctx, t, L, 3.2, ({ P, k, at, meP, kaP, ka, me }) => {
      const top = 1.05, tt = freeze(t, top, 0.08);
      const step = easeInOut(prog(tt, 0.5, 0.8)), up = prog(tt, 0.8, top), down = prog(tt, top, 1.3);
      const jump = tt < top ? Math.sin(up * Math.PI / 2) * 12 : 12 * (1 - easeIn(down));
      const lean = tt < top ? easeOut(up) : 1 - easeInOut(prog(tt, top, 1.45));
      const o = { jumpY: (tt > 0.8 && tt < 1.3 ? jump : 0) + happyBounce(tt, 1.6), skew: -0.3 * lean, ...(tt > 0.8 && tt < 1.3 ? { eyeMode: 'happy', mouth: 'smile' } : {}), ...after(tt, 1.3) };
      ka(kaP(o), at(lerp(220, 180, step))); me(meP(o), at(lerp(0, 40, step)));
      if (t > top && t < top + 0.55) { const u = prog(t, top, top + 0.55); P.burst(at(110), L.floor - 196 * k, u); P.mat('spark', at(102), L.floor - 210 * k, 3, 1 - u); }
    });
  }
  function dance(ctx, t, L) {
    greet(ctx, t, L, 3.4, ({ P, k, at, meP, kaP, ka, me }) => {
      const jumpY = [[0.6, 0.34, 5], [1.0, 0.38, 8], [1.45, 0.5, 13]].reduce((a, [s0, d, h]) => a + hop(t, s0, d, h), 0);
      const turned = t > 1.19 && t < 1.7;   // around on the middle hop, back on the last
      const o = { jumpY: jumpY + hop(t, 2.15, 0.26, 3), sy: t > 1.95 && t < 2.1 ? 0.92 : 1, ...(t > 0.55 && t < 1.95 ? { eyeMode: 'happy', mouth: 'smile' } : {}), ...after(t, 1.95) };
      const a = kaP(o), b = meP(o);
      if (turned) { a.flip = !a.flip; b.flip = !b.flip; }
      ka(a, at(220)); me(b, at(0));
      if (t > 1.95 && t < 2.7) for (const [x, y, dl] of [[-50, 170, 0], [70, 200, 0.1], [160, 180, 0.05], [280, 200, 0.15]]) P.mat('spark', at(x), L.floor - (y + 20 * prog(t, 1.95, 2.7)) * k, 3, 1 - prog(t, 1.95 + dl, 2.7));
    });
  }
  function paw(ctx, t, L) {
    greet(ctx, t, L, 3.2, ({ P, k, at, meP, kaP, ka, me }) => {
      const touch = 1.0, tt = freeze(t, touch, 0.08);
      const lift = easeOut(prog(tt, 0.5, 0.72)) * (1 - easeInOut(prog(tt, 1.3, 1.55)));
      const step = easeInOut(prog(tt, 0.72, touch)), jump = hop(tt, 0.72, 0.56, 8), back = 6 * easeOut(prog(tt, touch, 1.4));
      const o = { lift, jumpY: jump + happyBounce(tt, 1.6), ...(tt > 0.5 && tt < touch ? { eyeMode: 'wide', brow: 'up', mouth: 'open' } : {}), ...after(tt, touch) };
      ka(kaP(o), at(lerp(220, 168, step) + back)); me(meP(o), at(lerp(0, 52, step) - back));
      if (t > touch && t < touch + 0.5) P.burst(at(110), L.floor - (92 + jump * 2) * k, prog(t, touch, touch + 0.5), ['#ffd84a', '#fff6c0'], 8, 10, 30);
    });
  }

  /* ---------- a visit: their capybara drops out of the notch, says hello, hangs out, says bye, jumps back up ---------- */
  const HANG = 14;   // seconds they just hang out (the whole visit is about 20 s)
  function visit(ctx, t, L) {
    const P = painter(ctx, L), { k } = P, d = L.dir, F = L.floor, MEX = L.x, N = L.notch;
    const LAND = MEX + d * 340 * k, NEAR = MEX + d * 145 * k;
    const hang = t >= 3.9 && t < 3.9 + HANG, tt = t < 3.9 ? t : t - (HANG - 2.7);   // tt: the scene's own clock outside the hang
    const me = pose({ flip: d < 0, eyeMode: blinkAt(t, 0.3) ? 'blink' : 'open' });
    const ka = pose({ flip: d > 0, eyeMode: blinkAt(t, 1.9) ? 'blink' : 'open' });
    let kx = NEAR, kf = F, ks = 1, show = t > 0.45;
    if (!hang && t < 3.9) {
      if (t > 0.5 && t < 1.6) Object.assign(me, { eyeMode: 'wide', brow: 'up', ly: t < 1.1 ? -1 : 0, lx: 1 });
      if (t >= 1.6 && t < 2.9) Object.assign(me, { eyeMode: 'happy', mouth: 'smile', blush: true, jumpY: hop(t, 1.65, 0.32, 6), lx: 1 });
      if (t < 1.4) {   // out of the notch, growing as he falls
        const u = prog(t, 0.45, 1.4);
        kx = lerp(N.x, LAND, easeOut(u)); kf = lerp(N.y + 20 * k, F, easeIn(u)); ks = lerp(0.2, 1, u);
        Object.assign(ka, { noShadow: true, eyeMode: 'happy', mouth: 'open' });
      } else if (t < 1.6) { const u = prog(t, 1.4, 1.6); kx = LAND; ka.sy = 1 - 0.12 * (1 - u); ka.sx = 1 + 0.08 * (1 - u); ka.eyeMode = 'happy'; }
      else if (t < 2.9) { kx = lerp(LAND, NEAR, easeInOut(prog(t, 2.0, 2.9))); ka.jumpY = hop(t, 2.0, 0.45, 7) + hop(t, 2.45, 0.45, 7); ka.mouth = 'smile'; }
      if (t >= 2.95) {   // hello: lean in together
        const lean = Math.sin(Math.PI * prog(t, 2.95, 3.9));
        Object.assign(me, { eyeMode: 'content', blush: true, skew: 0.09 * lean * -d, mouth: 'smile' });
        Object.assign(ka, { eyeMode: 'content', blush: true, skew: 0.09 * lean * d, mouth: 'smile' });
      }
    }
    if (hang) {   // just being together: glances now and then, the odd little bounce
      const h = t - 3.9;
      if ((h % 1.8) < 0.7) { me.lx = 1; ka.lx = 1; me.mouth = 'smile'; }
      ka.jumpY = hop(h % 5.4, 1.3, 0.3, 3);
    }
    if (!hang && t >= 3.9) {
      if (tt < 7.7) {   // goodbye: a little bow and a wink, answered with a wink and a hop
        const bow = Math.sin(Math.PI * prog(tt, 6.6, 7.1));
        Object.assign(ka, { sy: 1 - 0.07 * bow, skew: 0.12 * bow * d, eyeMode: tt > 6.75 && tt < 7.15 ? 'wink' : 'happy', mouth: 'smile' });
        if (tt > 7.0) Object.assign(me, { eyeMode: tt < 7.4 ? 'wink' : 'happy', mouth: 'smile', jumpY: hop(tt, 7.15, 0.3, 5) });
      } else {           // up into the notch, shrinking away; yours watches him go
        const crouch = prog(tt, 7.7, 7.85), u = prog(tt, 7.85, 8.45);
        if (u <= 0) { ka.sy = 1 - 0.12 * crouch; ka.sx = 1 + 0.08 * crouch; }
        else { kx = lerp(NEAR, N.x, easeIn(u)); kf = lerp(F, N.y + 20 * k, easeOut(u)); ks = lerp(1, 0.2, easeIn(u)); Object.assign(ka, { noShadow: true, eyeMode: 'happy' }); }
        Object.assign(me, { flip: N.x < MEX, ly: -1, lx: 1, eyeMode: tt > 8.5 ? 'content' : 'open' });
        if (u >= 1) show = false;
      }
    }
    P.pet(me, L.me, MEX, F);
    if (show) P.pet(ka, L.friend, kx, kf, ks);
    if (t >= 1.4 && t < 1.8) { const u = prog(t, 1.4, 1.8); P.mat('puff', LAND - (50 + 20 * u) * k, F - 8 * k, 3, 1 - u); P.mat('puff', LAND + (38 + 20 * u) * k, F - 8 * k, 3, 1 - u); }
    if (t >= 3.1 && t < 3.9) { const u = prog(t, 3.1, 3.9); P.mat('heart', (MEX + NEAR) / 2 - 10 * k, F - (170 + 60 * easeOut(u)) * k, 3, 1 - easeIn(u)); }
  }

  const GREETINGS = [['dance', 3], ['paw', 3], ['boop', 2], ['bump', 2], ['clink', 2]];   // dance and paw come up most
  const SCENES = { snack: [snackCatch, 3.4], bonk: [snackBonk, 4.9], boop: [boop, 3.2], bump: [bump, 3.4], clink: [clink, 3.2], dance: [dance, 3.4], paw: [paw, 3.2], visit: [visit, 9.2 + HANG - 2.7] };

  function hash(s) {   // FNV-1a, then mixed so similar ids still spread evenly
    let h = 2166136261;
    for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return h >>> 0;
  }
  const api = {
    NAMES: Object.keys(SCENES),
    duration: (name) => (SCENES[name] ? SCENES[name][1] : 0),
    draw(ctx, name, t, L) { boot(); if (SCENES[name]) SCENES[name][0](ctx, Math.max(0, t), L); },
    // the same two waves pick the same greeting on both computers
    greeting(a, b) {
      const total = GREETINGS.reduce((n, [, w]) => n + w, 0);
      let r = hash([a, b].sort().join('|')) % total;
      for (const [name, w] of GREETINGS) { if (r < w) return name; r -= w; }
      return 'dance';
    },
    // you both waved: a dance or a hat clink (a single wave is the paw, a poke the bump, hearts the boop)
    together(a, b) { return hash([a, b].sort().join('|')) % 5 < 3 ? 'dance' : 'clink'; },
    // what each thing a friend sends plays as
    FOR: { wave: 'paw', poke: 'bump', hearts: 'boop', visit: 'visit' },
    // one snack in five bonks him first (decided by the snack's id, so it's the same if you see it again)
    snack: (id) => (hash(id) % 5 === 0 ? 'bonk' : 'snack'),
    // how much room a scene needs beside him (design pixels), to pick the side the friend comes in on
    room: (name) => (name === 'visit' ? 420 : 300),
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Moments = api;
})(typeof window !== 'undefined' ? window : globalThis);
