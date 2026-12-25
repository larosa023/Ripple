<script lang="ts">
  // "Reconnecting" from the animation hub: when the internet drops, a small pill shows the signal
  // arcs searching; when it comes back the arcs fill in and it says "Back online", then goes away.
  let state: 'ok' | 'off' | 'back' = $state(typeof navigator !== 'undefined' && navigator.onLine === false ? 'off' : 'ok');
  let timer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    const off = () => {
      clearTimeout(timer);
      state = 'off';
    };
    const on = () => {
      if (state !== 'off') return;
      state = 'back';
      clearTimeout(timer);
      timer = setTimeout(() => (state = 'ok'), 2600);
    };
    addEventListener('offline', off);
    addEventListener('online', on);
    return () => {
      removeEventListener('offline', off);
      removeEventListener('online', on);
      clearTimeout(timer);
    };
  });
</script>

{#if state !== 'ok'}
  <div class="conn {state}" role="status" aria-live="polite">
    <svg viewBox="0 0 40 32" width="22" height="18" aria-hidden="true">
      <path class="a a3" d="M4 13a23 23 0 0 1 32 0" />
      <path class="a a2" d="M9.5 18.5a15 15 0 0 1 21 0" />
      <path class="a a1" d="M15 24a7 7 0 0 1 10 0" />
      <circle cx="20" cy="28.5" r="2.6" />
    </svg>
    <span>{state === 'off' ? "You're offline · reconnecting…" : 'Back online'}</span>
  </div>
{/if}

<style>
  .conn {
    position: fixed; left: 50%; top: 14px; z-index: 70; translate: -50% 0; display: flex; align-items: center; gap: 9px;
    padding: 7px 14px 7px 11px; border-radius: 999px; font: 600 13px var(--font);
    background: var(--bg-2); border: 1px solid var(--line); box-shadow: 0 10px 30px rgb(0 0 0 / 0.35);
    animation: conn-in 0.45s cubic-bezier(0.2, 1.3, 0.3, 1) both;
  }
  @keyframes conn-in { from { transform: translateY(-40px); opacity: 0; } }
  .a { fill: none; stroke: currentColor; stroke-width: 3.6; stroke-linecap: round; opacity: 0.2; }
  circle { fill: currentColor; }
  /* Searching: the arcs light up one after another, over and over. */
  .off .a { animation: conn-scan 1.5s infinite; }
  .off .a2 { animation-delay: 0.2s; }
  .off .a3 { animation-delay: 0.4s; }
  @keyframes conn-scan { 0%, 100% { opacity: 0.2; } 30%, 60% { opacity: 1; } }
  /* Back: all arcs fill in the accent color with a small bump. */
  .back { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
  .back .a { opacity: 1; transition: opacity 0.2s; }
  .back svg { animation: conn-bump 0.5s cubic-bezier(0.3, 1.7, 0.4, 1); }
  @keyframes conn-bump { 40% { transform: scale(1.2); } }
  :global(:root[data-motion='reduce']) .conn, :global(:root[data-motion='reduce']) .off .a, :global(:root[data-motion='reduce']) .back svg { animation: none; }
  :global(:root[data-motion='reduce']) .off .a { opacity: 0.5; }
</style>
