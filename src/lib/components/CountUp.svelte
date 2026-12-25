<script lang="ts">
  // Numbers that count up to their value (and glide when it changes), like "Estimate total grows"
  // in the animation hub. format turns the running number into text (e.g. hours and minutes).
  import { Tween } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { look } from '../theme/look.svelte';

  let { value, format = (n: number) => String(Math.round(n)) }: { value: number; format?: (n: number) => string } = $props();
  const shown = new Tween(0, { duration: 900, easing: cubicOut });
  $effect(() => {
    void shown.set(value, { duration: look.reduceMotion ? 0 : 900 });
  });
</script>

<span class="cu">{format(shown.current)}</span>

<style>
  .cu { font-variant-numeric: tabular-nums; }
</style>
