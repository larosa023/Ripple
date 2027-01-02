<script lang="ts" module>
  const homeBuilt = { done: false };
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import CatalogRow from '../lib/components/CatalogRow.svelte';
  import Hero from '../lib/components/Hero.svelte';
  import { dragScroll } from '../lib/actions/dragScroll';
  import PosterCard from '../lib/components/PosterCard.svelte';
  import { boardCatalogs, syncRows } from '../lib/home';
  import { addons } from '../lib/stores/addons.svelte';
  import { library, removeFromContinue } from '../lib/stores/library.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import Icon from '../lib/components/Icon.svelte';
  import { href } from '../lib/stores/router.svelte';
  import { settings } from '../lib/stores/settings.svelte';
  import { look } from '../lib/theme/look.svelte';
  import UpNextRow from '../lib/components/UpNextRow.svelte';
  import PosterRow from '../lib/components/PosterRow.svelte';
  import { lbWatchlist, refreshWatchlist, watchlistItems, watchlistUrl } from '../lib/lbwatchlist.svelte';
  import { openExternal } from '../lib/player';
  import { becauseYouWatched, refreshUpNext, upNext, type ForYouRow } from '../lib/upnext.svelte';
  import { playback } from '../lib/stores/playback.svelte';

  const available = $derived(boardCatalogs(addons.list, settings.hideAdultAddons));

  // Keep saved row order in sync with installed addons.
  $effect(() => {
    const next = syncRows($state.snapshot(settings.homeRows), available);
    if (JSON.stringify(next) !== JSON.stringify($state.snapshot(settings.homeRows))) settings.homeRows = next;
  });

  const rows = $derived(
    settings.homeRows
      .filter((r) => r.enabled)
      .map((r) => {
        const b = available.find((x) => x.key === r.key);
        return b ? { ...b, title: r.title?.trim() || b.title, display: r.display ?? 'poster' } : null;
      })
      .filter((b) => !!b),
  );

  // Up Next refreshes when you finish something (watched list changes) or close the player.
  $effect(() => {
    void library.watched.length;
    void library.history.length;
    if (settings.showUpNext && !playback.active) void refreshUpNext();
  });
  let forYou: ForYouRow[] = $state([]);
  $effect(() => {
    void library.watched.length;
    void settings.tmdbKey;
    if (!settings.showForYou) {
      forYou = [];
      return;
    }
    void becauseYouWatched(2).then((r) => (forYou = r));
  });

  const heroSource = $derived(
    available.find((b) => b.key === look.heroSource) ?? rows[0] ?? available[0],
  );
  // "Rows build themselves" (animation hub): the first time Home opens in a session, its rows
  // rise in one after another. Coming back later shows them straight away.
  // Letterboxd watchlist row: read (or refreshed) when Home opens.
  $effect(() => {
    // untrack: refreshing reads the watchlist's own state, which would re-run this on every change.
    if (settings.showWatchlist && settings.letterboxdUser.trim()) untrack(() => void refreshWatchlist());
  });
  const watchlist = $derived((void lbWatchlist.ids, void lbWatchlist.films, watchlistItems(Math.max(10, settings.rowItemLimit || 30))));

  const firstVisit = !homeBuilt.done;
  homeBuilt.done = true;
</script>

<div class="page" class:build={firstVisit}>
  {#if look.hero !== 'off' && heroSource}
    {#key heroSource.key}<Hero source={heroSource} />{/key}
  {/if}

  {#if settings.showContinueWatching && library.history.length}
    <section class="cw">
      <h2>Continue watching</h2>
      <div class="scroller" use:dragScroll>
        {#each library.history.slice(0, 20) as h, i (h.meta.id)}
          <div class="cw-item" style:--i={Math.min(i, 8)}>
            <PosterCard meta={h.meta} subtitle={h.label} variant={look.cwStyle === 'wide' ? 'wide' : 'poster'} progress={library.progress?.[h.videoId]?.d ? Math.min(1, library.progress[h.videoId].t / library.progress[h.videoId].d) : 0} />
            <button
              class="cw-remove"
              title="Remove from Continue watching"
              aria-label={`Remove ${h.meta.name} from Continue watching`}
              onclick={() => {
                const undo = removeFromContinue(h.meta.id);
                toast(`Removed ${h.meta.name}`, 'info', 6000, { label: 'Undo', run: undo });
              }}
            ><Icon name="x" size={14} stroke={2.4} /></button>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  {#if settings.showUpNext}<UpNextRow items={upNext.items} />{/if}

  {#if settings.showWatchlist && settings.letterboxdUser.trim()}
    <PosterRow title="From your Letterboxd watchlist" items={watchlist} link={{ label: 'Open on Letterboxd', run: () => openExternal(watchlistUrl()) }} />
  {/if}

  {#each rows as row, i (row.key)}
    <CatalogRow addon={row.addon} catalog={row.catalog} title={row.title} display={row.display} />
    {#if i === 0}
      {#each forYou as r (r.seed.id)}
        <div class="fy"><PosterRow title={`Because you watched ${r.seed.name}`} items={r.items} /></div>
      {/each}
    {/if}
  {:else}
    <div class="empty">
      <p>No catalogs to show yet.</p>
      <a class="btn primary" href={href('addons')}>Add addons</a>
    </div>
  {/each}
</div>

<style>
  .cw { margin-bottom: var(--row-gap); }
  .fy :global(.prow) { margin-bottom: var(--row-gap); }
  h2 { font-size: 18px; font-weight: 700; margin: 0 0 10px; }
  .cw-item { position: relative; flex-shrink: 0; }
  .cw-remove {
    position: absolute; top: 8px; left: 8px; z-index: 2; width: 26px; height: 26px; padding: 0; display: grid; place-items: center;
    border: 0; border-radius: 50%; background: rgb(0 0 0 / 0.72); color: #fff; cursor: pointer;
    opacity: 0; transform: scale(0.85); transition: opacity var(--dur), transform var(--dur), background var(--dur);
  }
  .cw-item:hover .cw-remove, .cw-remove:focus-visible { opacity: 1; transform: none; }
  .cw-remove:hover { background: var(--danger); }
  .build > :global(*:not(.hero)) { animation: row-rise 0.55s cubic-bezier(0.2, 0.9, 0.2, 1) backwards; }
  .build > :global(*:not(.hero):nth-child(2)) { animation-delay: 0.08s; }
  .build > :global(*:not(.hero):nth-child(3)) { animation-delay: 0.16s; }
  .build > :global(*:not(.hero):nth-child(4)) { animation-delay: 0.24s; }
  .build > :global(*:not(.hero):nth-child(5)) { animation-delay: 0.32s; }
  .build > :global(*:not(.hero):nth-child(6)) { animation-delay: 0.40s; }
  .build > :global(*:not(.hero):nth-child(7)) { animation-delay: 0.48s; }
  .build > :global(*:not(.hero):nth-child(8)) { animation-delay: 0.56s; }
  .build > :global(*:not(.hero):nth-child(n + 9)) { animation-delay: 0.64s; }
  @keyframes row-rise { from { opacity: 0; translate: 0 28px; } }
  :global(:root[data-motion='reduce']) .build > :global(*) { animation: none; }
</style>
