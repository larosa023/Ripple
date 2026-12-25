<script lang="ts">
  // "Version roll" from the animation hub: the first time Ripple opens after an update, a card
  // shows the old version number rolling over to the new one, with a link to what's new.
  import Icon from './Icon.svelte';
  import { load, save } from '../stores/persist';
  import { updater } from '../stores/updater.svelte';
  import { openExternal } from '../player';

  let from = $state('');
  let to = $state('');
  let open = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const parts = (v: string) => v.split('.').map((n) => n.trim());
  const newer = (a: string, b: string) => {
    const x = parts(a).map(Number);
    const y = parts(b).map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
  };

  $effect(() => {
    const v = updater.version;
    if (!v) return;
    const last = load<string>('lastVersion', '');
    save('lastVersion', v);
    if (last && newer(v, last)) {
      from = last;
      to = v;
      open = true;
      timer = setTimeout(() => (open = false), 9000);
    }
    return () => clearTimeout(timer);
  });

  // Line the two versions up part by part; a part that changed rolls from old to new.
  const cols = $derived.by(() => {
    const a = parts(from);
    const b = parts(to);
    return b.map((n, i) => ({ old: a[i] ?? '0', now: n, rolls: a[i] !== n, delay: 0.55 + (b.length - 1 - i) * 0.15 }));
  });
</script>

{#if open}
  <div class="vr" role="status" aria-label="Ripple updated to version {to}">
    <div class="top">
      <span class="lbl">Updated</span>
      <button class="x" aria-label="Close" onclick={() => (open = false)}><Icon name="x" size={14} /></button>
    </div>
    <div class="num" aria-hidden="true">
      <b>v</b>
      {#each cols as c, i (i)}
        {#if i}<b>.</b>{/if}
        <span class="col">
          {#if c.rolls}<i class="roll" style:animation-delay="{c.delay}s"><em>{c.old}</em><em class="new">{c.now}</em></i>{:else}<i><em>{c.now}</em></i>{/if}
        </span>
      {/each}
    </div>
    <button class="go" onclick={() => openExternal(`https://github.com/larosa023/Ripple/releases/tag/v${to}`)}>What's new</button>
  </div>
{/if}

<style>
  .vr {
    position: fixed; right: 20px; bottom: 20px; z-index: 60; width: 220px; padding: 12px 14px 14px; border-radius: 16px;
    background: var(--bg-2); border: 1px solid var(--line); box-shadow: 0 18px 50px rgb(0 0 0 / 0.45);
    display: flex; flex-direction: column; align-items: center; gap: 6px;
    animation: vr-in 0.5s cubic-bezier(0.2, 1.2, 0.3, 1) both;
  }
  @keyframes vr-in { from { transform: translateY(30px) scale(0.9); opacity: 0; } }
  .top { align-self: stretch; display: flex; align-items: center; justify-content: space-between; }
  .lbl { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-2); }
  .x { border: 0; background: none; color: var(--text-3); padding: 2px; cursor: pointer; border-radius: 6px; display: grid; }
  .x:hover { color: var(--text); background: var(--bg-3); }
  .num { display: flex; font: 800 38px/46px var(--font); height: 46px; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
  .num b { font-weight: 800; color: var(--text-2); }
  .col { height: 46px; overflow: hidden; }
  .col i { display: block; font-style: normal; }
  .col em { display: block; font-style: normal; }
  .roll { animation: vr-roll 0.8s cubic-bezier(0.6, -0.2, 0.2, 1.2) forwards; }
  .new { color: var(--accent); }
  @keyframes vr-roll { to { transform: translateY(-50%); } }
  .go {
    margin-top: 2px; border: 0; cursor: pointer; padding: 6px 16px; border-radius: 999px; background: var(--accent); color: var(--on-accent);
    font: 700 13px var(--font); animation: vr-pop 0.5s 1.5s cubic-bezier(0.3, 1.7, 0.4, 1) both;
  }
  @keyframes vr-pop { from { transform: scale(0); } }
  :global(:root[data-motion='reduce']) .vr, :global(:root[data-motion='reduce']) .go { animation: none; }
  :global(:root[data-motion='reduce']) .roll { animation: none; transform: translateY(-50%); }
</style>
