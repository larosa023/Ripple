<script lang="ts">
  // "Empty box" from the animation hub: an open box whose flaps lift while a ball hops out
  // and drops back in. For empty pages (nothing saved, nothing downloaded yet).
  let { size = 120 }: { size?: number } = $props();
</script>

<div class="eb" style:--k={size / 150} aria-hidden="true">
  <div class="in"><i></i><u></u><b></b><em></em><s></s></div>
</div>

<style>
  .eb { width: calc(150px * var(--k)); height: calc(130px * var(--k)); }
  .in { position: relative; width: 150px; height: 130px; transform: scale(var(--k)); transform-origin: 0 0; color: var(--text-3); }
  b { position: absolute; left: 25px; bottom: 6px; width: 100px; height: 64px; border-radius: 4px 4px 12px 12px; background: var(--bg-3); box-shadow: inset 0 0 0 2px var(--line); }
  em, s {
    position: absolute; bottom: 64px; width: 44px; height: 12px; border-radius: 3px;
    background: color-mix(in srgb, var(--bg-3) 70%, var(--text-3)); animation: eb-lid 3.4s ease-in-out infinite;
  }
  em { left: 22px; transform-origin: 4px 50%; --r: -150deg; }
  s { right: 22px; transform-origin: calc(100% - 4px) 50%; --r: 150deg; }
  i { position: absolute; left: 66px; bottom: 60px; width: 18px; height: 18px; border-radius: 50%; background: var(--accent); animation: eb-ball 3.4s ease-in-out infinite; }
  u { position: absolute; left: 25px; right: 25px; bottom: -3px; height: 8px; border-radius: 50%; background: var(--text); opacity: 0.12; }
  @keyframes eb-lid { 0%, 12%, 92%, 100% { transform: none; } 28%, 78% { transform: rotate(var(--r)); } }
  @keyframes eb-ball {
    0%, 20%, 88%, 100% { transform: translateY(34px) scale(0.4); }
    40% { transform: translate(-10px, -44px); }
    55% { transform: translate(9px, -36px); }
    70% { transform: translate(-4px, -46px); }
  }
  /* Reduce motion: a still, open box with the ball resting above it. */
  :global(:root[data-motion='reduce']) em, :global(:root[data-motion='reduce']) s { animation: none; transform: rotate(var(--r)); }
  :global(:root[data-motion='reduce']) i { animation: none; transform: translateY(-20px); }
</style>
