import { tick } from 'svelte';
// "Bookmark star flies" from the animation hub: when you add something to your library, its poster
// arcs from where you clicked into the Library button in the navigation, which bumps to catch it.
import { look } from './theme/look.svelte';

/** Flies a small copy of the poster (or a plus badge) from `from` to the Library nav item. */
export function flyToLibrary(from: Element | DOMRect | null | undefined, poster?: string | null) {
  if (look.reduceMotion || !from) return;
  const target = document.querySelector('nav.nav a[href$="/library"]');
  if (!target) return;
  const a = from instanceof DOMRect ? from : from.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  if (!a.width || !b.width) return;

  const size = 46;
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'fixed', left: '0', top: '0', width: `${size}px`, height: `${size * 1.5}px`, zIndex: '90', pointerEvents: 'none',
    borderRadius: '8px', boxShadow: '0 10px 30px rgb(0 0 0 / 0.45)', background: poster ? `center / cover url("${poster}")` : 'var(--accent)',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(el);

  const x0 = a.left + a.width / 2 - size / 2;
  const y0 = a.top + a.height / 2 - size * 0.75;
  const x1 = b.left + b.width / 2 - size / 2;
  const y1 = b.top + b.height / 2 - size * 0.75;
  // A curve that lifts up before dropping in, like something tossed.
  const mx = (x0 + x1) / 2;
  const my = Math.min(y0, y1) - 120;
  const steps = 14;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * mx + t ** 2 * x1;
    const y = (1 - t) ** 2 * y0 + 2 * (1 - t) * t * my + t ** 2 * y1;
    const s = 1 - 0.72 * t;
    frames.push({ transform: `translate(${x}px, ${y}px) scale(${s}) rotate(${-14 * t}deg)`, opacity: i === steps ? 0.2 : 1 });
  }
  const anim = el.animate(frames, { duration: 720, easing: 'cubic-bezier(0.5, 0, 0.6, 1)' });
  anim.onfinish = () => {
    el.remove();
    target.animate(
      [{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(0.94)' }, { transform: 'scale(1)' }],
      { duration: 420, easing: 'ease-out' },
    );
  };
}

/**
 * "Expand from tile" (animation hub): opening a poster grows the page out of that poster's
 * rectangle instead of cutting to it. Returns false when it can't run (then the link just opens).
 */
export function expandFrom(tile: Element | undefined, hash: string): boolean {
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void> } };
  if (!tile || !doc.startViewTransition || look.reduceMotion || location.hash === hash) return false;
  const r = tile.getBoundingClientRect();
  if (!r.width) return false;
  const root = document.documentElement;
  root.style.setProperty('--ex-t', `${r.top}px`);
  root.style.setProperty('--ex-r', `${innerWidth - r.right}px`);
  root.style.setProperty('--ex-b', `${innerHeight - r.bottom}px`);
  root.style.setProperty('--ex-l', `${r.left}px`);
  root.classList.add('expand');
  const t = doc.startViewTransition(async () => {
    if (location.hash !== hash) {
      // Wait for the route to change (with a short cap, so the transition can never hang).
      const changed = new Promise<void>((done) => {
        addEventListener('hashchange', () => done(), { once: true });
        setTimeout(done, 400);
      });
      location.hash = hash.slice(1);
      await changed;
    }
    // Let Svelte draw the new page before the "after" picture is taken. (Not requestAnimationFrame:
    // the browser holds frames back while a view transition waits for its update.)
    await tick();
  });
  void t.finished.finally(() => root.classList.remove('expand'));
  return true;
}
