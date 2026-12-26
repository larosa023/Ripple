// "Dust away" (animation hub): a deleted item blurs, thins out and drifts up and to the right
// like dust being blown off, instead of vanishing. Use as out:dust on the item being removed.
import { cubicIn } from 'svelte/easing';

export function dust(_node: Element, { duration = 520, on = true }: { duration?: number; on?: boolean } = {}) {
  // on: false leaves without dust (the item moved or was filtered out, it wasn't deleted).
  const still = !on || document.documentElement.dataset.motion === 'reduce';
  return {
    duration: still ? 0 : duration,
    easing: cubicIn,
    css: (t: number) => {
      const u = 1 - t;
      return `opacity:${t};filter:blur(${u * 7}px) saturate(${1 - u * 0.8});transform:translate(${u * 34}px,${-u * 18}px) scale(${1 - u * 0.12}) rotate(${u * 4}deg);transform-origin:0 100%`;
    },
  };
}
