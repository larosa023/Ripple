<script lang="ts">
  // "Toast stack" (animation hub): new toasts spring up from below, the rest make room with a glide,
  // and dismissed ones slip off to the right.
  import { fly } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { backOut, cubicIn, cubicOut } from 'svelte/easing';
  import { dismiss, toasts } from '../stores/toast.svelte';
  import { look } from '../theme/look.svelte';
  const d = (ms: number) => (look.reduceMotion ? 0 : ms);
</script>

<div class="toasts" aria-live="polite">
  {#each toasts.list as t (t.id)}
    <div
      class="toast {t.kind}"
      class:has-action={!!t.action}
      animate:flip={{ duration: d(320), easing: cubicOut }}
      in:fly={{ y: 46, duration: d(420), easing: backOut }}
      out:fly={{ x: 60, duration: d(220), easing: cubicIn }}
    >
      <span>{t.text}</span>
      {#if t.action}
        <button class="btn primary sm" onclick={() => { const a = t.action!; dismiss(t.id); a.run(); }}>{t.action.label}</button>
      {/if}
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed; bottom: 20px; right: 20px; display: flex; flex-direction: column; gap: 8px; z-index: 100;
    pointer-events: none;
  }
  :global(:root[data-nav='dock']) .toasts { bottom: 100px; }
  .toast {
    display: flex; align-items: center; gap: 12px;
    padding: 10px 14px; border-radius: 10px; background: var(--bg-3); border: 1px solid var(--line);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.35); max-width: 420px; font-size: 13px;
  }
  .has-action { pointer-events: auto; padding-right: 8px; }
  .error { border-color: var(--danger); }
  .success { border-color: var(--ok); }
</style>
