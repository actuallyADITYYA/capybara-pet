// The card beside him on the desktop: a friend's message (their face, name, what they said; Reply opens the chat in
// the island) or a reminder (his own face). main.js places the window beside him and says which side; this page
// draws the card, keeps it up while the pointer is on it, and says when it's done.
(() => {
  const card = document.getElementById('card'), faceCv = document.getElementById('face');
  const who = document.getElementById('who'), when = document.getElementById('when'), msg = document.getElementById('msg'), act = document.getElementById('act');
  const off = document.createElement('canvas'), big = document.createElement('canvas');
  let cur = null, timer = null, over = false;

  // a head for the round avatar: one sprite frame, the face cut from it (a little of the hat shows)
  function drawFace(look, pose) {
    const S = window.Sprite, sc = 2;
    off.width = off.height = S.G; big.width = big.height = S.G * sc;
    S.renderFrame(big.getContext('2d'), off, sc, Object.assign(S.defaultPose(), { noShadow: true }, pose), look);
    const c = faceCv.getContext('2d'); c.clearRect(0, 0, faceCv.width, faceCv.height); c.imageSmoothingEnabled = false;
    c.drawImage(big, 22 * sc, 18 * sc, 56 * sc, 52 * sc, 0, 6, faceCv.width, faceCv.width * 52 / 56);
  }
  function end(kind) {
    clearTimeout(timer); timer = null;
    if (!cur) return;
    const done = cur; cur = null; over = false;   // the window hides under the pointer, so it never hears it leave: the next card would stay for good
    card.classList.remove('in'); card.classList.add('out');
    pet.send('set-ignore', true);
    setTimeout(() => pet.send('card-done', { id: done.id, how: kind || 'timeout' }), 260);
  }
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(() => { if (!over) end(); }, ms); };

  pet.on('card', (c) => {
    cur = c;
    card.className = c.side === 'right' ? 'right' : 'left';
    who.textContent = c.title; who.style.color = c.color || '';
    when.textContent = c.when || '';
    msg.textContent = c.text;
    act.textContent = c.act || '';
    act.hidden = !c.act;
    card.setAttribute('aria-label', `${c.title}: ${c.text}`);
    drawFace(c.look, c.pose || {});
    void card.offsetWidth;   // start from the hidden state, so it animates in
    card.classList.add('in');
    later(c.ms || 6000);
  });
  pet.on('card-hide', () => end('hidden'));
  // the window lets clicks through except on the card itself
  card.addEventListener('mouseenter', () => { over = true; pet.send('set-ignore', false); clearTimeout(timer); });
  card.addEventListener('mouseleave', () => { over = false; pet.send('set-ignore', true); if (cur) later(2500); });
  act.addEventListener('click', (e) => { e.stopPropagation(); if (cur) pet.send('card-action', { id: cur.id }); end('action'); });
})();
