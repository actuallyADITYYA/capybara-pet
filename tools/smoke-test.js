// Launches the real app, fires fake events and saves screenshots to tools/shots/.
//   xvfb-run -a npx electron tools/smoke-test.js --no-sandbox --disable-gpu
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'capy-')));
require('../main.js');

const outDir = path.join(__dirname, 'shots');
fs.mkdirSync(outDir, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

app.whenReady().then(async () => {
  await wait(2500);
  const [pet] = BrowserWindow.getAllWindows();
  pet.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) errors.push(msg); });
  pet.webContents.on('render-process-gone', (_e, d) => errors.push('renderer gone ' + d.reason));
  pet.webContents.executeJavaScript('window.onerror = (m) => console.error(m); 0');

  const shot = async (name) => {
    const img = await pet.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG());
  };
  const send = (ch, ...a) => pet.webContents.send(ch, ...a);

  await wait(1500); await shot('00-greeting');                 // first-run bubble
  await wait(8500);
  await shot('01-idle');

  send('cursor', { x: 20, y: 90, gx: 500, gy: 500 });           // eyes follow, faces left
  await wait(300); await shot('02-look-left');
  send('cursor', { x: 270, y: 150, gx: 900, gy: 500 });         // cursor on the right → turns to face it
  await wait(300); await shot('02b-faces-right');
  send('cursor', { x: 20, y: 150, gx: 500, gy: 500 }); await wait(300);

  for (let i = 0; i < 14; i++) { send('key'); await wait(60); } // fast typing → overheat
  await wait(250); await shot('03-overheat');
  await wait(2500);

  for (let i = 0; i < 12; i++) { send('wheel', 1); await wait(60); }
  await shot('04-scroll-paper');
  await wait(2200);

  send('agent', 'thinking'); await wait(500); await shot('05-thinking');
  send('agent', 'done'); await wait(250); await shot('06-done-hop');
  await wait(1500);

  send('reminder', { kind: 'stretch' }); await wait(1200); await shot('07-stretch');
  await wait(9000);
  send('reminder', { kind: 'water' }); await wait(900); await shot('08-water');
  await wait(8500);

  // petting: cursor wiggling inside the head
  for (let i = 0; i < 30; i++) { send('cursor', { x: 70 + (i % 2) * 30, y: 140, gx: 800 + (i % 2) * 30, gy: 600 }); await wait(30); }
  await wait(200); await shot('09-purr');

  send('media', true); await wait(1500); await shot('09b-headphones');   // something is playing → headset + notes
  send('media', false); await wait(800);

  app.emit('second-instance');                                  // opens the settings window
  await wait(2000);
  const sw = BrowserWindow.getAllWindows().find((w) => w !== pet);
  sw.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) errors.push('settings: ' + msg); });
  fs.writeFileSync(path.join(outDir, '10-settings.png'), (await sw.webContents.capturePage()).toPNG());

  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'NO RENDERER ERRORS');
  app.exit(0);
});
