// Accessories never disturb the capybara: every accessory in every pose leaves everything from the eyes down exactly
// as the bare head draws it, stays inside the head zone, and the default (carrot) capybara is unchanged.   node test/sprite.test.js
const assert = require('assert');
const { execFileSync } = require('child_process');
const path = require('path');
const Sprite = require('../src/sprite');

// a canvas stand-in: drawCat only ever fills 2x2 cells, so record the final colour of each cell
function raster(S, pose, cfg) {
  const px = new Map();
  const ctx = { fillStyle: '', fillRect(x, y) { px.set(x + ',' + y, this.fillStyle); } };
  S.drawCat(ctx, Object.assign(S.defaultPose(), pose), cfg);
  return px;
}
const rowOf = (key) => (Number(key.split(',')[1]) - Sprite.OY) / Sprite.CELL;
const below = (px, row) => [...px].filter(([k]) => rowOf(k) >= row).sort().join('|');

const POSES = {
  idle: {}, blink: { eyeMode: 'blink' }, wide: { eyeMode: 'wide', brow: true }, happy: { eyeMode: 'happy', mouth: 'smile', blush: true },
  spiral: { eyeMode: 'spiral', spin: 2 }, phone: { phone: true, phoneTick: 1 }, headphones: { headphones: true, eyeMode: 'content' },
  typing: { keys: true, pressL: true }, paper: { paperLen: 10, paperDir: -1 }, heat: { heat: 1, mouth: 'open' }, look: { lx: 1, ly: -1 },
};
const LOOKS = [{ furColor: '#a76c4c', blushColor: '#eca8a8', pattern: 'classic' }, { furColor: '#c9a06b', blushColor: '#d9a0d0', pattern: 'freckles' }];
const ids = Sprite.ACCESSORIES.map((a) => a.id);
assert.equal(ids[0], 'carrot', 'the classic carrot is still the first choice');
assert.equal(ids.length, 18, '17 accessories + the carrot');
assert(!ids.includes('mushroom'), 'the mushroom cap was dropped');

let checks = 0;
for (const look of LOOKS) for (const [pname, pose] of Object.entries(POSES)) for (const t of [0, 0.7, 1.55, 3.1]) {
  const bare = raster(Sprite, { ...pose, t }, { ...look, accessory: 'none' });
  for (const id of ids.filter((x) => x !== 'carrot')) {
    const px = raster(Sprite, { ...pose, t }, { ...look, accessory: id });
    // from row 10 down (eyes start at 11) every pixel is exactly the bare capybara's: face, body, phone, keys, paper, headphones
    assert.equal(below(px, 10), below(bare, 10), `${id} changes the capybara below the head in pose ${pname}`);
    // the accessory's own pixels sit in the head zone: rows -4..9, inside the sprite's width
    for (const [k, col] of px) if (bare.get(k) !== col) {
      const [x] = k.split(',').map(Number), r = rowOf(k);
      assert(r >= -4 && r <= 9 && x >= 0 && x < Sprite.G, `${id} draws outside the head zone at ${k} (row ${r})`);
    }
    checks++;
  }
}

// the bare head: nothing left of the carrot above the dome, and the dome is closed (fur under its top line)
const bare = raster(Sprite, {}, { ...LOOKS[0], accessory: 'none' });
assert(![...bare.keys()].some((k) => rowOf(k) <= 5 && (Number(k.split(',')[0]) - Sprite.OX) / Sprite.CELL <= 19), 'no carrot left on the bare head');
// and no outline pixel inside the head: every dark cell above the eyes is on the edge (or shapes the front ear)
{ const K = Sprite.makePalette(LOOKS[0]).K, cellAt = (c, r) => bare.get(`${Sprite.OX + c * 2},${Sprite.OY + r * 2}`);
  const fur = (c, r) => [LOOKS[0].furColor, Sprite.makePalette(LOOKS[0]).D].includes(cellAt(c, r));
  const inside = [];
  for (let r = 0; r <= 10; r++) for (let c = 0; c < 20; c++) if (cellAt(c, r) === K && ((fur(c - 1, r) && fur(c + 1, r)) || (fur(c, r - 1) && fur(c, r + 1)))) inside.push(`${c},${r}`);
  assert.deepEqual(inside, [], 'no outline pixels inside the bare head'); }
for (let col = 9; col <= 17; col++) assert.equal(bare.get(`${Sprite.OX + col * 2},${Sprite.OY + 7 * 2}`), LOOKS[0].furColor, `fur under the dome at col ${col}`);

// existing users keep exactly the capybara they had: the default draws the same as before accessories existed
const old = execFileSync('git', ['show', '54aa57b:src/sprite.js'], { cwd: path.join(__dirname, '..') }).toString();
{   // 54aa57b: the last sprite before accessories
  const m = { exports: {} };
  new Function('module', 'exports', old)(m, m.exports);
  for (const [pname, pose] of Object.entries(POSES)) for (const look of LOOKS) {
    assert.equal([...raster(Sprite, pose, look)].sort().join('|'), [...raster(m.exports, pose, look)].sort().join('|'), `default capybara changed in pose ${pname}`);
  }
}
console.log(`sprite tests OK (${checks} accessory renders checked against the bare capybara)`);
