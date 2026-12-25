<script lang="ts">
  // "Peer swarm" (animation hub): while a torrent buffers, the peers Ripple found sit around the
  // spinner and pieces fly in from them. More peers show more dots (up to 10); faster downloads
  // send pieces quicker. With no peers yet, a soft ring keeps searching outward.
  // Drawn on a small canvas; pauses when the window is hidden. Not shown with Reduce motion.

  let { peers = 0, speed = 0, color = '#fff', size = 190 }: { peers?: number; speed?: number; color?: string; size?: number } = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  // Read inside the loop so the animation doesn't restart every second when the numbers refresh.
  let live = { peers: 0, speed: 0 };
  $effect(() => {
    live = { peers, speed };
  });

  $effect(() => {
    const cv = canvas;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = size * dpr;
    cv.height = size * dpr;
    ctx.scale(dpr, dpr);
    // Resolve CSS variables (the player accent) to a real color the canvas understands.
    cv.style.color = color;
    const fill = getComputedStyle(cv).color;
    const R = size * 0.4;
    let shown = 0; // eases toward the real peer count so dots fade in and out
    let raf = 0;
    let last = performance.now();
    let t = 0;

    function draw(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      const target = Math.min(10, live.peers);
      shown += (target - shown) * Math.min(1, dt * 3);
      const rate = 0.35 + Math.min(1, live.speed / (4 * 1048576)) * 0.8; // pieces speed up with MB/s
      const c = ctx!;
      c.clearRect(0, 0, size, size);
      c.save();
      c.translate(size / 2, size / 2);
      c.fillStyle = fill;
      c.strokeStyle = fill;
      if (target === 0) {
        // Searching: rings drift outward from the middle.
        for (let k = 0; k < 2; k++) {
          const q = (t * 0.45 + k * 0.5) % 1;
          c.globalAlpha = 0.35 * (1 - q);
          c.lineWidth = 2;
          c.beginPath();
          c.arc(0, 0, 30 + q * (R - 22), 0, Math.PI * 2);
          c.stroke();
        }
      }
      const n = Math.ceil(shown);
      for (let i = 0; i < n; i++) {
        const vis = Math.max(0, Math.min(1, shown - i));
        const a = (i / Math.max(1, n)) * Math.PI * 2 + t * 0.12;
        const r = R * (0.86 + 0.14 * Math.sin(t + i * 2));
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        c.globalAlpha = 0.18 * vis;
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(Math.cos(a) * 32, Math.sin(a) * 32);
        c.lineTo(x, y);
        c.stroke();
        for (let m = 0; m < 2; m++) {
          // Pieces travel from the peer toward the player (inward).
          const q = 1 - ((t * (rate + (i % 3) * 0.1) + i * 0.37 + m * 0.5) % 1);
          const px = 32 + (r - 32) * q;
          c.globalAlpha = Math.min(1, q * 5, (1 - q) * 5) * vis * 0.9;
          c.fillRect(Math.cos(a) * px - 2.5, Math.sin(a) * px - 2.5, 5, 5);
        }
        c.globalAlpha = vis;
        c.beginPath();
        c.arc(x, y, 4.5, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
      raf = requestAnimationFrame(loop);
    }
    // ~30 fps is plenty for this and keeps the player light.
    let skip = false;
    function loop(now: number) {
      skip = !skip;
      if (skip || document.hidden) {
        raf = requestAnimationFrame(loop);
        last = now;
        return;
      }
      draw(now);
    }
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });
</script>

<canvas class="swarm" bind:this={canvas} style:width="{size}px" style:height="{size}px" aria-hidden="true"></canvas>

<style>
  .swarm { position: absolute; left: 50%; top: 0; transform: translate(-50%, calc(-50% + 23px)); pointer-events: none; }
</style>
