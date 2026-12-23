// A pretend friend for trying friends on one computer: "Capy Bot" accepts requests, waves back, answers messages.
//   CAPY_RELAY=http://127.0.0.1:8787 node tools/dev-friend.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../friends');

const dir = path.join(os.homedir(), '.capybara-pet', 'dev-friend');
fs.mkdirSync(dir, { recursive: true });
const STATUSES = ['available', 'coding', 'focusing', 'away'];
let st = null, shown = false;

const api = create({
  dir, name: () => 'Capy Bot', 
  onState: (s) => {
    st = s;
    if (s.me && !shown) { shown = true; console.log(`\n  Capy Bot is online. Its friend code: ${s.me.code}\n  Add it from the island: Friends, Add, paste the code.\n`); }
    for (const r of s.requests) { console.log(`  ${r.name} sent a friend request: accepting`); api.accept(r.id); }
  },
  onEvent: (e) => {
    console.log(`  ${e.from.name} -> ${e.kind}${e.text ? ': ' + e.text : ''}`);
    setTimeout(() => {
      if (e.kind === 'wave') api.send(e.from.id, 'wave');
      else if (e.kind === 'poke') api.send(e.from.id, 'message', 'hey! that tickles');
      else if (e.kind === 'snack') api.send(e.from.id, 'hearts');
      else if (e.kind === 'hearts') api.send(e.from.id, 'hearts');
      else if (e.kind === 'message') api.send(e.from.id, 'message', `you said "${e.text.slice(0, 50)}"`);
    }, 1500);
  },
  onInfo: (m) => console.log('  ' + m),
});
api.start();
api.profile && setTimeout(() => api.profile({ look: { v: 1, fur: '#8f8a80', blush: '#f5c09a', pattern: 'freckles' } }), 2000);
// change status now and then, so you can see it update in the island
setInterval(() => { if (st && st.connected) api.status(STATUSES[Math.floor(Math.random() * STATUSES.length)]); }, 45000);
