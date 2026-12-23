// Generates assets/icon.png (app icon) and assets/tray.png from the sprite.
//   npm i --no-save canvas && node tools/make-icons.js
const { createCanvas } = require('canvas');
const fs = require('fs');
const path = require('path');
const Sprite = require('../src/sprite');

const cfg = { furColor: '#a76c4c', blushColor: '#eca8a8', pattern: 'classic' };
const G = Sprite.G, S = 6;
const off = createCanvas(G, G);
const big = createCanvas(G * S, G * S);
const pose = Sprite.defaultPose();
Sprite.renderFrame(big.getContext('2d'), off, S, pose, cfg);

// app icon: 512x512 rounded mossy tile with the whole capybara (sprite is 60x72 logical px)
const icon = createCanvas(512, 512);
const ic = icon.getContext('2d');
ic.fillStyle = '#dfe9d2';
ic.beginPath(); ic.roundRect(0, 0, 512, 512, 96); ic.fill();
ic.imageSmoothingEnabled = false;
ic.drawImage(big, 14 * S, 14 * S, 68 * S, 80 * S, 56, 24, 400, 470);
fs.mkdirSync(path.join(__dirname, '..', 'assets'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'assets', 'icon.png'), icon.toBuffer('image/png'));

// tray icon: head and orange only, transparent background
const tray = createCanvas(64, 64);
const tc = tray.getContext('2d');
tc.imageSmoothingEnabled = false;
tc.drawImage(big, 18 * S, 18 * S, 50 * S, 50 * S, 0, 0, 64, 64);
fs.writeFileSync(path.join(__dirname, '..', 'assets', 'tray.png'), tray.toBuffer('image/png'));
console.log('icons written');
