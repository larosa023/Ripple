<script lang="ts">
  // "Copy to check" (animation hub): after a copy, the copy icon slides up out of the button and a
  // check slides in from below, then it slides back a moment later.
  import Icon from './Icon.svelte';
  let { done = false, size = 16 }: { done?: boolean; size?: number } = $props();
</script>

<span class="cm" class:done style:--s="{size}px" aria-hidden="true">
  <span class="a"><Icon name="copy" {size} /></span>
  <span class="b"><Icon name="check" {size} stroke={2.6} /></span>
</span>

<style>
  .cm { position: relative; display: block; width: var(--s); height: var(--s); overflow: hidden; }
  .cm > span { position: absolute; inset: 0; display: grid; place-items: center; transition: transform 0.4s cubic-bezier(0.4, 1.4, 0.4, 1); }
  .b { color: var(--ok); transform: translateY(110%); }
  .done .a { transform: translateY(-110%); }
  .done .b { transform: none; }
  :global(:root[data-motion='reduce']) .cm > span { transition: none; }
</style>
