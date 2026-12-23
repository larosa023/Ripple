<script lang="ts">
  // "Play to pause" from the animation hub: the play triangle splits down the middle and folds
  // into the two pause bars (and back). One shape whose outline morphs, so there's never a seam.
  let { paused, size = 24 }: { paused: boolean; size?: number } = $props();
</script>

<span class="pp" class:on={!paused} style:--s="{size}px" aria-hidden="true"></span>

<style>
  .pp {
    display: inline-block; width: var(--s); height: var(--s); background: currentColor;
    /* Same eight points in both shapes, so the browser can morph between them. */
    clip-path: polygon(14% 4%, 57% 27%, 57% 73%, 57% 73%, 57% 27%, 100% 50%, 100% 50%, 14% 96%);
    transition: clip-path 0.35s cubic-bezier(0.6, 0, 0.2, 1);
  }
  .pp.on { clip-path: polygon(14% 4%, 40% 4%, 40% 96%, 60% 96%, 60% 4%, 86% 4%, 86% 96%, 14% 96%); }
  :global(:root[data-motion='reduce']) .pp { transition: none; }
</style>
