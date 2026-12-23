<script lang="ts">
  // "Add-on plugs in" from the animation hub: the accent piece swings in and clicks into place,
  // with a little spark. Plays once where a just-installed addon's logo goes.
  let { size = 44 }: { size?: number } = $props();
</script>

<svg viewBox="-6 -26 212 140" width={size} height={size * 0.66} aria-label="Installed" role="img">
  <path class="l" d="M10 10H90V38C96 32 112 34 112 55S96 78 90 72V100H10z" />
  <path class="r" d="M96 10H190V100H96V80C108 82 120 72 120 55S108 28 96 30z" />
  <g class="z"><path d="M104 -8V-20M82 -4L74 -13M126 -4L134 -13" /></g>
</svg>

<style>
  svg { overflow: visible; }
  .l { fill: var(--text-3); stroke: var(--text-3); }
  .r { fill: var(--accent); stroke: var(--accent); }
  .l, .r { stroke-width: 6; stroke-linejoin: round; }
  .r { animation: plug-r 0.9s 0.15s cubic-bezier(0.7, -0.3, 0.3, 1) both; }
  .l { animation: plug-l 0.4s 0.9s; }
  .z { fill: none; stroke: var(--accent); stroke-width: 6; stroke-linecap: round; animation: plug-z 0.5s 0.9s both; }
  @keyframes plug-r { from { transform: translate(90px, -20px) rotate(14deg); opacity: 0; } }
  @keyframes plug-l { 30% { transform: translateX(-7px); } }
  @keyframes plug-z { 0% { opacity: 0; transform: translateY(14px); } 40% { opacity: 1; } 100% { opacity: 0; transform: translateY(-10px); } }
  :global(:root[data-motion='reduce']) .r, :global(:root[data-motion='reduce']) .l { animation: none; }
  :global(:root[data-motion='reduce']) .z { animation: none; opacity: 0; }
</style>
