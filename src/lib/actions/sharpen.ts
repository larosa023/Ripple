// "Quality step-up" (animation hub): artwork that has to come over the network arrives soft and
// steps up to sharp, like a stream finding its best quality. Images already in the cache show at once.

// A whole row can arrive at once; blurring twenty posters together would drop frames, so at most
// MAX run the step-up at the same time and the others fade in.
const MAX = 6;
let running = 0;

export function sharpen(img: HTMLImageElement) {
  if (img.complete && img.naturalWidth) return;
  const t0 = performance.now();
  const onLoad = () => {
    if (performance.now() - t0 < 60 || document.documentElement.dataset.motion === 'reduce') return;
    if (running >= MAX) {
      img.classList.add('fadein');
      return;
    }
    running++;
    img.classList.add('sharpen');
    setTimeout(() => {
      running--;
      img.classList.remove('sharpen');
    }, 800);
  };
  img.addEventListener('load', onLoad, { once: true });
  return { destroy: () => img.removeEventListener('load', onLoad) };
}
