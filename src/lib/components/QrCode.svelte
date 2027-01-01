<script lang="ts">
  // QR code drawn as one SVG path ("Build-in" from the animation hub: rows sweep in from the top).
  import { qrPath } from '../qr';
  let { text, size = 180 }: { text: string; size?: number } = $props();
  const qr = $derived(text ? qrPath(text) : null);
</script>

{#if qr}
  {#key text}
    <svg class="qr" width={size} height={size} viewBox="0 0 {qr.size} {qr.size}" shape-rendering="crispEdges" role="img" aria-label="QR code">
      <rect width={qr.size} height={qr.size} rx="3" fill="#fff" />
      <path d={qr.path} fill="#0b0d12" />
    </svg>
  {/key}
{/if}

<style>
  .qr { display: block; border-radius: 12px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.35); animation: qr-in 0.7s cubic-bezier(0.2, 0.9, 0.2, 1) both; }
  .qr path { animation: qr-sweep 0.9s cubic-bezier(0.3, 0.8, 0.3, 1) 0.1s both; }
  @keyframes qr-in { from { opacity: 0; transform: scale(0.86) rotate(-3deg); } }
  @keyframes qr-sweep { from { clip-path: inset(0 0 100% 0); } to { clip-path: inset(0 0 0 0); } }
  :global(:root[data-motion='reduce']) .qr, :global(:root[data-motion='reduce']) .qr path { animation: none; }
</style>
