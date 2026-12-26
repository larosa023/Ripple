<script lang="ts">
  // Animated backgrounds are drawn on a tiny canvas (about 1/8 of the window)
  // that the GPU stretches to full size. Soft glows look identical at that
  // resolution, and each frame costs a few thousand pixels instead of millions.
  // The animation runs at ~12 fps and pauses while scrolling, during playback,
  // and when the window is hidden, so it never competes with the UI.
  import { look } from '../theme/look.svelte';

  let canvas: HTMLCanvasElement | undefined = $state();

  function mix(hex: string, other: string, t: number): [number, number, number] {
    const p = (h: string) => {
      const n = parseInt(h.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const a = p(hex);
    const b = p(other);
    return [0, 1, 2].map((i) => Math.round(a[i] * (1 - t) + b[i] * t)) as [number, number, number];
  }

  $effect(() => {
    const cv = canvas;
    const kind = look.bgAnimation;
    const accent = look.colors.accent || '#5b8cff';
    const still = look.reduceMotion;
    if (!cv || kind === 'none') return;
    const ctx = cv.getContext('2d', { alpha: true });
    if (!ctx) return;

    const SCALE = kind === 'aurora' ? 0.125 : 0.25;
    const size = () => {
      cv.width = Math.max(32, Math.round(window.innerWidth * SCALE));
      cv.height = Math.max(20, Math.round(window.innerHeight * SCALE));
    };
    size();

    const c1 = mix(accent, accent, 0);
    const c2 = mix(accent, '#7a3cff', 0.45);
    const c3 = mix(accent, '#00d4ff', 0.55);
    const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

    function glow(x: number, y: number, r: number, c: number[], a: number) {
      const g = ctx!.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(c, a));
      g.addColorStop(1, rgba(c, 0));
      ctx!.fillStyle = g;
      ctx!.fillRect(x - r, y - r, r * 2, r * 2);
    }

    function draw(t: number) {
      const w = cv!.width;
      const h = cv!.height;
      const m = Math.max(w, h);
      ctx!.clearRect(0, 0, w, h);
      if (kind === 'aurora') {
        // Three slow drifting glows (periods 30s / 36s / 42s), like the old CSS version.
        const e = (period: number, phase = 0) => (1 - Math.cos(((t / 1000 + phase) / period) * Math.PI * 2)) / 2;
        const a1 = e(60);
        const a2 = e(72, 10);
        const a3 = e(84);
        glow(-0.3 * m + 0.45 * m + a1 * 0.1 * m, -0.45 * m + 0.45 * m + a1 * 0.07 * m, 0.45 * m * (1 + 0.12 * a1), c1, 0.32);
        glow(w + 0.35 * m - 0.45 * m + a2 * 0.1 * m, h + 0.5 * m - 0.45 * m + a2 * 0.07 * m, 0.45 * m * (1 + 0.12 * a2), c2, 0.32);
        glow(w * 0.3 + 0.3 * m + a3 * 0.1 * m, h * 0.15 + 0.3 * m + a3 * 0.07 * m, 0.3 * m * (1 + 0.12 * a3), c3, 0.18);
      } else if (kind === 'waves') {
        // "Layered waves" (animation hub): four slow wave bands rolling along the bottom of the window.
        const s = t / 1000;
        for (let n = 0; n < 4; n++) {
          ctx!.beginPath();
          ctx!.moveTo(0, h);
          const amp = (h * (0.035 - n * 0.005));
          for (let p = 0; p <= w + 4; p += 3) {
            const x = p / w;
            ctx!.lineTo(p, h * (0.58 + n * 0.1) + Math.sin(x * (7 + n * 2) + s * (0.32 - n * 0.05) + n * 2) * amp + Math.sin(x * 15 - s * 0.2 + n) * amp * 0.3);
          }
          ctx!.lineTo(w, h);
          ctx!.closePath();
          ctx!.fillStyle = rgba(n % 2 ? c2 : c1, [0.1, 0.13, 0.16, 0.22][n]);
          ctx!.fill();
        }
      } else if (kind === 'ripples') {
        // "Dot grid ripple" (animation hub): a grid of dots with rings spreading out from a point
        // that wanders slowly around the window. Dots are sorted into 6 brightness levels and each
        // level is drawn as one shape with one fill: 6 fills a frame instead of one per dot (~1,600).
        const s = t / 1000;
        const X = w / 2 + Math.cos(s * 0.11) * w * 0.3;
        const Y = h / 2 + Math.sin(s * 0.15) * h * 0.28;
        const step = Math.max(6, Math.round(36 * SCALE));
        const fall = 0.45 * m;
        const LEVELS = 6;
        const paths = Array.from({ length: LEVELS }, () => new Path2D());
        for (let i = step / 2; i < w; i += step) {
          for (let j = step / 2; j < h; j += step) {
            const d = Math.hypot(i - X, j - Y);
            const q = Math.max(0, Math.sin(d * (0.24 / step) * 6 - s * 1.6)) * Math.exp(-d / fall);
            const r = 0.5 + q * 2.4 * (step / 9);
            const p = paths[Math.min(LEVELS - 1, Math.floor(q * LEVELS))];
            p.moveTo(i + r, j);
            p.arc(i, j, r, 0, Math.PI * 2);
          }
        }
        for (let k = 0; k < LEVELS; k++) {
          const q = (k + 0.5) / LEVELS;
          ctx!.fillStyle = rgba(q > 0.3 ? c1 : c3, 0.12 + q * 0.4);
          ctx!.fill(paths[k]);
        }
      } else if (kind === 'snow') {
        // "Snowfall" (animation hub): soft flakes drifting down and swaying. Positions come from
        // the time, so there's nothing to keep between frames. Drawn as one shape per depth layer.
        const s = t / 1000;
        for (let layer = 0; layer < 3; layer++) {
          const z = 0.45 + layer * 0.27;
          ctx!.beginPath();
          for (let i = 0; i < 26; i++) {
            const seed = i * 97 + layer * 31;
            const fx = ((seed * 0.6180339) % 1 + 1) % 1;
            const speed = 0.018 + z * 0.03;
            const fy = ((((seed * 0.7548776) % 1) + s * speed) % 1.08) - 0.04;
            const x = fx * w + Math.sin(s * 0.5 + seed) * 14 * SCALE * 4 * z;
            const y = fy * h;
            const r = (1 + z * 2.4) * SCALE * 4;
            ctx!.moveTo(x + r, y);
            ctx!.arc(x, y, r, 0, Math.PI * 2);
          }
          ctx!.fillStyle = `rgba(255,255,255,${0.12 + z * 0.22})`;
          ctx!.fill();
        }
      } else if (kind === 'fireflies') {
        // "Fireflies" (animation hub): small glows in the accent color wandering and pulsing slowly.
        const s = t / 1000;
        for (let i = 0; i < 18; i++) {
          const x = (0.5 + 0.45 * Math.sin(s * (0.05 + (i % 5) * 0.012) + i * 1.9)) * w;
          const y = (0.5 + 0.42 * Math.sin(s * (0.04 + (i % 7) * 0.01) + i * 2.7)) * h;
          const pulse = 0.5 + 0.5 * Math.sin(s * (0.8 + (i % 4) * 0.25) + i);
          glow(x, y, (10 + (i % 3) * 4) * SCALE * 4 * (0.7 + pulse * 0.5), i % 3 ? c1 : c3, 0.12 + pulse * 0.4);
        }
      } else {
        for (let i = 0; i < 14; i++) {
          const r = ((40 + ((i * 13) % 120)) / 2) * SCALE;
          const p = (1 - Math.cos(((t / 1000 + i * 1.7) / 36) * Math.PI * 2)) / 2;
          const x = (((i * 37) % 100) / 100) * w + r + p * 40 * SCALE;
          const y = (((i * 53) % 100) / 100) * h + r - p * 60 * SCALE;
          glow(x, y, r, c1, 0.4 - 0.25 * p);
        }
      }
    }

    let raf = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    let scrolling = 0;
    const onScroll = () => (scrolling = performance.now());
    const paused = () =>
      document.hidden ||
      (document.documentElement.classList.contains('playing') && !document.documentElement.classList.contains('mini'));

    // A timer (not a per-vsync loop) so the page sleeps between frames: ~12 fps is plenty for glows
    // that drift a few pixels a second. Skips frames while scrolling, playing or hidden.
    function tick() {
      if (performance.now() - scrolling < 250 || paused()) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    }

    draw(performance.now());
    // Glows drift a few pixels a second, so ~12 fps is plenty. Things that travel across the
    // window (waves, dots, snow, fireflies) get ~24 fps so they glide instead of stepping.
    const every = kind === 'aurora' || kind === 'bokeh' ? 83 : 42;
    if (!still) timer = setInterval(tick, every);
    const onResize = () => {
      size();
      draw(performance.now());
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('wheel', onScroll, { capture: true, passive: true });
    window.addEventListener('pointermove', onPointer, { capture: true, passive: true });
    function onPointer(e: PointerEvent) {
      if (e.buttons) onScroll(); // dragging a row
    }
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('wheel', onScroll, { capture: true });
      window.removeEventListener('pointermove', onPointer, { capture: true });
    };
  });
</script>

{#if look.bgImage || look.bgAnimation !== 'none'}
  <div class="backdrop" aria-hidden="true">
    {#if look.bgImage}
      <div
        class="img"
        style:background-image={`url("${look.bgImage.replace(/"/g, '%22')}")`}
        style:filter={look.bgBlur ? `blur(${look.bgBlur}px)` : undefined}
        style:inset={look.bgBlur ? `-${look.bgBlur * 2}px` : '0'}
      ></div>
    {/if}
    {#if look.bgAnimation !== 'none'}
      <canvas class="anim" bind:this={canvas}></canvas>
    {/if}
    <div class="dim" style:opacity={look.bgImage ? look.bgDim : 0.35}></div>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; contain: strict; }
  .img { position: absolute; background-size: cover; background-position: center; }
  .dim { position: absolute; inset: 0; background: var(--bg); }
  .anim { position: absolute; inset: 0; width: 100%; height: 100%; }
</style>
