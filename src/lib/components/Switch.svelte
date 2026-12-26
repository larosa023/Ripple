<script lang="ts">
  let { checked = $bindable(false), label = '', onchange }: { checked?: boolean; label?: string; onchange?: (v: boolean) => void } =
    $props();
</script>

<button
  type="button"
  role="switch"
  aria-checked={checked}
  aria-label={label}
  class="switch"
  class:on={checked}
  onclick={() => {
    checked = !checked;
    onchange?.(checked);
  }}
><span></span></button>

<style>
  .switch {
    position: relative; width: 42px; height: 24px; flex-shrink: 0; padding: 0; cursor: pointer;
    border-radius: 12px; border: 1px solid var(--line); background: var(--bg-3);
    transition: background var(--dur), border-color var(--dur);
  }
  /* "Stretch toggle" (animation hub): the knob's leading edge goes first, so it stretches
     across and then catches up, instead of sliding stiffly. */
  .switch span {
    position: absolute; top: 3px; bottom: 3px; left: 3px; right: 21px; border-radius: 8px;
    background: var(--text-2);
    transition: right 0.36s cubic-bezier(0.5, 0, 0.1, 1), left 0.2s cubic-bezier(0.3, 0.8, 0.3, 1), background var(--dur);
  }
  .switch.on { background: var(--accent); border-color: transparent; }
  .switch.on span {
    left: 21px; right: 3px; background: var(--on-accent);
    transition: left 0.36s cubic-bezier(0.5, 0, 0.1, 1), right 0.2s cubic-bezier(0.3, 0.8, 0.3, 1), background var(--dur);
  }
  :global(:root[data-motion='reduce']) .switch span { transition: none; }
  .switch:hover:not(.on) { border-color: var(--text-3); }
</style>
