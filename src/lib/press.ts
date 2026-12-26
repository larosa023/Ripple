// "Press ripple" (animation hub): pressing a main button sends a ring of light out from the exact
// spot you pressed. One listener for the whole app: any .btn.primary, or anything with data-ripple.

export function startPressRipples() {
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || document.documentElement.dataset.motion === 'reduce') return;
    const btn = (e.target as Element | null)?.closest<HTMLElement>('.btn.primary, [data-ripple]');
    if (!btn || (btn as HTMLButtonElement).disabled) return;
    const r = btn.getBoundingClientRect();
    const size = Math.hypot(r.width, r.height) * 2;
    const dot = document.createElement('span');
    dot.className = 'press-ripple';
    dot.style.width = dot.style.height = `${size}px`;
    dot.style.left = `${e.clientX - r.left - size / 2}px`;
    dot.style.top = `${e.clientY - r.top - size / 2}px`;
    btn.append(dot);
    setTimeout(() => dot.remove(), 650);
  };
  document.addEventListener('pointerdown', onDown, { capture: true, passive: true });
  return () => document.removeEventListener('pointerdown', onDown, { capture: true });
}
