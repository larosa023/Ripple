<script lang="ts">
  // "Chasing ring" from the animation hub: a turning ring whose arc grows and shrinks.
  // One spinner for the whole app; color follows the accent unless told otherwise.
  let {
    size = 18,
    color = 'var(--accent)',
    track = 'color-mix(in srgb, currentColor 18%, transparent)',
    label = '',
  }: { size?: number; color?: string; track?: string; label?: string } = $props();
  // Keep the line about 2.2px+ thick at small sizes (viewBox is 80 units wide).
  const width = $derived(Math.max(8, (2.4 * 80) / size));
</script>

<svg
  class="chase"
  viewBox="0 0 80 80"
  width={size}
  height={size}
  style:--c={color}
  style:--t={track}
  style:--w={width}
  role={label ? 'img' : undefined}
  aria-label={label || undefined}
  aria-hidden={label ? undefined : 'true'}
>
  <circle cx="40" cy="40" r="32" />
  <circle class="arc" cx="40" cy="40" r="32" pathLength="100" />
</svg>

<style>
  .chase { flex-shrink: 0; display: inline-block; vertical-align: middle; animation: chase-turn 2s linear infinite; }
  circle { fill: none; stroke: var(--t); stroke-width: var(--w); }
  .arc { stroke: var(--c); stroke-linecap: round; animation: chase-dash 1.6s ease-in-out infinite; }
  @keyframes chase-turn { to { transform: rotate(1turn); } }
  @keyframes chase-dash {
    0% { stroke-dasharray: 2 98; stroke-dashoffset: 0; }
    50% { stroke-dasharray: 65 35; stroke-dashoffset: -20; }
    100% { stroke-dasharray: 2 98; stroke-dashoffset: -100; }
  }
  /* Reduce motion: still shows it's working, but just a steady slow turn. */
  :global(:root[data-motion='reduce']) .chase { animation-duration: 3s; }
  :global(:root[data-motion='reduce']) .arc { animation: none; stroke-dasharray: 30 70; }
</style>
