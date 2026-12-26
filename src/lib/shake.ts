// "Error shake" (animation hub): a field that was wrong shakes side to side and flashes its border red.
export function shake(el: HTMLElement | null | undefined) {
  if (!el || document.documentElement.dataset.motion === 'reduce') return;
  el.animate(
    [
      { transform: 'none', borderColor: 'var(--danger)' },
      { transform: 'translateX(-9px)', offset: 0.2 },
      { transform: 'translateX(9px)', offset: 0.4 },
      { transform: 'translateX(-6px)', offset: 0.6 },
      { transform: 'translateX(4px)', offset: 0.8 },
      { transform: 'none', borderColor: 'var(--danger)' },
    ],
    { duration: 480, easing: 'ease-out' },
  );
}
