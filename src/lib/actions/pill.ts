// "Sliding tab pill" (animation hub): in a segmented control, the highlight glides from the old
// choice to the new one instead of jumping. Put use:pill on the .seg (or tab strip); the chosen
// button is the one with class "on" (or "active"). Without a chosen button the pill hides.

export function pill(node: HTMLElement) {
  const bar = document.createElement('span');
  bar.className = 'seg-pill';
  bar.setAttribute('aria-hidden', 'true');
  node.prepend(bar);
  node.classList.add('pilled');
  let first = true;

  const place = () => {
    const on = node.querySelector<HTMLElement>(':scope > .on, :scope > .active');
    if (!on || !on.offsetWidth) {
      bar.style.opacity = '0';
      return;
    }
    // No glide on the first placement (or while Reduce motion is on).
    const still = first || document.documentElement.dataset.motion === 'reduce';
    bar.classList.toggle('still', still);
    bar.style.opacity = '1';
    bar.style.width = `${on.offsetWidth}px`;
    bar.style.height = `${on.offsetHeight}px`;
    bar.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
    bar.style.borderRadius = getComputedStyle(on).borderRadius;
    first = false;
  };

  // Ignore the pill's own class changes, or it would chase itself.
  const mo = new MutationObserver((recs) => {
    if (recs.some((r) => r.target !== bar)) place();
  });
  mo.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  const ro = new ResizeObserver(() => {
    first = true; // a resize (or the panel opening) shouldn't animate
    place();
  });
  ro.observe(node);
  place();

  return {
    destroy() {
      mo.disconnect();
      ro.disconnect();
      bar.remove();
    },
  };
}
