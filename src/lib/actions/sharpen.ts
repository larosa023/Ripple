// "Quality step-up" (animation hub): artwork that has to come over the network arrives soft and
// steps up to sharp, like a stream finding its best quality. Images already in the cache show at once.

export function sharpen(img: HTMLImageElement) {
  if (img.complete && img.naturalWidth) return;
  const t0 = performance.now();
  const onLoad = () => {
    if (performance.now() - t0 < 60 || document.documentElement.dataset.motion === 'reduce') return;
    img.classList.add('sharpen');
  };
  img.addEventListener('load', onLoad, { once: true });
  return { destroy: () => img.removeEventListener('load', onLoad) };
}
