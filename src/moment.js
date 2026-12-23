// The desktop overlay for a friends moment (src/moments.js): a see-through, click-through window over the screen.
// It draws the first frame, tells the app (which then hides the real capybara under it), plays, and says when it's done.
(function () {
  const cv = document.getElementById('c'), ctx = cv.getContext('2d');
  pet.on('moment', (m) => {
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr);
    const dur = Moments.duration(m.name), t0 = performance.now();
    let told = false;
    (function frame() {
      const t = (performance.now() - t0) / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      Moments.draw(ctx, m.name, Math.min(t, dur), m.L);
      if (!told) { told = true; pet.send('moment-ready'); }
      if (t < dur) requestAnimationFrame(frame); else pet.send('moment-done');
    })();
  });
  window.__momentFrame = () => cv.toDataURL('image/png');   // for recordings and tests
})();
