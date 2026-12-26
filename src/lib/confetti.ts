// "Confetti burst" (animation hub): a small burst of accent-colored confetti from a point, for a
// real win like finishing a whole season. One short-lived canvas over the page; skipped with Reduce motion.

export function confetti(from: Element | null | undefined) {
  if (!from || document.documentElement.dataset.motion === 'reduce') return;
  const r = from.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const cv = document.createElement('canvas');
  const dpr = 1; // tiny paper bits don't need a sharper canvas, and a full-window 2x canvas costs four times the pixels
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:200';
  document.body.append(cv);
  const ctx = cv.getContext('2d');
  if (!ctx) return cv.remove();
  ctx.scale(dpr, dpr);
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#5b8cff';
  const colors = [accent, '#ffd45c', '#ff6f91', '#3ccf91', '#ffffff'];
  const bits = Array.from({ length: 70 }, () => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
    const v = 260 + Math.random() * 380;
    return { x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, s: 4 + Math.random() * 5, c: colors[(Math.random() * colors.length) | 0], spin: (Math.random() - 0.5) * 14 };
  });
  let last = performance.now();
  const start = last;
  const frame = (now: number) => {
    const dt = Math.min(0.04, (now - last) / 1000);
    last = now;
    const life = (now - start) / 1000;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const b of bits) {
      b.vy += 900 * dt;
      b.vx *= 0.985;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.r += b.spin * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - life / 1.4);
      ctx.translate(b.x, b.y);
      ctx.rotate(b.r);
      ctx.fillStyle = b.c;
      ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
      ctx.restore();
    }
    if (life < 1.4) requestAnimationFrame(frame);
    else cv.remove();
  };
  requestAnimationFrame(frame);
}
