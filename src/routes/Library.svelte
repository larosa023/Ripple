<script lang="ts">
  import Icon from '../lib/components/Icon.svelte';
  import { pill } from '../lib/actions/pill';
  import { dust } from '../lib/dust';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import { look } from '../lib/theme/look.svelte';
  import EmptyBox from '../lib/components/EmptyBox.svelte';
  import PosterCard from '../lib/components/PosterCard.svelte';
  import { typeLabel } from '../lib/home';
  import { library, removeFromHistory } from '../lib/stores/library.svelte';
  import { openSurprise } from '../lib/surprise.svelte';
  import { settings } from '../lib/stores/settings.svelte';

  let tab: 'saved' | 'history' = $state('saved');
  let typeFilter = $state('');
  let sort: 'recent' | 'name' = $state('recent');
  /** Titles you removed, so only those leave with the dust effect. */
  const gone = new Set<string>();

  const items = $derived.by(() => {
    const base =
      tab === 'saved'
        ? library.saved.map((i) => ({ meta: i.meta, at: i.addedAt, sub: '' }))
        : library.history.map((h) => ({ meta: h.meta, at: h.watchedAt, sub: h.label }));
    const filtered = typeFilter ? base.filter((i) => i.meta.type === typeFilter) : base;
    return sort === 'name' ? [...filtered].sort((a, b) => a.meta.name.localeCompare(b.meta.name)) : filtered;
  });
  const types = $derived([...new Set([...library.saved, ...library.history].map((i) => i.meta.type))]);
</script>

<div class="page">
  <h1 class="page-title">Library</h1>
  <div class="bar">
    <div class="tabs" use:pill>
      <button class="tab" class:active={tab === 'saved'} onclick={() => (tab = 'saved')}>Saved · {library.saved.length}</button>
      <button class="tab" class:active={tab === 'history'} onclick={() => (tab = 'history')}>History · {library.history.length}</button>
    </div>
    <select class="select" bind:value={typeFilter}>
      <option value="">All types</option>
      {#each types as t (t)}<option value={t}>{typeLabel(t)}</option>{/each}
    </select>
    <select class="select" bind:value={sort}>
      <option value="recent">Most recent</option>
      <option value="name">A–Z</option>
    </select>
    {#if library.saved.length + library.history.length}
      <button class="btn surprise" title="Pick something random from your library" onclick={() => {
        settings.surprise.source = 'library';
        settings.surprise.type = typeFilter === 'movie' || typeFilter === 'series' ? typeFilter : '';
        openSurprise();
      }}><Icon name="dice" size={15} />Surprise me</button>
    {/if}
  </div>

  {#if items.length}
    <!-- "Deal cards" (animation hub): posters are dealt onto the grid when the page or tab opens. -->
    {#key tab}
    <div class="grid">
      {#each items as i, n (i.meta.id)}
        <div class="cell" style:--n={Math.min(n, 18)} out:dust={{ on: gone.has(i.meta.id) }} animate:flip={{ duration: look.reduceMotion ? 0 : 320, easing: cubicOut }}>
          <PosterCard meta={i.meta} subtitle={i.sub} fill />
          {#if tab === 'history'}
            <button class="icon-btn rm" title="Remove from history" onclick={() => { gone.add(i.meta.id); removeFromHistory(i.meta.id); }}><Icon name="x" size={14} /></button>
          {/if}
        </div>
      {/each}
    </div>
    {/key}
  {:else}
    <div class="empty boxed">
      <EmptyBox size={110} />
      <p>{tab === 'saved' ? 'Nothing saved yet. Use “Add to library” on any title.' : 'Nothing watched yet.'}</p>
    </div>
  {/if}
</div>

<style>
  .bar { display: flex; gap: 10px; margin-bottom: 22px; flex-wrap: wrap; }
  .bar .select { width: auto; }
  .surprise { margin-left: auto; }
  .tabs { display: flex; gap: 4px; background: var(--bg-2); border: 1px solid var(--line); padding: 3px; border-radius: 9px; }
  .tab { border: 0; background: none; padding: 6px 14px; border-radius: 7px; cursor: pointer; color: var(--text-2); font-weight: 600; }
  .tab.active { background: var(--accent); color: var(--on-accent); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--poster-w), 1fr)); gap: calc(var(--gap) * 1.6) var(--gap); }
  .cell { position: relative; animation: deal 0.6s cubic-bezier(0.2, 1.1, 0.3, 1) backwards; animation-delay: calc(var(--n) * 35ms); }
  @keyframes deal { from { opacity: 0; transform: translate(120px, -90px) rotate(18deg) scale(0.9); } }
  :global(:root[data-motion='reduce']) .cell { animation: none; }
  .rm { position: absolute; top: 4px; left: 4px; width: 26px; height: 26px; background: rgb(0 0 0 / 0.65); color: #fff; opacity: 0; }
  .cell:hover .rm { opacity: 1; }
  .boxed { display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .boxed p { margin: 0; }
</style>
