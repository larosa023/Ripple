// "Decode" (animation hub): techy numbers scramble through random characters and lock in left to
// right, like a readout coming online. Used on the player's Stats for nerds. The real value comes
// from data-v, so Svelte's own updates are never lost.

const CHARS = '0123456789ABCDEF#%·';

export function decode(node: HTMLElement, delay = 0) {
  if (document.documentElement.dataset.motion === 'reduce') return;
  const text = node.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE) return;
  let start = 0; // set once the value first arrives (the stats load a moment after the panel opens)
  const length = 520;
  let raf = 0;
  const opened = performance.now();
  const frame = (now: number) => {
    const want = node.dataset.v ?? '';
    if (!want) {
      // Some rows stay empty for some files; stop waiting after a few seconds.
      if (now - opened < 3000) raf = requestAnimationFrame(frame);
      return;
    }
    if (!start) start = now + delay;
    const p = Math.max(0, Math.min(1, (now - start) / length));
    const fixed = Math.floor(p * want.length);
    let out = want.slice(0, fixed);
    for (let i = fixed; i < want.length; i++) out += want[i] === ' ' ? ' ' : CHARS[(Math.random() * CHARS.length) | 0];
    if (text.nodeValue !== out) text.nodeValue = out;
    if (p < 1) raf = requestAnimationFrame(frame);
    else text.nodeValue = want;
  };
  raf = requestAnimationFrame(frame);
  return {
    destroy: () => cancelAnimationFrame(raf),
  };
}
