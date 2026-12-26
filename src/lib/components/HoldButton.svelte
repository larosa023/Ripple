<script lang="ts">
  // "Hold to confirm" (animation hub): for a risky reset, you press and hold; the button fills up
  // over about a second and acts only when it's full. Letting go early does nothing.
  // Keyboard: hold Enter or Space the same way. Reduce motion keeps the hold but drops the glide.
  import type { Snippet } from 'svelte';
  let { onconfirm, ms = 1100, label = 'Hold to confirm', children }: { onconfirm: () => void; ms?: number; label?: string; children: Snippet } = $props();

  let holding = $state(false);
  let done = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function down() {
    if (done) return;
    holding = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      holding = false;
      done = true;
      onconfirm();
      setTimeout(() => (done = false), 1400);
    }, ms);
  }
  function up() {
    holding = false;
    clearTimeout(timer);
  }
</script>

<button
  type="button"
  class="btn sm danger hold"
  class:holding
  class:done
  style:--hold="{ms}ms"
  title={label}
  aria-label={label}
  onpointerdown={(e) => e.button === 0 && down()}
  onpointerup={up}
  onpointerleave={up}
  onpointercancel={up}
  onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && !e.repeat && (e.preventDefault(), down())}
  onkeyup={(e) => (e.key === 'Enter' || e.key === ' ') && up()}
><span class="fill" aria-hidden="true"></span><span class="lbl">{#if done}Done{:else if holding}Keep holding…{:else}{@render children()}{/if}</span></button>

<style>
  .hold { position: relative; overflow: hidden; isolation: isolate; user-select: none; touch-action: none; }
  .fill {
    position: absolute; inset: 0; z-index: -1; background: color-mix(in srgb, var(--danger) 28%, transparent);
    transform: scaleX(0); transform-origin: 0 50%; transition: transform 0.25s var(--ease);
  }
  .holding .fill { transform: scaleX(1); transition: transform var(--hold) linear; }
  .done .fill { transform: scaleX(1); background: color-mix(in srgb, var(--ok) 30%, transparent); }
  .done { color: var(--ok); }
  :global(:root[data-motion='reduce']) .fill { transition: none; }
  :global(:root[data-motion='reduce']) .holding .fill { transition: transform var(--hold) steps(4); }
</style>
