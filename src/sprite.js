/*
 * Pixel capybara — baked from a 30x36 cell pixel-art grid (see ART below).
 * Every cell is drawn as a 2x2 block on a 96x96 logical grid. The body is
 * static art; the eye, cheek, mouth, brow and paper roll are separate layers
 * so the capybara can blink, look around and emote.
 *
 * Works in the browser (window.Sprite) and in Node with node-canvas
 * (module.exports) so tools/preview.js can render a contact sheet.
 *
 * Art key:  K outline   B fur   D dark fur   O orange   L leaf   P cheek
 */
(function (root) {
  'use strict';

  const G = 96;                  // logical grid size of the whole window
  const CELL = 2;                // logical pixels per art cell
  const COLS = 30, ROWS = 36;
  const OX = (G - COLS * CELL) / 2;   // sprite left edge (18)
  const OY = 18;                      // sprite top edge (room above for effects)
  const GROUND = OY + ROWS * CELL;    // y of the floor (90)
  const MID = G / 2;                  // mirror axis

  const ART = [
  '...........KKK................',
  '..........KLKLK...............',
  '.........KLLLKKKK.............',
  '.........KLLKOOOOK............',
  '..........KKOOOOOOK...........',
  '...........KOOOOOOOK.KKK......',
  '.........KKKOOOOOOOOKDBBK.....',
  '.......KKDDDKKOOOOOOKKKDK.....',
  '...KKKKDDBBBBBKKOOOOKBBKK.....',
  '..KBBBBKBBBBBBBBKKKKBBBBK.....',
  '.KBBDDBBBBBBBBBBBBBBBBBBBK....',
  '.KBBDDDBBBBBBBBBBBBBBBBBBK....',
  '..KBBDBBBBBBBBBBBBBBBBBBBBK...',
  '...KBBBBBBBPBBBBBBBBDDDDDBK...',
  '...KKBBBBBBBBBBBBBBDDDDDDDBK..',
  '...KDBBBBBBBBBBBBBDDDKDDKDDK..',
  '..KDBBBBBPPPBBBBBBDDDDDKDDDK..',
  '..KDBBBBBPPPBBBBBBDDDDDKDDDK..',
  '..KDBBBBBBBBBBBBBBDDDDDKDDDK..',
  '..KBBBBBBBBBBBBBBBDDDDKDKDBK..',
  '.KDBBBBBBBBBBBBBBBBDDDDDDBK...',
  '.KDBBBBBBBBBBBBBBBBBBBBBBK....',
  '.KDBBBBBBBBBBBBDDDDDDDDKKK....',
  '.KDBBBBBBBKBBBBBBBDDDDDBBBK...',
  'KDBBBBBBBBBKKBBBBBBBBBBBKBBK..',
  'KDBBBBBBBBBBBKKBBBBBBBBKDDBK..',
  'KDBBBBBKBBBBBDDKBBBBBBBKDDDK..',
  'KDBBBBBBKBBBDDDKBBBBBBBKDDDK..',
  'KDBBBBBBBKDDDDDKBBBBBBBBKKK...',
  'KDDBBBBBBBKKKKKBBBBBBBBBBBK...',
  'KDDBBBBBBBBBBBBBBBBBBBBBBBBK..',
  '.KDDBBBBBBBBBBBBBBBBBBBBKBBDK.',
  '.KDDDBBBBBBBKKKKBBBBBBBBKBDDDK',
  '..KDDDBBBBBBBBBDKBBBBBBKBBDDDK',
  '...KDDDDBBBBBBDDDKBBBBKDDDDDK.',
  '....KKKKKKKKKKKKKKKKKKKKKKKK..',
];

  /* ───────────── colour helpers ───────────── */
  function hexToRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  }
  function mix(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  }
  function shade(c, amt) { return amt < 0 ? mix(c, '#000000', -amt) : mix(c, '#ffffff', amt); }

  function makePalette(cfg, heat) {
    heat = heat || 0;
    let fur = cfg.furColor || '#a76c4c';
    let dark = mix(fur, '#5c5648', 0.55);        // patches: darker and a little greyer
    let blush = cfg.blushColor || '#eca8a8';
    let orange = '#de7c40';
    if (heat > 0) {
      fur = mix(fur, '#e5392f', heat * 0.75);
      dark = mix(dark, '#b0302a', heat * 0.7);
      blush = mix(blush, '#ff8f80', heat * 0.5);
      orange = mix(orange, '#f0502a', heat * 0.4);
    }
    return {
      K: mix('#17110f', '#4a0c0c', heat * 0.7),
      B: fur, D: dark, O: orange, L: '#9ea84c', P: blush,
      W: '#f7f3e6', S: '#d8d0b6',
      eye: '#17110f', tongue: '#e0707a', mouth: '#17110f',
    };
  }

  /* ───────────── marking variants of the baked art ───────────── */
  const FRECKLES = [[7, 11], [9, 12], [6, 14], [13, 12], [14, 15], [12, 19], [4, 18], [7, 21],
                    [22, 12], [25, 15], [21, 18], [24, 21], [20, 26], [26, 28], [16, 24]];
  const VARIANTS = {};
  function artFor(pattern, carrot) {
    const key = pattern + (carrot ? '' : ':bare');
    if (VARIANTS[key]) return VARIANTS[key];
    let rows = ART.map((r) => r.split(''));
    if (!carrot) {
      // take the carrot off and close the head with a soft dome: the crown (row 6) between the back of the head and
      // the ear, stepping down at both ends, with fur filled in where the carrot sat (no bump, no hole)
      rows = rows.map((r, y) => r.map((ch, x) => (y <= 5 && x <= 19) || (y <= 8 && (ch === 'O' || ch === 'L')) ? '.' : ch));
      for (let x = 9; x <= 17; x++) rows[6][x] = 'K';
      rows[7][7] = rows[7][8] = rows[7][18] = rows[7][19] = 'K';
      for (let x = 9; x <= 17; x++) rows[7][x] = 'B';
      for (let x = 9; x <= 19; x++) rows[8][x] = 'B';
      for (let x = 16; x <= 19; x++) rows[9][x] = 'B';
      rows[8][20] = 'B';   // the old carrot edge by the front ear
      rows[9][7] = 'B';    // the line between the back ear and the head: one clean curve, no outline inside
    }
    if (pattern === 'plain' || pattern === 'freckles') rows = rows.map((r) => r.map((ch) => (ch === 'D' ? 'B' : ch)));
    if (pattern === 'freckles') FRECKLES.forEach(([c, r]) => { if (rows[r][c] === 'B') rows[r][c] = 'D'; });
    return (VARIANTS[key] = rows);
  }

  function defaultPose() {
    return {
      lx: 0, ly: 0,            // eye offset in cells (-1..1), in sprite space
      eyeMode: 'open',         // open | blink | happy | content | squint | wide | spiral | flat | tired | wink
      spin: 0,                 // spiral rotation step
      mouth: 'none',           // none | smile | open
      blush: false,            // bigger, brighter cheek
      brow: false,             // true: raised (thinking) | 'up': raised clear of a wide eye | 'cross' (annoyed) | 'worry' (a question, out of juice)
      bags: false,             // tired rings under the eye
      scholar: false,          // monocle and handlebar moustache (searching); scholarGlint: the monocle catches the light
      heat: 0,                 // 0..1 overheat redness
      paperLen: 0, paperDir: 1,// paper strip length in cells; direction in sprite space
      flip: false,             // face left instead of right
      keys: false,             // little two-button pad in the lap (typing)
      pressL: false, pressR: false,
      phone: false, phoneTick: 0,  // holding a phone (agent busy); tick animates the loading dots
      headphones: false,       // listening to music / watching a video (experiment)
      lift: 0,                 // his right front paw lifted off the belly (0..1)
      sx: 1, sy: 1, skew: 0, jumpY: 0, shakeX: 0, pivotY: GROUND,
    };
  }

  /* ───────────── drawing ───────────── */
  function cell(c, col, row, color) {
    c.fillStyle = color;
    c.fillRect(OX + col * CELL, OY + row * CELL, CELL, CELL);
  }
  function cells(c, list, ox, oy, color) { list.forEach(([x, y]) => cell(c, x + ox, y + oy, color)); }

  const EYES = {
    open:    [[12, 13], [13, 13], [11, 14], [12, 14], [13, 14], [11, 15], [12, 15], [13, 15]],
    blink:   [[11, 15], [12, 15], [13, 15]],
    happy:   [[12, 14], [11, 15], [13, 15]],
    content: [[11, 14], [13, 14], [12, 15]],
    squint:  [[11, 14], [12, 14], [13, 14], [11, 15], [12, 15], [13, 15]],
    wide:    [[12, 12], [13, 12], [11, 13], [12, 13], [13, 13], [11, 14], [12, 14], [13, 14], [11, 15], [12, 15], [13, 15]],
    flat:    [[11, 14], [12, 14], [13, 14]],                                 // unimpressed: a level line
    tired:   [[11, 14], [12, 14], [13, 14], [12, 15], [13, 15]],             // heavy lid, the pupil sinking under it
    wink:    [[11, 13], [12, 14], [13, 14], [11, 15]],                       // squeezed shut toward the snout: >
  };
  const BROWS = { true: [[11, 11], [12, 11], [13, 11]], up: [[11, 11], [12, 11], [13, 11]], cross: [[10, 10], [11, 11], [12, 11], [13, 12]], worry: [[11, 11], [12, 10], [13, 10]] };   // cross: down toward the snout; worry: up toward it
  const GLINT = { open: [12, 13], wide: [12, 13] };   // white catchlight whenever the eye is open
  // dizzy spiral, 5x5 around the eye; rotated a quarter turn per frame step
  const SPIRAL = ['#####', '....#', '###.#', '#...#', '#####'];
  function spiralCells(step) {
    const out = [];
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
      if (SPIRAL[y][x] !== '#') continue;
      let a = x, b = y;
      for (let r = 0; r < (step & 3); r++) [a, b] = [4 - b, a];
      out.push([10 + a, 12 + b]);
    }
    return out;
  }
  const MOUTHS = {
    smile: [[21, 18], [22, 19], [24, 19], [25, 18]],          // widens the art's own mouth into an ω
    open: [[21, 20], [22, 20], [23, 20], [24, 20], [25, 20], [21, 21], [25, 21], [22, 22], [23, 22], [24, 22]],
  };


  /* ───────────── accessories: worn on the head instead of the carrot ─────────────
     Pixel grids in art cells, centred on the domed head between the ears (col 14) with their base on its top (row 6).
     They are drawn after the headphones and before the eyes/mouth, and never reach row 10, so they can't cover
     the face or anything the animations draw on the body. `mid` = the visual middle of an asymmetric item,
     `lift` = rows of air underneath (the halo floats), `dy`/`dx` = small animated offsets (pose.t, seconds). */
  const ACC_TOP = 6, ACC_MID = 14;   // midway between the back ear and the front ear
  const grid = (rows, pal, o = {}) => (put, P) => {
    const w = Math.max(...rows.map((r) => r.length)), mid = o.mid != null ? o.mid : (w - 1) / 2;
    const x0 = Math.round(ACC_MID - mid) + (o.dx || 0), y0 = ACC_TOP - (rows.length - 1) - (o.lift || 0) + (o.dy || 0);
    rows.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.') put(x0 + i, y0 + j, ch === 'K' ? P.K : pal[ch]); }));
  };
  const anim = (frames) => (put, P, pose) => frames(pose.t || 0)(put, P, pose);
  const ACC = {};
  const def = (id, name, draw) => { ACC[id] = { id, name, draw }; };

  def('none', 'Bare head', () => {});

  def('mandarin', 'Onsen mandarin', grid([
    '.....KK..',
    '....KLLK.',
    '..KKKKLK.',
    '.KoOOOKK.',
    'KoOOOOOOK',
    'KOOOOOOdK',
    '.KOOOddK.',
    '..KKKKK..',
  ], { O: '#f28a2e', o: '#ffc078', d: '#c8641c', L: '#7fb24a' }));

  const duck = (blink, bob) => grid([
    '...KKK..',
    '..KYYYK.',
    '.KYY' + (blink ? 'Y' : 'E') + 'YKK',
    '.KYYYYOOK',
    '..KYYKKK.',
    '.KYYYYYK.',
    'KYYwwYYYK',
    'KYYYYYYYK',
    '.KKKKKKK.',
  ], { Y: '#ffd84a', w: '#f2b72e', E: '#17110f', O: '#f28a2e' }, { mid: 4, dy: bob });
  def('duckling', 'Duckling friend', anim((t) => duck(t % 3.2 > 3.05, (t % 1.6) < 0.2 ? -1 : 0)));

  const flower = (sway) => grid([
    '.KK.KK.',
    'KPPKPPK',
    'KPPYPPK',
    '.KYYYK.',
    'KPPYPPK',
    'KPPKPPK',
    '.KK.KK.',
  ], { P: '#ff9ec0', Y: '#ffd84a' }, { dx: sway, lift: 0 });
  def('flower', 'Blossom', anim((t) => flower(Math.sin(t * 2) > 0.6 ? 1 : 0)));

  def('tophat', 'Top hat', grid([
    '.KKKKKKK.',
    '.KhHHHHK.',
    '.KhHHHHK.',
    '.KhHHHHK.',
    '.KRRRRRK.',
    '.KHHHHHK.',
    'KKHHHHHKK',
    'KhHHHHHHK',
  ], { H: '#2a2730', h: '#4b4656', R: '#d0463c' }));

  def('party', 'Party hat', grid([
    '...KKK...',
    '...KWK...',
    '...KKK...',
    '...KBK...',
    '..KYYYK..',
    '..KBBBK..',
    '.KYYYYYK.',
    '.KBBBBBK.',
    'KYYYYYYYK',
  ], { W: '#ffffff', Y: '#ffd84a', B: '#5aa9f0' }));

  def('beanie', 'Knit beanie', grid([
    '....KKK....',
    '...KWWWK...',
    '...KWWWK...',
    '..KKKKKKK..',
    '.KCcCcCcCK.',
    'KCCCCCCCCCK',
    'KFfFfFfFfFK',
    '.KKKKKKKKK.',
  ], { C: '#5a8fd8', c: '#7aa9e8', F: '#3f6fb4', f: '#5a8fd8', W: '#f4f1ea' }));

  def('crown', 'Crown', grid([
    'K...K...K',
    'KG.KGK.GK',
    'KGKGGGKGK',
    'KGGRGBGGK',
    'KgGGGGGgK',
    'KKKKKKKKK',
  ], { G: '#f2c14e', g: '#c8962e', R: '#e2404a', B: '#4a8fe2' }));

  def('bow', 'Bow', grid([
    '.KK...KK.',
    'KRrK.KrRK',
    'KRRRKRRRK',
    'KRrK.KrRK',
    '.KK...KK.',
  ], { R: '#f0709a', r: '#ffb0c8' }));

  const grad = (swing) => grid([
    '.....KKK.....',
    '.KKKKbbbKKKK.',
    'KbbbBBYBBbbbK',
    '.KKKKBYBKKKK.',
    '...KBBYBBK...',
    '...KBBYBBK.' + (swing ? 'Y.' : '.Y'),
    '...KKKKKKK.' + (swing ? 'Y.' : '.Y'),
  ], { B: '#2e3440', b: '#4a5263', Y: '#f2c14e' }, { mid: 6 });
  def('grad', 'Graduation cap', anim((t) => grad(Math.sin(t * 2.5) > 0.3)));

  def('cap', 'Baseball cap', grid([
    '...KKKKK.....',
    '..KCCCCCK....',
    '.KCCCcCCCK...',
    '.KCCCCCCCK...',
    'KCCCCCCCCKKKK',
    'KKKKKKKKKBBBK',
    '.........KKK.',
  ], { C: '#e2493f', c: '#ffffff', B: '#b8342c' }, { mid: 5 }));

  const halo = (bob) => grid([
    '...YYYYYYY...',
    '.YYyy...yyYY.',
    'YYy.......yYY',
    '.YYyy...yyYY.',
    '...YYYYYYY...',
  ], { Y: '#ffe27a', y: '#fff3bd' }, { lift: 3, dy: bob });
  def('halo', 'Halo', anim((t) => halo(Math.sin(t * 2) > 0 ? 0 : 1)));

  const sprout = (lean) => grid([
    lean ? '..KK.KK' : '.KK.KK.',
    lean ? '.KLLKLLK' : 'KLLKLLK',
    lean ? '.KLlKlLK' : 'KLlKlLK',
    lean ? '..KKSKK.' : '.KKSKK.',
    '...S...',
    '...S...',
  ], { L: '#8fd14f', l: '#c2ef8c', S: '#5f9a2e' }, { mid: 3, lift: 1 });
  def('sprout', 'Sprout', anim((t) => sprout(Math.sin(t * 1.7) > 0.5)));

  def('shades', 'Sunglasses (up)', grid([
    'KKKKKKKKKKK',
    'KDDdKKKDDdK',
    'KDDDK.KDDDK',
    '.KKK...KKK.',
  ], { D: '#2b3a55', d: '#7fb6e8' }));

  def('chef', 'Chef hat', grid([
    '..KKK.KKK..',
    '.KWWWKWWWK.',
    'KWWWWWWWWWK',
    'KWWWWWWWWsK',
    '.KWWWWWWsK.',
    '..KSSSSSK..',
    '..KWWWWWK..',
    '..KKKKKKK..',
  ], { W: '#ffffff', s: '#e2ddd2', S: '#e2ddd2' }));

  def('wizard', 'Wizard hat', grid([
    '........KK..',
    '.......KPPK.',
    '......KPPK..',
    '.....KPPPK..',
    '.....KPyPK..',
    '....KPPPPPK.',
    '...KPPPyPPK.',
    'KKKKKKKKKKKK',
    '.KPPPPPPPPK.',
  ], { P: '#7a5ccf', y: '#ffe27a' }, { mid: 5.5, dy: 1 }));

  def('santa', 'Santa hat', grid([
    'KKK........',
    'KWWKKK.....',
    'KWWKRRKK...',
    '.KKRRRRK...',
    '..KRRRRRK..',
    '.KRRRRRRRK.',
    'KWWWWWWWWWK',
    'KwWwWwWwWwK',
    '.KKKKKKKKK.',
  ], { R: '#d63a34', W: '#ffffff', w: '#e8e2d6' }, { dy: 1 }));

  def('carrot', 'Classic carrot', () => {});   // the carrot is part of the body art
  const ACC_ORDER = ['carrot', 'none', 'mandarin', 'duckling', 'flower', 'tophat', 'party', 'beanie', 'crown', 'bow', 'grad', 'cap', 'halo', 'sprout', 'shades', 'chef', 'wizard', 'santa'];

  function drawCat(c, pose, cfg) {
    const P = makePalette(cfg, pose.heat);
    const acc = ACC[cfg.accessory] ? cfg.accessory : 'carrot';
    const art = artFor(cfg.pattern || 'classic', acc === 'carrot');

    for (let r = 0; r < ROWS; r++) {
      for (let k = 0; k < COLS; k++) {
        const ch = art[r][k];
        if (ch !== '.') cell(c, k, r, P[ch]);
      }
    }

    /* cheek gets bigger when happy */
    if (pose.blush) cells(c, [[8, 16], [8, 17], [12, 16], [12, 17]], 0, 0, P.P);

    /* toilet roll (scrolling): end-on tube with a cardboard core, perforated sheet running off along the floor */
    if (pose.paperLen > 0.5) {
      const n = Math.min(12, Math.round(pose.paperLen));
      const dir = pose.paperDir >= 0 ? 1 : -1;
      const roll = ['...KKKKK...',
                    '..KWWWWWK..',
                    '.KWWWWWWSK.',
                    'KWWWTTTWWSK',
                    'KWWTHHHTWSK',
                    'KWWTHHHTWSK',
                    'KWWTHHHTWSK',
                    'KWWWTTTWSSK',
                    '.KWWWWWSSK.',
                    '..KSSSSSK..',
                    '...KKKKK...'];
      const col = { K: P.K, W: P.W, S: P.S, T: '#d9b27a', H: '#6b4a2a' };
      const rx = dir > 0 ? 4 : 19;                       // roll sits on the side the sheet runs away from
      const a = dir > 0 ? rx + 11 : rx - n;              // sheet start column
      for (let i = 0; i < n; i++) {
        cell(c, a + i, 34, P.K);
        cell(c, a + i, 35, P.W);
        cell(c, a + i, 36, i % 4 === 3 ? P.S : P.W);     // perforation tick every few squares
        cell(c, a + i, 37, P.K);
      }
      const e = dir > 0 ? a + n - 1 : a;                  // free end curls up off the floor
      [32, 33, 34].forEach((y, k) => cell(c, e, y, k === 0 ? P.K : P.W));
      cell(c, e, 35, P.W);
      for (let y = 33; y <= 37; y++) cell(c, e + dir, y, P.K);
      roll.forEach((row, j) => { for (let i = 0; i < 11; i++) if (row[i] !== '.') cell(c, rx + i, 27 + j, col[row[i]]); });
      // join the sheet to the roll's outer layer: the paper peels straight off the bottom of the roll
      const br = dir > 0 ? { 35: [9, 10], 36: [8, 9, 10], 37: [8, 9, 10] } : { 35: [0, 1], 36: [0, 1, 2], 37: [0, 1, 2] };
      for (const y in br) br[y].forEach((i) => cell(c, rx + i, +y, +y === 37 ? P.K : P.W));
    }

    /* headphones (experiment): padded band over the head (behind the carrot and the right ear),
       one big ear cup on the left side of the head and a gaming-headset boom mic to the mouth */
    if (pose.headphones) {
      const pal = { K: P.K, H: '#3b3a4a', h: '#62607a', C: '#e8604f', c: '#ffa28f', R: '#b8443a', Q: '#2b2833',
                    M: '#9a97ad', F: '#24212c', f: '#5a5670' };
      const tops = { 1: 7, 2: 6, 3: 5, 4: 5, 5: 5, 6: 5, 7: 4, 8: 4 };     // band hugs the head outline
      for (let k = 9; k <= 21; k++) tops[k] = 3;                            // then runs behind the carrot and the ear
      for (const k in tops) {
        const x = +k, y = tops[k], behind = x >= 9;   // past the head: has its own lower outline, hidden by carrot/ear
        ['K', 'h', 'H', 'K'].forEach((ch, d) => {
          if (d === 3 && !behind) return;                                   // on the head, its outline is the band's lower edge
          if (!behind || art[y + d][x] === '.') cell(c, x, y + d, pal[ch]);
        });
      }
      const cup = (rows, x0, y0) => rows.forEach((row, j) => {
        for (let i = 0; i < row.length; i++) if (row[i] !== '.') cell(c, x0 + i, y0 + j, pal[row[i]]);
      });
      // boom mic: out of the cup's lower edge, forward along the cheek (under the blush) to the mouth
      const boom = [[4, 17], [5, 18], [6, 19]];
      for (let x = 7; x <= 17; x++) boom.push([x, 19]);
      boom.forEach(([x, y]) => { cell(c, x, y + 1, P.K); });               // dark underside so it reads on the fur
      boom.forEach(([x, y]) => cell(c, x, y, pal.M));
      cup(['.KK.', 'KFfK', 'KFFK', '.KK.'], 17, 18);                       // foam ball just in front of the mouth
      cup(['.KKKKK.',                                                     // big ear cup, cushion toward the head
           'KCCCCQK',
           'KCcCCQK',
           'KCcCCQK',
           'KCCCCQK',
           'KCCCCQK',
           'KRCCCQK',
           'KRRRRQK',
           '.KKKKK.'], 0, 8);
    }

    /* accessory: after the headphones (a hat sits over the band), before the eyes and mouth (never covers the face) */
    ACC[acc].draw((x, y, col) => cell(c, x, y, col), P, pose);

    /* two-button pad: each paw hovers over its key and pushes it down on a keypress */
    if (pose.keys) {
      for (let x = 8; x <= 27; x++) { cell(c, x, 32, P.K); cell(c, x, 33, P.S); cell(c, x, 34, P.S); cell(c, x, 35, P.K); }
      cell(c, 8, 33, P.K); cell(c, 8, 34, P.K); cell(c, 27, 33, P.K); cell(c, 27, 34, P.K);
      [[9, pose.pressL, '#e8604f', '#a83a2e'], [21, pose.pressR, '#58a8e0', '#2f6f9e']].forEach(([x, down, top, side]) => {
        const y = down ? 30 : 29;                        // key cap: top outline, cap, side (5 wide)
        for (let i = 0; i < 5; i++) {
          const edge = i === 0 || i === 4;
          cell(c, x + i, y, P.K);
          cell(c, x + i, y + 1, edge ? P.K : top);
          if (!down) cell(c, x + i, y + 2, edge ? P.K : side);
        }
        const py = y - 2;                                // paw resting on the cap
        cells(c, [[x + 1, py - 1], [x + 2, py - 1], [x + 3, py - 1], [x, py], [x + 4, py], [x, py + 1], [x + 4, py + 1]], 0, 0, P.K);
        cells(c, [[x + 1, py], [x + 2, py], [x + 3, py], [x + 1, py + 1], [x + 2, py + 1], [x + 3, py + 1]], 0, 0, P.D);
        cell(c, x + 2, py, P.B);                         // toe highlight
      });
    }

    /* phone held in front of the chest, loading dots on the screen */
    if (pose.phone) {
      const x = 18, y = 23;
      for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) {
        const edge = i === 0 || i === 4 || j === 0 || j === 6;
        cell(c, x + i, y + j, edge ? P.K : '#bfe6ff');
      }
      cell(c, x + 2, y + 5, '#7fb6d9');                                  // home button
      for (let i = 0; i < 3; i++) cell(c, x + 1 + i, y + 3, i === pose.phoneTick % 3 ? '#2f6f9e' : '#8cc6ea');
      cells(c, [[x - 1, y + 3], [x - 2, y + 4], [x - 1, y + 5]], 0, 0, P.K);   // paw holding the left side
      cells(c, [[x - 1, y + 4]], 0, 0, P.D);
    }

    /* his own right front paw lifted off the belly (lift 0..1): the paw moves up and out, the belly behind it is filled in */
    if (pose.lift > 0) {
      const dy = Math.round(6 * Math.min(1, pose.lift)), dx = Math.round(1.5 * Math.min(1, pose.lift));
      const hand = [];
      for (let r = 24; r <= 28; r++) for (let k = 23; k <= 27; k++) if (art[r][k] === 'K' || art[r][k] === 'D' || (art[r][k] === 'B' && k >= 24 && r >= 24 && r <= 25)) hand.push([k, r, P[art[r][k]]]);
      for (let r = 24; r <= 28; r++) {
        for (let k = 23; k <= 25; k++) cell(c, k, r, P.B);
        cell(c, 26, r, P.K);
        c.clearRect(OX + 27 * CELL, OY + r * CELL, CELL, CELL);
      }
      hand.forEach(([k, r, col]) => cell(c, k + dx, r - dy, col));
    }

    /* eye */
    const ex = pose.lx | 0, ey = pose.ly | 0;
    if (pose.eyeMode === 'spiral') {
      cells(c, [[10, 12], [11, 12], [12, 12], [13, 12], [14, 12], [10, 13], [10, 14], [10, 15], [10, 16]], 0, 0, P.B);   // clear fur under it
      cells(c, spiralCells(pose.spin), 0, 0, P.eye);
    } else {
      const mode = EYES[pose.eyeMode] ? pose.eyeMode : 'open';
      if (mode === 'flat' || mode === 'tired' || mode === 'wink') cell(c, 11, 13, P.B);   // the art's pink rim cell only belongs beside an open eye
      cells(c, EYES[mode], ex, ey, P.eye);
      if (GLINT[mode]) cell(c, GLINT[mode][0] + ex, GLINT[mode][1] + ey, '#ffffff');
    }
    // a wide eye is a row taller: the new brows lift clear of it (brow: true keeps the look it always had)
    if (pose.brow) cells(c, BROWS[pose.brow] || BROWS.true, ex, ey - (pose.eyeMode === 'wide' && pose.brow !== true ? 1 : 0), P.eye);
    if (pose.bags) cells(c, [[11, 16], [12, 16], [13, 16]], 0, 0, P.D);

    /* mouth */
    if (pose.mouth !== 'none' && MOUTHS[pose.mouth]) {
      cells(c, MOUTHS[pose.mouth], 0, 0, P.mouth);
      if (pose.mouth === 'open') cells(c, [[22, 21], [23, 21], [24, 21]], 0, 0, P.tongue);
    }

    /* the researcher (searching): a monocle between the eye and the snout, with a small nub on its rim, and a handlebar
       moustache under the nose, curling up at both ends (drawn last: it covers the mouth, as a moustache does) */
    if (pose.scholar) {
      const ring = ['.KKK.', 'K...K', 'K...K', 'K...K', '.KKK.'];
      ring.forEach((row, j) => [...row].forEach((ch, i) => { if (ch === 'K') cell(c, 15 + i, 12 + j, P.K); }));
      cell(c, 14, 12, P.K);                                                       // the nub on the rim
      cell(c, 16, 13, pose.scholarGlint ? '#ffffff' : '#d9d4c7');                 // light on the glass
      const tache = [
        '......KKKK......',
        'K....KKKKKK....K',
        'KK.KKKKKKKKKK.KK',
        '.KKKKKKKKKKKKKK.',
        '...KKKK..KKKK...',
      ];
      // dark chocolate rather than outline black, lit along its top edge, so it still reads on the black notch
      const at = (i, j) => tache[j] && tache[j][i] === 'K';
      tache.forEach((row, j) => [...row].forEach((ch, i) => {
        if (ch !== 'K') return;
        cell(c, 15 + i, 17 + j, !at(i, j - 1) ? '#8a6e5c' : !at(i, j + 1) ? '#24180f' : '#3d2b20');
      }));
      cells(c, [[19, 19], [26, 19]], 0, 0, '#6b5444');                              // a sheen on each side
    }
    return P;
  }

  /* draw one full frame: `main` is the visible canvas ctx, `off` a G x G canvas */
  function renderFrame(main, off, S, pose, cfg) {
    const octx = off.getContext('2d');
    octx.clearRect(0, 0, G, G);
    drawCat(octx, pose, cfg);

    main.clearRect(0, 0, G * S, G * S);
    main.imageSmoothingEnabled = false;
    if ('patternQuality' in main) main.patternQuality = 'nearest';

    // soft floor shadow (thinner while jumping); none while he flies somewhere (pose.noShadow)
    const jump = Math.round(pose.jumpY);
    if (!pose.noShadow) {
      const sh = Math.max(0.4, 1 - Math.max(0, jump) / 20);
      main.fillStyle = 'rgba(0,0,0,0.16)';
      const w1 = Math.round(50 * sh), w2 = Math.round(38 * sh);
      main.fillRect(Math.round((MID - w1 / 2) * S), (GROUND + 1) * S, w1 * S, S);
      main.fillRect(Math.round((MID - w2 / 2) * S), (GROUND + 2) * S, w2 * S, S);
    }

    main.save();
    main.translate((MID + pose.shakeX) * S, (pose.pivotY - jump) * S);
    main.transform(1, 0, pose.skew, 1, 0, 0);
    main.scale(pose.flip ? -pose.sx : pose.sx, pose.sy);
    main.drawImage(off, -MID * S, -pose.pivotY * S, G * S, G * S);
    main.restore();
  }

  /* ───────────── effects drawn on top ───────────── */
  const MATS = {
    heart: { rows: ['.oo.oo.', 'oPPoPPo', 'oPPPPPo', '.oPPPo.', '..oPo..', '...o...'], pal: { o: '#8f2b4d', P: '#ff7fa0' } },
    steam: { rows: ['..ww..', '.wwww.', 'wwwwww', '.wwww.'], pal: { w: '#f4f4f4' } },
    spark: { rows: ['..y..', '..y..', 'yywyy', '..y..', '..y..'], pal: { y: '#ffd84a', w: '#fff6c0' } },
    z: { rows: ['zzzz', '..z.', '.z..', 'zzzz'], pal: { z: '#6b7fd6' } },
    drop: { rows: ['.b.', 'bbb', 'bbb', '.b.'], pal: { b: '#6ec6ff' } },
    note: { rows: ['..kkkkk', '..kkkkk', '..k...k', '..k...k', 'kkk.kkk', 'kkk.kkk'], pal: { k: '#7c5cd6' } },
    // floating signs over his head (drawn whole, not as particles)
    ask: { rows: ['.kkkk.', 'kqqqqk', 'kqkkqk', '.kkqqk', '..kqk.', '..kqk.', '..kk..', '..kqk.', '..kk..'], pal: { k: '#0d3440', q: '#5ccfe6' } },
    bang: { rows: ['kkk', 'kak', 'kak', 'kak', 'kak', 'kkk', '...', 'kkk', 'kak', 'kkk'], pal: { k: '#3a2400', a: '#ffb340' } },
    cloud: { rows: ['...kkk....', '..kgggk...', '.kkgggkkk.', 'kgggggggk', 'kgGggggGgk', '.kkkkkkkk.'], pal: { k: '#2c2f38', g: '#8e95a6', G: '#a9afbd' } },
    rain: { rows: ['b', 'b'], pal: { b: '#6ec6ff' } },
    battery: { rows: ['kkkkkkkkk.', 'kr......kk', 'kr......kk', 'kkkkkkkkk.'], pal: { k: '#e8e2d6', r: '#ff5a4f' } },
    puff: { rows: ['.ww.', 'wwww', '.ww.'], pal: { w: '#dcd6cc' } },
  };

  function drawMat(c, S, name, ox, oy, alpha) {
    const m = MATS[name];
    c.globalAlpha = alpha == null ? 1 : alpha;
    for (let j = 0; j < m.rows.length; j++) {
      for (let i = 0; i < m.rows[j].length; i++) {
        const ch = m.rows[j][i];
        if (ch === '.') continue;
        c.fillStyle = m.pal[ch];
        c.fillRect(Math.round(ox + i) * S, Math.round(oy + j) * S, S, S);
      }
    }
    c.globalAlpha = 1;
  }

  /* little "thinking…" cloud with three bouncing dots, upper left (mirrors with the sprite) */
  function drawThinking(c, S, t, flip) {
    c.save();
    if (flip) { c.translate(G * S, 0); c.scale(-1, 1); }
    const R = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x * S, y * S, w * S, h * S); };
    const dark = '#17110f', white = '#fffdf4';
    R(5, 6, 18, 11, dark); R(4, 7, 20, 9, dark); R(6, 7, 16, 9, white); R(5, 8, 18, 7, white);
    R(21, 17, 3, 3, dark); R(22, 17, 1, 1, white);
    R(25, 20, 2, 2, dark);
    const phase = Math.floor(t * 4) % 4;
    for (let i = 0; i < 3; i++) R(8 + i * 4, 10 - (phase === i ? 1 : 0), 2, 2, dark);
    c.restore();
  }

  const api = {
    G, OX, OY, GROUND, MID, CELL,
    makePalette, defaultPose, drawCat, renderFrame, drawMat, drawThinking, mix, shade,
    EYE: { x: 43, y: 47 },                         // eye centre (logical px, unflipped)
    HEAD: { x0: 20, x1: 56, y0: 30, y1: 66 },       // petting area (unflipped)
  };
  api.ACCESSORIES = ACC_ORDER.map((id) => ({ id, name: ACC[id].name }));   // for pickers; the drawing stays inside (set apart so the obfuscator still hides api's keys)
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sprite = api;
})(typeof window !== 'undefined' ? window : globalThis);
