// Records short clips of the real pet renderer with scripted events (no real mouse/keyboard).
//   npx electron tools/record.js            → tools/recordings/<scene>.mp4 (+ .jpg poster)
// Renders src/index.html offscreen, feeds it the same IPC events main.js would, grabs a frame
// every 1/30 s and encodes each scene with ffmpeg onto a flat background.
const { app, BrowserWindow, ipcMain } = require('electron');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const FPS = 30, SCALE = 4, SIZE = 96 * SCALE, BG = process.env.BG || '#f6efe3';
const OUT = path.join(__dirname, 'recordings');
const settings = {
  name: '', furColor: '#a76c4c', blushColor: '#eca8a8', pattern: 'classic', scale: SCALE,
  sound: false, agentReactions: true, fixedMessage: '', firstRun: false, _platform: process.platform,
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  ipcMain.handle('get-settings', () => settings);
  ipcMain.handle('save-settings', () => settings);
  const win = new BrowserWindow({
    width: SIZE, height: SIZE, show: false, transparent: true, frame: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), offscreen: true, contextIsolation: true },
  });
  win.webContents.setFrameRate(FPS);
  let latest = null, frames = null;
  win.webContents.on('paint', (_e, _dirty, img) => { latest = img; });

  const send = (ch, ...a) => win.webContents.send(ch, ...a);
  const js = (code) => win.webContents.executeJavaScript(code);
  const cursor = (x, y, gx = 1000 + x, gy = 600 + y) => send('cursor', { x, y, gx, gy });
  const mouse = (type, x, y) => js(`window.dispatchEvent(new MouseEvent('${type}', { clientX: ${x}, clientY: ${y}, screenX: ${x}, screenY: ${y}, button: 0 })); 0`);
  // pretend `sec` seconds of idle time have passed (renderer clocks read performance.now)
  const skipTime = (sec) => js(`(() => { const o = performance.now.bind(performance), d = ${sec * 1000}; performance.now = () => o() + d; })(); 0`);

  async function scene(name, script) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) return;
    await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
    cursor(SIZE / 2 + 30, SIZE * 0.4);                       // neutral cursor: faces right, eyes level
    await wait(600);
    const dir = path.join(OUT, name);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    frames = 0;
    const timer = setInterval(() => {
      if (latest) fs.writeFileSync(path.join(dir, String(frames++).padStart(4, '0') + '.png'), latest.toPNG());
    }, 1000 / FPS);
    await script();
    clearInterval(timer);
    const mp4 = path.join(OUT, name + '.mp4');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, '%04d.png'),
      '-filter_complex', `color=c=${BG}:s=${SIZE}x${SIZE}:r=${FPS}[bg];[bg][0]overlay=shortest=1,format=yuv420p`,
      '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-movflags', '+faststart', mp4]);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `select=eq(n\\,${Math.min(frames - 1, 45)})`, '-frames:v', '1', '-q:v', '3', path.join(OUT, name + '.jpg')]);
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(name, frames, 'frames');
  }

  fs.mkdirSync(OUT, { recursive: true });

  await scene('look-around', async () => {
    const pts = [[340, 120], [360, 300], [200, 360], [30, 300], [20, 90], [180, 20], [360, 60]];
    for (const [x, y] of pts) {
      for (let i = 0; i < 20; i++) { cursor(x + Math.sin(i / 3) * 6, y); await wait(33); }
      await wait(250);
    }
  });

  await scene('typing', async () => {
    for (let i = 0; i < 26; i++) { send('key'); await wait(150 + (i % 3) * 40); }
    await wait(2600);
  });

  await scene('overheat', async () => {
    for (let i = 0; i < 60; i++) { send('key'); await wait(70); }
    await wait(2500);
  });

  await scene('scroll', async () => {
    for (let i = 0; i < 20; i++) { send('wheel', 1); await wait(90); }
    await wait(1800);
    for (let i = 0; i < 20; i++) { send('wheel', -1); await wait(90); }
    await wait(1800);
  });

  await scene('agent', async () => {
    send('agent', 'thinking');
    await wait(5000);
    send('agent', 'done');
    await wait(2200);
  });

  // grab, pull slowly up and down (stretch), let go (jelly wobble)
  await scene('drag', async () => {
    const gx = 200, gy = 290;
    await mouse('mousedown', gx, gy);
    for (let i = 0; i < 90; i++) { cursor(gx, gy, 800 + Math.sin(i / 9) * 60, 500 - i * 2); await wait(33); }
    await mouse('mouseup', gx + 40, gy - 40);
    await wait(1800);
  });

  // shake while dragging for >2 s → dizzy
  await scene('dizzy', async () => {
    const gx = 200, gy = 290;
    await mouse('mousedown', gx, gy);
    for (let i = 0; i < 80; i++) { cursor(gx, gy, 800 + (i % 6 < 3 ? 60 : -60) * Math.min(1, i / 4), 500); await wait(33); }
    await mouse('mouseup', gx + 40, gy - 40);
    await wait(2800);
  });

  await scene('purr', async () => {
    for (let i = 0; i < 130; i++) { cursor(150 + (i % 6 < 3 ? i % 3 : 3 - i % 3) * 25, 175, 900 + (i % 6) * 18, 600); await wait(33); }
    await wait(800);
  });

  await scene('sleepy', async () => {
    await skipTime(58);              // drowsy kicks in at 60 s idle, first yawn a few seconds later
    await wait(8500);
    await skipTime(52);              // past 120 s → asleep, Zzz
    await wait(6000);
  });

  await scene('reminder', async () => {
    send('reminder', { kind: 'stretch' });
    await wait(5500);
  });

  console.log('done →', OUT);
  app.exit(0);
});
