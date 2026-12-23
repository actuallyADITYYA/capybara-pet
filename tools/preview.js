// Renders a contact sheet of poses to preview.png (no Electron needed).
//   npm i --no-save canvas && node tools/preview.js
const { createCanvas } = require('canvas');
const fs = require('fs');
const path = require('path');
const Sprite = require('../src/sprite');

const S = 3;
const G = Sprite.G;
const cfg = { furColor: '#a76c4c', blushColor: '#eca8a8', pattern: 'classic' };
const P = (o) => Object.assign(Sprite.defaultPose(), o);

const poses = [
  ['idle', P({})],
  ['blink', P({ eyeMode: 'blink' })],
  ['look up-left', P({ lx: -1, ly: -1 })],
  ['facing left', P({ flip: true, lx: 1 })],
  ['hunt', P({ eyeMode: 'wide', sy: 0.93, sx: 1.04, skew: 0.04 })],
  ['purr', P({ eyeMode: 'happy', mouth: 'smile', blush: true }), ['heart']],
  ['typing hop', P({ jumpY: 2, skew: 0.05, ly: 1, keys: true, pressL: true })],
  ['typing (right key)', P({ ly: 1, keys: true, pressR: true })],
  ['typing facing left', P({ flip: true, lx: 1, keys: true, pressR: true })],
  ['overheat', P({ eyeMode: 'squint', mouth: 'open', heat: 1 }), ['steam', 'drop']],
  ['scroll', P({ paperLen: 8, paperDir: 1, ly: 1 })],
  ['scroll (left)', P({ paperLen: 8, paperDir: -1, ly: 1 })],
  ['happy hop', P({ eyeMode: 'happy', mouth: 'smile', blush: true, jumpY: 8 }), ['spark']],
  ['mochi drag', P({ eyeMode: 'squint', mouth: 'open', sy: 1.18, sx: 0.9, pivotY: 62 })],
  ['stretch', P({ eyeMode: 'content', mouth: 'open', sx: 1.11, sy: 1.11 })],
  ['drowsy', P({ eyeMode: 'squint', ly: 1 })],
  ['sleep', P({ eyeMode: 'blink' }), ['z']],
  ['yawn', P({ eyeMode: 'blink', mouth: 'open', sy: 1.08, sx: 0.97 })],
  ['dizzy', P({ eyeMode: 'spiral', spin: 0, mouth: 'open', skew: 0.06 }), ['spark']],
  ['headphones', P({ eyeMode: 'content', mouth: 'smile', headphones: true })],
  ['busy (agent)', P({ ly: 1, lx: 1, brow: true, phone: true, phoneTick: 1 }), ['think', 'drop']],
  ['big stretch', P({ eyeMode: 'squint', mouth: 'open', sy: 1.27, sx: 0.88, skew: -0.2, pivotY: 85 })],
  ['plain markings', P({}), [], { pattern: 'plain' }],
  ['freckles', P({}), [], { pattern: 'freckles', furColor: '#c9a06b' }],
  ['dark fur', P({}), [], { furColor: '#6e4a38', blushColor: '#f0b0c0' }],
];

const cols = 6;
const cell = G * S;
const rows = Math.ceil(poses.length / cols);
const sheet = createCanvas(cols * cell, rows * cell);
const sc = sheet.getContext('2d');
sc.fillStyle = '#dfe9d2'; sc.fillRect(0, 0, sheet.width, sheet.height);

const off = createCanvas(G, G);
const tile = createCanvas(cell, cell);
const tc = tile.getContext('2d');

function drawFx(c, list, flip) {
  const m = (x, w) => (flip ? G - x - w : x);
  list.forEach((k) => {
    if (k === 'heart') { Sprite.drawMat(c, S, 'heart', m(24, 7), 28); Sprite.drawMat(c, S, 'heart', m(36, 7), 22); }
    if (k === 'steam') { Sprite.drawMat(c, S, 'steam', m(36, 6), 8, 0.9); Sprite.drawMat(c, S, 'steam', m(48, 6), 4, 0.7); }
    if (k === 'drop') Sprite.drawMat(c, S, 'drop', m(32, 3), 38);
    if (k === 'spark') { Sprite.drawMat(c, S, 'spark', m(24, 5), 30); Sprite.drawMat(c, S, 'spark', m(50, 5), 26); }
    if (k === 'z') { Sprite.drawMat(c, S, 'z', m(26, 4), 36); Sprite.drawMat(c, S, 'z', m(20, 4), 28); }
    if (k === 'think') Sprite.drawThinking(c, S, 0.3, flip);
  });
}

// one transparent PNG per pose for the README
const shots = path.join(__dirname, '..', 'docs', 'screenshots');
fs.mkdirSync(shots, { recursive: true });

poses.forEach(([label, pose, fx, over], i) => {
  Sprite.renderFrame(tc, off, S, pose, Object.assign({}, cfg, over || {}));
  drawFx(tc, fx || [], pose.flip);
  fs.writeFileSync(path.join(shots, label.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '').toLowerCase() + '.png'), tile.toBuffer('image/png'));
  const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
  sc.drawImage(tile, x, y);
  sc.fillStyle = '#333'; sc.font = '12px sans-serif'; sc.fillText(label, x + 6, y + 14);
});

const out = path.join(__dirname, '..', 'preview.png');
fs.writeFileSync(out, sheet.toBuffer('image/png'));
fs.copyFileSync(out, path.join(shots, 'all-poses.png'));
console.log('wrote', out, 'and', shots);
