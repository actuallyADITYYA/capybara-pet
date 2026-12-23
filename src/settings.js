(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let cfg = null;
  let saveTimer = null;

  /* live preview (blinks now and then) */
  const prev = $('preview'), pctx = prev.getContext('2d');
  const off = document.createElement('canvas'); off.width = off.height = Sprite.G;
  let blinkUntil = 0;
  function drawPreview() {
    if (!cfg) return;
    const pose = Sprite.defaultPose();
    if (performance.now() < blinkUntil) pose.eyeMode = 'blink';
    pose.flip = true;
    Sprite.renderFrame(pctx, off, 2, pose, readLook());
  }
  setInterval(() => { blinkUntil = performance.now() + 140; drawPreview(); setTimeout(drawPreview, 160); }, 3200);

  function readLook() {
    return { furColor: $('fur').value, blushColor: $('blush').value, pattern: $('pattern').value };
  }

  function collect() {
    return {
      name: $('name').value.trim(),
      ...readLook(),
      scale: Number($('scale').value),
      sound: $('sound').checked,
      peek: $('peek').checked,
      launchAtLogin: $('login').checked,
      stretchEvery: Number($('stretch').value) || 0,
      waterEvery: Number($('water').value) || 0,
      pomodoro: { focus: Number($('focus').value) || 25, rest: Number($('rest').value) || 5 },
      messages: cfg.messages,
      fixedMessage: $('fixed').value.trim(),
      agentReactions: $('agent').checked,
      island: $('islandOn').checked,
      islandDisplay: $('islandDisplay').value,
      approvals: $('approvals').checked,
    };
  }

  function changed() {
    drawPreview();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => pet.saveSettings(collect()), 250);
  }

  function renderMessages() {
    const box = $('msgs');
    box.textContent = '';
    cfg.messages.forEach((m, i) => {
      const row = document.createElement('div'); row.className = 'row';
      const time = document.createElement('input'); time.type = 'time'; time.value = m.time;
      const text = document.createElement('input'); text.type = 'text'; text.value = m.text; text.maxLength = 120; text.placeholder = 'What should it say?';
      const del = document.createElement('button'); del.className = 'x'; del.textContent = 'Remove'; del.setAttribute('aria-label', 'Remove message');
      time.addEventListener('change', () => { m.time = time.value; changed(); });
      text.addEventListener('input', () => { m.text = text.value; changed(); });
      del.addEventListener('click', () => { cfg.messages.splice(i, 1); renderMessages(); changed(); });
      row.append(time, text, del);
      box.append(row);
    });
  }

  function snippet(port) {
    const cmd = (ev) => `curl -s -m 1 http://127.0.0.1:${port}/event/${ev} >/dev/null 2>&1 || true`;
    return JSON.stringify({
      hooks: {
        UserPromptSubmit: [{ hooks: [{ type: 'command', command: cmd('thinking') }] }],
        PreToolUse: [{ hooks: [{ type: 'command', command: cmd('thinking') }] }],
        Notification: [{ hooks: [{ type: 'command', command: cmd('done') }] }],
        Stop: [{ hooks: [{ type: 'command', command: cmd('done') }] }],
      },
    }, null, 2);
  }

  function fill() {
    $('name').value = cfg.name; $('fur').value = cfg.furColor; $('blush').value = cfg.blushColor;
    $('pattern').value = cfg.pattern; $('scale').value = String(cfg.scale);
    $('sound').checked = cfg.sound; $('peek').checked = cfg.peek; $('login').checked = cfg.launchAtLogin;
    $('stretch').value = cfg.stretchEvery; $('water').value = cfg.waterEvery;
    $('focus').value = cfg.pomodoro.focus; $('rest').value = cfg.pomodoro.rest;
    $('fixed').value = cfg.fixedMessage; $('agent').checked = cfg.agentReactions;
    $('islandOn').checked = cfg.island; $('islandDisplay').value = cfg.islandDisplay; $('approvals').checked = cfg.approvals;
    $('snippet').textContent = snippet(cfg._agentPort);
    renderMessages();
    drawPreview();
  }

  ['name', 'fur', 'blush', 'pattern', 'scale', 'sound', 'peek', 'login', 'stretch', 'water', 'focus', 'rest', 'fixed', 'agent', 'islandOn', 'islandDisplay', 'approvals']
    .forEach((id) => $(id).addEventListener(id === 'fur' || id === 'blush' ? 'input' : 'change', changed));
  ['name', 'fixed', 'stretch', 'water', 'focus', 'rest'].forEach((id) => $(id).addEventListener('input', changed));

  $('addMsg').addEventListener('click', () => { cfg.messages.push({ time: '09:30', text: '' }); renderMessages(); });
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('snippet').textContent); $('copy').textContent = 'Copied'; }
    catch (e) { $('copy').textContent = 'Select the text and copy it'; }
    setTimeout(() => { $('copy').textContent = 'Copy snippet'; }, 1600);
  });

  /* pomodoro */
  let running = false;
  $('pomoBtn').addEventListener('click', () => {
    clearTimeout(saveTimer);
    pet.saveSettings(collect()).then(() => pet.pomodoro(running ? 'stop' : 'start'));
  });
  pet.on('pomodoro', (p) => {
    running = p.running;
    $('pomoBtn').textContent = running ? 'Stop' : 'Start';
    $('pomoStatus').textContent = running
      ? `${p.phase === 'focus' ? 'Focus' : 'Break'} ${String(Math.floor(p.remaining / 60)).padStart(2, '0')}:${String(p.remaining % 60).padStart(2, '0')}`
      : '';
  });

  pet.on('settings', (s) => { if (cfg) { cfg.peek = s.peek; $('peek').checked = s.peek; cfg.island = s.island; $('islandOn').checked = s.island; } });
  /* friends */
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const ACTS = [['wave', 'Wave'], ['poke', 'Poke'], ['snack', 'Snack'], ['hearts', 'Hearts']];
  let fState = null;
  function info(msg, kind) { $('friendsInfo').textContent = msg || ''; $('friendsInfo').className = 'hint' + (kind === 'error' ? ' bad' : ''); }
  function renderFriends(s) {
    fState = s;
    $('friendsOff').hidden = s.enabled; $('friendsMain').hidden = !s.enabled;
    if (!s.enabled) return;
    $('myCode').textContent = s.me ? s.me.code : '…';
    $('friendsStatus').textContent = s.connected ? `Connected as ${s.me.name}.` : 'Connecting to the friends server…';
    const reqs = $('reqs'); reqs.textContent = '';
    (s.requests || []).forEach((r) => {
      reqs.append(el('div', { className: 'friend' },
        el('div', { className: 'who' }, `${r.name} wants to be friends`, el('small', {}, r.code)),
        el('div', { className: 'acts' },
          el('button', { textContent: 'Accept', onclick: () => pet.friends('accept', r.id) }),
          el('button', { className: 'quiet', textContent: 'Decline', onclick: () => pet.friends('decline', r.id) }))));
    });
    (s.sent || []).forEach((r) => reqs.append(el('p', { className: 'hint', textContent: `Waiting for ${r.name} (${r.code}) to accept.` })));
    const list = $('flist'); list.textContent = '';
    (s.friends || []).forEach((f) => {
      const box = el('input', { type: 'text', maxLength: 80, placeholder: `Say something to ${f.name}` });
      const say = () => { const t = box.value.trim(); if (!t) return; pet.friends('send', f.id, 'message', t); box.value = ''; info(`Sent to ${f.name}.`); };
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter') say(); });
      list.append(el('div', { className: 'friend' },
        el('div', { className: 'who' }, el('i', { className: 'dot' + (f.online ? ' on' : ''), title: f.online ? 'online' : 'offline' }), f.name,
          el('small', {}, f.online ? 'online' : 'offline'),
          el('button', { className: 'link', textContent: 'Remove', onclick: () => { if (confirm(`Remove ${f.name} from your friends?`)) pet.friends('remove', f.id); } }),
          el('button', { className: 'link', textContent: 'Block', onclick: () => { if (confirm(`Block ${f.name}? They won't be able to reach you or add you again.`)) pet.friends('block', f.id); } })),
        el('div', { className: 'acts' }, ...ACTS.map(([k, label]) => el('button', { className: 'quiet', textContent: label, onclick: () => { pet.friends('send', f.id, k); info(`${label} sent to ${f.name}${f.online ? '' : ' (they will get it when they are back)'}.`); } }))),
        el('div', { className: 'row' }, box, el('button', { textContent: 'Send', onclick: say }))));
    });
    $('noFriends').hidden = (s.friends || []).length > 0 || (s.requests || []).length > 0 || (s.sent || []).length > 0;
  }
  $('friendsOn').addEventListener('click', async () => { renderFriends(await pet.friends('enable')); });
  $('friendsOffBtn').addEventListener('click', async () => { if (confirm('Turn off friends? Your friends will see you as offline.')) renderFriends(await pet.friends('disable')); });
  const add = () => { const c = $('addCode').value.trim(); if (!c) return; pet.friends('add', c); $('addCode').value = ''; };
  $('addBtn').addEventListener('click', add);
  $('addCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  $('copyCode').addEventListener('click', async () => {
    if (!fState || !fState.me) return;
    try { await navigator.clipboard.writeText(fState.me.code); $('copyCode').textContent = 'Copied'; } catch (e) { /* select it instead */ }
    setTimeout(() => { $('copyCode').textContent = 'Copy'; }, 1500);
  });
  pet.on('friends', renderFriends);
  pet.on('friends-info', (m) => info(m.msg, m.kind));
  pet.friends('state').then(renderFriends);
  pet.getSettings().then((s) => { cfg = s; fill(); });
})();
