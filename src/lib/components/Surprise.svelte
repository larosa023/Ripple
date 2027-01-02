<script lang="ts">
  // "Surprise me": filters on the left, a spinning reel of posters that lands on the pick.
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import Spinner from './Spinner.svelte';
  import Switch from './Switch.svelte';
  import { pill } from '../actions/pill';
  import { confetti } from '../confetti';
  import { backdropOf } from '../stremio/images';
  import { go } from '../stores/router.svelte';
  import { DEFAULT_SURPRISE, settings } from '../stores/settings.svelte';
  import { library } from '../stores/library.svelte';
  import { look } from '../theme/look.svelte';
  import { countPool, openSurprise, pickLabel, playPick, roll, sourceGenres, surprise, surpriseCatalogs } from '../surprise.svelte';

  const f = $derived(settings.surprise);
  const catalogs = $derived(surpriseCatalogs());
  const genres = $derived(sourceGenres(f));
  const thisYear = new Date().getFullYear();
  const DECADES = [
    { label: 'Any', from: 0, to: 0 },
    { label: 'New', from: thisYear - 2, to: 0 },
    { label: '2010s+', from: 2010, to: 0 },
    { label: '2000s', from: 2000, to: 2009 },
    { label: '90s', from: 1990, to: 1999 },
    { label: 'Older', from: 0, to: 1989 },
  ];
  const LENGTHS = [
    { label: 'Any length', v: 0 },
    { label: 'Under 1½ h', v: 90 },
    { label: 'Under 2 h', v: 120 },
    { label: 'Under 2½ h', v: 150 },
  ];
  const libCount = $derived(new Set([...library.saved.map((i) => i.meta.id), ...library.history.map((h) => h.meta.id)]).size);
  let cardEl: HTMLDivElement | undefined = $state();

  // Filters changed: recount what's in the pool (quietly, a moment later).
  let countTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!surprise.open) return;
    void JSON.stringify(settings.surprise);
    clearTimeout(countTimer);
    countTimer = setTimeout(() => void countPool(), 250);
  });
  // A catalog is all movies or all shows: picking the other type could only ever find nothing.
  const srcType = $derived(f.source === 'library' ? '' : (catalogs.find((b) => b.key === f.source)?.catalog.type ?? ''));
  $effect(() => {
    if (srcType && f.type && f.type !== srcType) f.type = '';
  });
  // Genres differ between catalogs: drop one the new source doesn't know.
  $effect(() => {
    if (f.genre && !genres.some((g) => g === f.genre)) f.genre = '';
  });

  async function go_() {
    const p = await roll(false);
    if (p && !look.reduceMotion) {
      await tick();
      confetti(cardEl);
    }
  }

  function openPage() {
    if (!surprise.pick) return;
    surprise.open = false;
    go('detail', [surprise.pick.meta.type, surprise.pick.meta.id]);
  }

  function onKey(e: KeyboardEvent) {
    if (surprise.open && e.key === 'Escape') {
      e.preventDefault();
      surprise.open = false;
    }
  }

  // From the phone remote or elsewhere: roll (and play) with the saved filters.
  $effect(() => {
    const h = (e: Event) => {
      const play = !!(e as CustomEvent<{ play?: boolean }>).detail?.play;
      if (play) void roll(true);
      else openSurprise();
    };
    window.addEventListener('ripple:surprise', h);
    return () => window.removeEventListener('ripple:surprise', h);
  });
</script>

<svelte:window onkeydown={onKey} />

{#if surprise.open}
  <div class="sm" role="dialog" aria-modal="true" aria-label="Surprise me" tabindex="-1" onclick={() => (surprise.open = false)} onkeydown={() => {}}>
    <div class="box" role="presentation" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
      <aside class="filters">
        <h2><Icon name="dice" size={20} />Surprise me</h2>

        <label class="f">
          <span>Pick from</span>
          <select class="select" bind:value={f.source}>
            <option value="library">Your library ({libCount})</option>
            {#each catalogs as c (c.key)}<option value={c.key}>{c.title} · {c.addon.manifest.name}</option>{/each}
          </select>
        </label>

        <div class="f">
          <span>Type</span>
          <div class="seg" use:pill>
            {#each [['', 'Both'], ['movie', 'Movies'], ['series', 'Shows']] as [v, l] (v)}
              <button class:on={f.type === v} disabled={!!srcType && !!v && v !== srcType} title={srcType && v && v !== srcType ? `This list only has ${srcType === 'movie' ? 'movies' : 'shows'}` : undefined} onclick={() => (f.type = v)}>{l}</button>
            {/each}
          </div>
        </div>

        <label class="f">
          <span>Genre</span>
          <select class="select" bind:value={f.genre}>
            <option value="">Any genre</option>
            {#each genres as g (g)}<option value={g}>{g}{f.source === 'library' && surprise.genreCounts ? ` (${surprise.genreCounts[g] ?? 0})` : ''}</option>{/each}
          </select>
        </label>

        <div class="f">
          <span>Released</span>
          <div class="chips">
            {#each DECADES as d (d.label)}
              <button class:on={f.yearFrom === d.from && f.yearTo === d.to} onclick={() => { f.yearFrom = d.from; f.yearTo = d.to; }}>{d.label}</button>
            {/each}
          </div>
        </div>

        <label class="f">
          <span>IMDb rating <b>{f.minRating ? `${f.minRating.toFixed(1)}+` : 'any'}</b></span>
          <input type="range" min="0" max="9" step="0.5" bind:value={f.minRating} style:--v="{(f.minRating / 9) * 100}%" aria-label="Lowest IMDb rating" />
        </label>

        {#if f.type !== 'series'}
          <label class="f">
            <span>Movie length</span>
            <select class="select" bind:value={f.maxRuntime}>
              {#each LENGTHS as l (l.v)}<option value={l.v}>{l.label}</option>{/each}
            </select>
          </label>
        {/if}

        <div class="toggles">
          <div class="tg"><span>Only what I haven't watched</span><Switch bind:checked={f.unwatched} label="Only unwatched" /></div>
          {#if f.type !== 'movie'}
            <div class="tg"><span>Random episode for shows</span><Switch bind:checked={f.randomEpisode} label="Random episode" /></div>
          {/if}
          <div class="tg"><span>Play right away</span><Switch bind:checked={f.autoplay} label="Play right away" /></div>
        </div>

        <button class="reset" onclick={() => Object.assign(f, { ...DEFAULT_SURPRISE, source: f.source })}>Clear filters</button>
      </aside>

      <section class="stage">
        <button class="x" onclick={() => (surprise.open = false)} aria-label="Close" title="Close (Esc)"><Icon name="x" size={18} /></button>

        {#if surprise.rolling}
          <!-- "Slot reel" (animation hub): posters race past and slow down. -->
          <div class="reel" aria-hidden="true">
            <div class="strip">
              {#each [...surprise.reel, ...surprise.reel] as m, i (i)}<img src={m.poster} alt="" />{/each}
            </div>
          </div>
          <p class="hint"><Spinner size={16} /> Picking something…</p>
        {:else if surprise.pick}
          {@const p = surprise.pick}
          {@const bg = backdropOf(p.meta, 'medium')}
          <div class="pick" bind:this={cardEl}>
            {#if bg}<div class="bg" style:background-image={`url("${bg}")`}></div>{/if}
            <div class="poster">{#if p.meta.poster}<img src={p.meta.poster} alt="" />{/if}</div>
            <div class="info">
              <h3>{p.meta.name}</h3>
              <div class="facts">
                {#if p.meta.releaseInfo || p.meta.year}<span>{p.meta.releaseInfo || p.meta.year}</span>{/if}
                {#if p.meta.imdbRating}<span class="star"><Icon name="star" size={13} fill />{p.meta.imdbRating}</span>{/if}
                {#if p.meta.runtime}<span>{p.meta.runtime}</span>{/if}
                {#each (p.meta.genres ?? []).slice(0, 3) as g (g)}<span class="chip">{g}</span>{/each}
              </div>
              {#if p.episode}<p class="ep">Starts at {pickLabel(p)}</p>{/if}
              {#if p.meta.description}<p class="desc">{p.meta.description}</p>{/if}
              <div class="acts">
                <button class="btn primary" onclick={() => playPick(p)}><Icon name="play" size={15} fill />{p.episode ? 'Play episode' : 'Play'}</button>
                <button class="btn" onclick={go_}><Icon name="shuffle" size={15} />Another one</button>
                <button class="btn ghost" onclick={openPage}>Open page</button>
              </div>
            </div>
          </div>
        {:else}
          <div class="idle">
            <button class="dice" onclick={go_} disabled={surprise.pool === 0} aria-label="Surprise me">
              <Icon name="dice" size={44} />
            </button>
            {#if surprise.error}
              <p class="err">{surprise.error}</p>
            {:else}
              {#if surprise.pool === 0 && surprise.blocker === 'genre'}
                <p class="hint">Nothing in {f.source === 'library' ? 'your library' : 'this list'} is {f.genre}{f.type ? ` (${f.type === 'movie' ? 'movies' : 'shows'})` : ''}.</p>
                <button class="btn sm ghost" onclick={() => (f.genre = '')}>Any genre</button>
              {:else if surprise.pool === 0 && surprise.blocker === 'unwatched'}
                <p class="hint">You've watched everything that fits.</p>
                <button class="btn sm ghost" onclick={() => (f.unwatched = false)}>Include watched</button>
              {:else}
                <p class="hint">{surprise.pool == null ? 'Set the filters, then roll.' : surprise.pool === 0 ? 'Nothing fits those filters. Try loosening one.' : `${surprise.pool} title${surprise.pool === 1 ? '' : 's'} to pick from${surprise.poolExact ? '' : ' (some may not fit once details load)'}`}</p>
                {#if surprise.pool === 0}<button class="btn sm ghost" onclick={() => Object.assign(f, { ...DEFAULT_SURPRISE, source: f.source })}>Clear filters</button>{/if}
              {/if}
            {/if}
            <button class="btn primary big" onclick={go_} disabled={surprise.pool === 0}><Icon name="shuffle" size={16} />Surprise me</button>
          </div>
        {/if}
      </section>
    </div>
  </div>
{/if}

<style>
  .sm { position: fixed; inset: 0; z-index: 130; display: grid; place-items: center; padding: 30px; background: rgb(0 0 0 / 0.6); backdrop-filter: blur(6px); animation: fade var(--dur) ease; }
  @keyframes fade { from { opacity: 0; } }
  /* "Spring modal" (animation hub). */
  .box { position: relative; display: flex; width: min(920px, 100%); height: min(560px, calc(100vh - 60px)); border-radius: 18px; overflow: hidden; background: var(--bg-2); border: 1px solid var(--line); box-shadow: 0 30px 90px rgb(0 0 0 / 0.5); animation: spring 0.5s cubic-bezier(0.2, 1.4, 0.4, 1); }
  @keyframes spring { from { opacity: 0; transform: translateY(24px) scale(0.92); } }
  .filters { width: 300px; flex-shrink: 0; padding: 20px; overflow-y: auto; border-right: 1px solid var(--line); display: flex; flex-direction: column; gap: 14px; }
  h2 { display: flex; align-items: center; gap: 9px; margin: 0 0 4px; font-family: var(--font-display); font-size: 19px; }
  .f { display: flex; flex-direction: column; gap: 6px; }
  .f > span { font-size: 12px; font-weight: 700; color: var(--text-2); text-transform: uppercase; letter-spacing: 0.05em; display: flex; justify-content: space-between; }
  .f > span b { text-transform: none; letter-spacing: 0; color: var(--text); }
  .f .seg { align-self: flex-start; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chips button { border: 1px solid var(--line); background: none; color: var(--text-2); border-radius: 999px; padding: 5px 11px; font: 600 12.5px var(--font); cursor: pointer; transition: all var(--dur); }
  .chips button.on { background: var(--accent); border-color: transparent; color: var(--on-accent); }
  input[type='range'] { width: 100%; height: 4px; appearance: none; border-radius: 2px; background: linear-gradient(90deg, var(--accent) var(--v), var(--bg-3) var(--v)); cursor: pointer; }
  input[type='range']::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border-radius: 50%; background: var(--accent); border: 2px solid var(--bg-2); }
  .toggles { display: flex; flex-direction: column; gap: 8px; }
  .tg { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
  .reset { align-self: flex-start; border: 0; background: none; color: var(--text-2); font: 600 12.5px var(--font); cursor: pointer; padding: 0; }
  .reset:hover { color: var(--accent); }

  .stage { position: relative; flex: 1; min-width: 0; display: grid; place-items: center; overflow: hidden; }
  .x { position: absolute; top: 12px; right: 12px; z-index: 3; width: 34px; height: 34px; display: grid; place-items: center; border: 0; border-radius: 50%; background: var(--bg-3); color: var(--text); cursor: pointer; }
  .x:hover { filter: brightness(1.2); }
  .idle { display: flex; flex-direction: column; align-items: center; gap: 16px; text-align: center; padding: 30px; }
  .dice { display: grid; place-items: center; width: 110px; height: 110px; border: 0; border-radius: 28px; background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); cursor: pointer; transition: transform 0.3s cubic-bezier(0.3, 1.6, 0.5, 1); animation: bob 3s ease-in-out infinite; }
  .dice:hover { transform: rotate(-12deg) scale(1.06); }
  .dice:active { transform: rotate(200deg) scale(0.9); }
  @keyframes bob { 50% { translate: 0 -6px; } }
  .hint { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--text-2); font-size: 13px; max-width: 360px; }
  .err { margin: 0; color: var(--text); font-size: 14px; max-width: 360px; }
  .btn.big { padding: 11px 22px; font-size: 14.5px; }

  .reel { width: 100%; overflow: hidden; mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent); }
  .strip { display: flex; gap: 14px; width: max-content; animation: spin 1.5s cubic-bezier(0.15, 0.6, 0.35, 1) infinite; }
  .strip img { width: 120px; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 10px; background: var(--bg-3); filter: blur(1px); }
  @keyframes spin { from { transform: translateX(0); } to { transform: translateX(-50%); } }

  .pick { position: relative; display: flex; gap: 24px; align-items: center; width: 100%; height: 100%; padding: 34px 40px; animation: land 0.6s cubic-bezier(0.2, 1.3, 0.35, 1); }
  @keyframes land { from { opacity: 0; transform: scale(0.85) rotate(-2deg); } }
  .pick .bg { position: absolute; inset: 0; background-size: cover; background-position: center; opacity: 0.22; mask-image: linear-gradient(90deg, transparent, #000 60%); }
  .poster { position: relative; width: 190px; flex-shrink: 0; aspect-ratio: 2 / 3; border-radius: 12px; overflow: hidden; background: var(--bg-3); box-shadow: 0 20px 50px rgb(0 0 0 / 0.45); animation: flip 0.7s cubic-bezier(0.2, 1.2, 0.35, 1); }
  @keyframes flip { from { transform: perspective(700px) rotateY(80deg); } }
  .poster img { width: 100%; height: 100%; object-fit: cover; }
  .info { position: relative; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
  h3 { margin: 0; font-family: var(--font-display); font-size: 26px; line-height: 1.15; }
  .facts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--text-2); }
  .star { display: inline-flex; align-items: center; gap: 4px; color: #f5c518; font-weight: 700; }
  .ep { margin: 0; font-weight: 600; }
  .desc { margin: 0; font-size: 13.5px; line-height: 1.55; color: var(--text-2); display: -webkit-box; -webkit-line-clamp: 5; line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }

  @media (max-width: 760px) {
    .box { flex-direction: column; height: auto; max-height: calc(100vh - 40px); overflow-y: auto; }
    .filters { width: auto; border-right: 0; border-bottom: 1px solid var(--line); }
    .stage { min-height: 340px; }
    .pick { flex-direction: column; text-align: center; padding: 24px; }
    .poster { width: 140px; }
  }
  :global(:root[data-motion='reduce']) .sm, :global(:root[data-motion='reduce']) .box, :global(:root[data-motion='reduce']) .strip,
  :global(:root[data-motion='reduce']) .pick, :global(:root[data-motion='reduce']) .poster, :global(:root[data-motion='reduce']) .dice { animation: none; }
</style>
