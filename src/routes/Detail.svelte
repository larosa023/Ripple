<script lang="ts">
  import { sharpen } from '../lib/actions/sharpen';
  import { confetti } from '../lib/confetti';
  import { flyToLibrary } from '../lib/fly';
  import { openTrailer } from '../lib/trailer.svelte';
  import { scoresFor, type Scores } from '../lib/omdb';
  import Icon from '../lib/components/Icon.svelte';
  import Sources from '../lib/components/Sources.svelte';
  import { dragScroll } from '../lib/actions/dragScroll';
  import { getMeta } from '../lib/stremio/client';
  import type { MetaDetail, Video } from '../lib/stremio/types';
  import { openExternal } from '../lib/player';
  import { enabledAddons } from '../lib/stores/addons.svelte';
  import { isSaved, isWatched, library, resumePoint, setWatched, toggleSaved, toggleWatched } from '../lib/stores/library.svelte';
  import { openMenu } from '../lib/stores/ui.svelte';
  import { airDate } from '../lib/dates';
  import { fmtTime, playback, setFullscreen } from '../lib/stores/playback.svelte';
  import { back, go, href, router } from '../lib/stores/router.svelte';
  import { isTauri } from '../lib/stremio/http';
  import { untrack } from 'svelte';
  import { backdropOf, logoOf } from '../lib/stremio/images';
  import { look } from '../lib/theme/look.svelte';
  import { getCast, type Person } from '../lib/stremio/cast';
  import PosterRow from '../lib/components/PosterRow.svelte';
  import { hasTmdb, imdbOf, titleExtras, type TitleExtras } from '../lib/tmdb';
  import { settings } from '../lib/stores/settings.svelte';
  import { filmUrl } from '../lib/letterboxd';
  import { ratingColor, seriesGraphUrl, showRatings, type ShowRatings } from '../lib/ratings';

  const type = $derived(router.route.params[0] ?? 'movie');
  const id = $derived(router.route.params[1] ?? '');

  // "Drawn check" (animation hub): marking an episode watched draws its check and rings it.
  const riseWords = $derived.by(() => {
    let start = 0;
    return (meta?.name ?? '').split(' ').map((word) => {
      const w = { chars: [...word], start };
      start += w.chars.length + 1;
      return w;
    });
  });
  let justSeen = $state('');
  let seenTimer: ReturnType<typeof setTimeout> | undefined;
  function tickSeen(id: string) {
    const was = isWatched(id);
    toggleWatched(id);
    clearTimeout(seenTimer);
    justSeen = was ? '' : id;
    if (justSeen) seenTimer = setTimeout(() => (justSeen = ''), 900);
  }
  let meta = $state<MetaDetail | null>(null);
  let error = $state('');
  let logoFailed = $state(false);
  let season = $state<number | null>(null);
  let selected = $state<{ videoId: string; label: string; episode?: Video } | null>(null);
  let moreOpen = $state(false);

  $effect(() => {
    const t = type;
    const i = id;
    meta = null;
    error = '';
    selected = null;
    season = null;
    logoFailed = false;
    let live = true;
    // Titles from TMDB (recommendations, people pages) arrive as "tmdb:<id>": swap in the
    // IMDb id so Cinemeta, stream addons and your library all recognise the title.
    if (i.startsWith('tmdb:')) {
      const tid = Number(i.slice(5));
      imdbOf(t === 'series' ? 'tv' : 'movie', tid)
        .then((imdb) => {
          if (!live) return;
          if (imdb) go('detail', [t, imdb], undefined, true);
          else loadMeta();
        })
        .catch(() => live && loadMeta());
      return () => {
        live = false;
      };
    }
    loadMeta();
    function loadMeta() {
    getMeta(untrack(enabledAddons), t, i)
      .then((m) => {
        if (!live) return;
        meta = m;
        const vids = m.videos ?? [];
        if (vids.length && t !== 'movie') {
          // Start on the season of the last played episode, else the first real season.
          const last = library.history.find((h) => h.meta.id === m.id);
          const lastVid = last && vids.find((v) => v.id === last.videoId);
          season = lastVid?.season ?? seasonsOf(vids).find((s) => s > 0) ?? seasonsOf(vids)[0] ?? null;
        }
      })
      .catch((e) => {
        if (live) error = (e as Error).message;
      });
    }
    return () => {
      live = false;
    };
  });

  // Rotten Tomatoes / Metacritic (OMDb key needed).
  let scores = $state<Scores | null>(null);
  $effect(() => {
    const id = meta?.imdb_id || (meta?.id.startsWith('tt') ? meta.id.split(':')[0] : '');
    scores = null;
    if (!id || !settings.omdbKey.trim()) return;
    let live = true;
    void scoresFor(id).then((s) => live && (scores = s));
    return () => {
      live = false;
    };
  });
  const imdbScore = $derived(meta?.imdbRating || scores?.imdb || '');

  // "More like this" and the movie's collection (TMDB key needed).
  let extras = $state<TitleExtras>({ recommended: [], collection: null, score: null });
  $effect(() => {
    const m = meta;
    extras = { recommended: [], collection: null, score: null };
    if (!m || !hasTmdb()) return;
    let live = true;
    titleExtras(m)
      .then((x) => live && (extras = x))
      .catch(() => {});
    return () => {
      live = false;
    };
  });

  function seasonsOf(vids: Video[]): number[] {
    return [...new Set(vids.map((v) => v.season ?? 0))].sort((a, b) => a - b);
  }

  const videos = $derived(meta?.videos ?? []);
  const hasEpisodes = $derived(videos.length > 0 && type !== 'movie');
  const seasons = $derived(seasonsOf(videos));
  const episodes = $derived(
    videos
      .filter((v) => (v.season ?? 0) === (season ?? 0))
      .sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0)),
  );

  function epCode(v: Video): string {
    const n = v.episode ?? v.number;
    return v.season != null && n != null ? `S${v.season}E${n}` : '';
  }
  function epLabel(v: Video): string {
    return [epCode(v), v.title ?? v.name ?? ''].filter(Boolean).join(' · ');
  }
  // One shared formatter: creating Intl formatters per call is slow (it showed up as the top cost when opening long shows).
  const DATE_FMT = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  function fmtDate(d?: string) {
    if (!d) return '';
    const dt = airDate(d);
    return isNaN(+dt) ? '' : DATE_FMT.format(dt);
  }
  const unreleased = (v: Video) => !!v.released && airDate(v.released) > new Date();
  const byOrder = (a: Video, b: Video) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0);

  /** What Play does: resume the last episode/position, else start from the beginning. */
  const playTarget = $derived.by(() => {
    if (!meta) return null;
    if (!hasEpisodes) {
      const vid = meta.behaviorHints?.defaultVideoId ?? meta.id;
      const t = resumePoint(vid);
      return { videoId: vid, label: '', episode: undefined as Video | undefined, text: t ? `Resume ${fmtTime(t)}` : 'Play' };
    }
    const ordered = videos.filter((v) => (v.season ?? 0) > 0).sort(byOrder);
    const last = library.history.find((h) => h.meta.id === meta!.id);
    let target = last ? videos.find((v) => v.id === last.videoId) : undefined;
    if (target && !resumePoint(target.id) && isWatched(target.id)) {
      // Finished that one: move on to the next released episode.
      const next = ordered[ordered.indexOf(target) + 1];
      if (next && !unreleased(next)) target = next;
    }
    target ??= ordered.find((v) => !unreleased(v)) ?? videos[0];
    if (!target) return null;
    const verb = resumePoint(target.id) ? 'Resume' : last ? 'Continue' : 'Play';
    return { videoId: target.id, label: epLabel(target), episode: target, text: `${verb} ${epCode(target)}`.trim() };
  });

  /** Released episodes in the current season. */
  const seasonReleased = $derived(episodes.filter((v) => !unreleased(v)));
  const seasonDone = $derived(seasonReleased.length > 0 && seasonReleased.every((v) => isWatched(v.id)));

  function epMenu(e: MouseEvent, v: Video) {
    const ordered = videos.filter((x) => (x.season ?? 0) > 0 && !unreleased(x)).sort(byOrder);
    const upTo = ordered.slice(0, ordered.indexOf(v) + 1).map((x) => x.id);
    openMenu(
      e,
      [
        { label: 'Play', icon: 'play', run: () => openSources({ videoId: v.id, label: epLabel(v), episode: v }) },
        { label: isWatched(v.id) ? 'Mark unwatched' : 'Mark watched', icon: 'eye', run: () => toggleWatched(v.id) },
        ...((v.season ?? 0) > 0 && upTo.length > 1 ? [{ label: `Mark watched up to ${epCode(v)}`, icon: 'check', run: () => setWatched(upTo, true) }] : []),
        {
          label: seasonDone ? `Mark ${season === 0 ? 'specials' : `season ${season}`} unwatched` : `Mark ${season === 0 ? 'specials' : `season ${season}`} watched`,
          icon: 'list',
          run: () => {
            const done = !seasonDone;
            setWatched(seasonReleased.map((x) => x.id), done);
            if (done) confetti(document.querySelector('.season-mark') ?? document.querySelector('.episodes'));
          },
        },
      ],
      epLabel(v),
    );
  }

  function openSources(t: { videoId: string; label: string; episode?: Video }) {
    selected = { videoId: t.videoId, label: t.label, episode: t.episode };
  }

  const trailers = $derived.by(() => {
    const out: { id: string; title: string }[] = [];
    for (const t of meta?.trailerStreams ?? []) {
      if (t.ytId && !out.some((o) => o.id === t.ytId)) out.push({ id: t.ytId, title: t.title?.replace(meta?.name ?? '', '').trim() || 'Trailer' });
    }
    for (const t of meta?.trailers ?? []) {
      if (t.source && !out.some((o) => o.id === t.source)) out.push({ id: t.source, title: t.type || 'Trailer' });
    }
    return out.slice(0, 12);
  });

  // Starts with the names the addon gave, then upgrades to the full cast with photos.
  let cast = $state<Person[]>([]);
  $effect(() => {
    const m = meta;
    void settings.tmdbKey;
    if (!m) {
      cast = [];
      return;
    }
    cast = (m.app_extras?.cast ?? (m.cast ?? []).map((name) => ({ name, character: '', photo: '' }))).map((c) => ({
      name: c.name,
      character: c.character ?? '',
      photo: c.photo ?? '',
    }));
    let live = true;
    getCast(m).then((p) => {
      if (live && p.length) cast = p.slice(0, 30);
    });
    return () => {
      live = false;
    };
  });
  // Episode ratings heatmap (TMDB), like Series Graph.
  let ratings = $state<ShowRatings | null>(null);
  let epView: 'list' | 'ratings' = $state('list');
  $effect(() => {
    const m = meta;
    void settings.tmdbKey;
    ratings = null;
    if (!m || m.type === 'movie' || !(m.videos?.length)) return;
    let live = true;
    showRatings(m).then((r) => {
      if (live) ratings = r;
    });
    return () => {
      live = false;
    };
  });
  const maxEps = $derived(ratings ? Math.max(...ratings.seasons.map((s) => s.episodes.length)) : 0);
  function openRated(seasonNum: number, ep: number) {
    const v = videos.find((x) => x.season === seasonNum && (x.episode ?? x.number) === ep);
    if (v) openSources({ videoId: v.id, label: epLabel(v), episode: v });
  }
  const letterboxd = $derived(meta && !hasEpisodes ? filmUrl(meta) : null);

  const directors = $derived(meta?.app_extras?.directors?.map((d) => d.name) ?? meta?.director ?? []);
  const writers = $derived(meta?.app_extras?.writers?.map((d) => d.name) ?? meta?.writer ?? []);
  const imdb = $derived(meta?.id.startsWith('tt') ? `https://www.imdb.com/title/${meta.id}/` : '');

  const details = $derived(
    meta
      ? ([
          ['Directed by', directors.join(', ')],
          ['Written by', writers.slice(0, 4).join(', ')],
          ['Released', fmtDate(meta.released) || String(meta.releaseInfo ?? meta.year ?? '')],
          ['Runtime', meta.runtime ?? ''],
          ['Genres', (meta.genres ?? []).join(', ')],
          ['Country', meta.country ?? ''],
          ['Language', meta.language ?? ''],
          ['Awards', meta.awards ?? ''],
        ].filter(([, v]) => !!v) as [string, string][])
      : [],
  );

  function initials(name: string) {
    return name
      .split(/\s+/)
      .map((p) => p[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  // Fullscreen for the whole app window, like Nuvio's top-right toggle.
  async function toggleWindowFullscreen() {
    await setFullscreen(!playback.fullscreen, false);
  }
</script>

<svelte:window onclick={() => (moreOpen = false)} />

<div class="detail" class:classic={look.detailLayout === 'classic'}>
  {#if meta && backdropOf(meta, 'large')}
    {#key meta.id}<div class="bg" style:opacity={0.35 + 0.65 * look.backdropStrength} style:background-image={`url("${backdropOf(meta, 'large')}")`}></div>{/key}
    <div class="shade"></div>
  {/if}

  <div class="scroll">
    <div class="topbar">
      <button class="circle" onclick={back} aria-label="Back" title="Back"><Icon name="back" size={20} /></button>
      {#if isTauri}
        <button class="circle" onclick={toggleWindowFullscreen} aria-label="Fullscreen" title="Fullscreen">
          <Icon name={playback.fullscreen ? 'shrink' : 'expand'} size={18} />
        </button>
      {/if}
    </div>

    {#if error}
      <div class="empty">Couldn't load details. <span class="faint">{error}</span></div>
    {:else if !meta}
      <div class="hero loading"><div class="sk-logo skeleton"></div><div class="sk-line skeleton"></div><div class="sk-line short skeleton"></div></div>
    {:else}
      <section class="hero">
        {#if look.detailLayout === 'classic' && meta.poster}<img class="poster" src={meta.poster} alt="" />{/if}
        <div class="info">
          {#if logoOf(meta) && !logoFailed}
            <img class="logo" src={logoOf(meta)} alt={meta.name} onerror={() => (logoFailed = true)} />
          {:else}
            <!-- "Letter rise" (animation hub): a title without a logo rises in letter by letter. -->
            <h1 class="rise" aria-label={meta.name}>{#each riseWords as w, wi (wi)}{#if wi} {/if}<span class="w" aria-hidden="true">{#each w.chars as ch, ci (ci)}<span style:--k={Math.min(w.start + ci, 40)}>{ch}</span>{/each}</span>{/each}</h1>
          {/if}

          <div class="facts">
            {#if meta.releaseInfo ?? meta.year}<span>{meta.releaseInfo ?? meta.year}</span>{/if}
            {#if meta.runtime}<span>{meta.runtime.replace(/\s*min$/, 'm')}</span>{/if}
            {#if meta.certification}<span class="cert">{meta.certification}</span>{/if}
            {#if imdbScore}<span class="score imdb" title="IMDb rating"><b>IMDb</b>{imdbScore}</span>{/if}
            {#if scores?.rt != null}
              <span class="score rt" class:rotten={scores.rt < 60} title="Rotten Tomatoes (Tomatometer)">
                <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">{#if scores.rt >= 60}<circle cx="8" cy="9" r="6" fill="#fa320a" /><path d="M5.5 3.2c1 .2 1.8.8 2.3 1.6.6-.9 1.6-1.4 2.7-1.4-.7.4-1.1 1-1.3 1.7 1.1-.2 2 0 2.6.6-1.2-.2-2.3.1-3 .8-.9-.8-2-1.1-3.2-.9.6-.5 1.3-.8 2-.8-.6-.5-1.3-1-2.1-1.6z" fill="#00912d" />{:else}<path d="M8 2l1.6 3.4 3.7-.6-2.4 2.8 2.5 2.7-3.7-.4L8 13.5 6.3 9.9l-3.7.4 2.5-2.7L2.7 4.8l3.7.6z" fill="#0ac855" />{/if}</svg>{scores.rt}%
              </span>
            {/if}
            {#if scores?.mc != null}
              <span class="score mc" class:mid={scores.mc < 61 && scores.mc >= 40} class:low={scores.mc < 40} title="Metacritic (Metascore)"><b>{scores.mc}</b></span>
            {/if}
            {#if extras.score != null}<span class="score tmdb" title="TMDB user score"><b>TMDB</b>{extras.score}%</span>{/if}
          </div>
          {#if meta.genres?.length}<div class="genres">{meta.genres.join(' • ')}</div>{/if}
          {#if meta.description}<p class="desc">{meta.description}</p>{/if}

          <div class="actions">
            {#if playTarget}
              <button class="play" data-ripple onclick={() => openSources(playTarget!)}>
                <Icon name="play" size={16} fill />{playTarget.text}
              </button>
            {/if}
            {#if trailers.length}
              <button class="trailer-btn" onclick={() => openTrailer(trailers[0].id, `${meta!.name} · ${trailers[0].title}`)}>
                <Icon name="film" size={16} />Trailer
              </button>
            {/if}
            <div class="more-wrap">
              <button class="circle more" aria-label="More" title="More" onclick={(e) => { e.stopPropagation(); moreOpen = !moreOpen; }}>
                <Icon name="dots" size={22} stroke={3} />
              </button>
              {#if moreOpen}
                <div class="menu" role="menu">
                  <button role="menuitem" onclick={(e) => { if (!isSaved(meta!.id)) flyToLibrary(e.currentTarget, meta!.poster); toggleSaved(meta!); }}>
                    <Icon name={isSaved(meta.id) ? 'check' : 'plus'} size={16} />{isSaved(meta.id) ? 'Remove from library' : 'Add to library'}
                  </button>
                  {#if !hasEpisodes}
                    <button role="menuitem" onclick={() => toggleWatched(meta!.behaviorHints?.defaultVideoId ?? meta!.id)}>
                      <Icon name="eye" size={16} />{isWatched(meta.behaviorHints?.defaultVideoId ?? meta.id) ? 'Mark as unwatched' : 'Mark as watched'}
                    </button>
                  {/if}
                  {#if imdb}<button role="menuitem" onclick={() => openExternal(imdb)}><Icon name="external" size={16} />Open on IMDb</button>{/if}
                  {#if letterboxd}<button role="menuitem" onclick={() => openExternal(letterboxd!)}><Icon name="external" size={16} />Open on Letterboxd</button>{/if}
                  {#if ratings}<button role="menuitem" onclick={() => openExternal(seriesGraphUrl(ratings!, meta!.name))}><Icon name="chart" size={16} />Open in Series Graph</button>{/if}
                </div>
              {/if}
            </div>
            {#if isSaved(meta.id)}<span class="saved"><Icon name="check" size={14} stroke={2.4} />In library</span>{/if}
          </div>
        </div>
      </section>

      {#if hasEpisodes}
        <section class="block">
          <div class="block-head">
            <h2>Episodes</h2>
            {#if ratings}
              <div class="viewtabs" role="tablist">
                <button role="tab" class:on={epView === 'list'} aria-selected={epView === 'list'} onclick={() => (epView = 'list')}><Icon name="list" size={15} />List</button>
                <button role="tab" class:on={epView === 'ratings'} aria-selected={epView === 'ratings'} onclick={() => (epView = 'ratings')}><Icon name="chart" size={15} />Ratings</button>
              </div>
            {/if}
            {#if seasons.length > 1 && (epView === 'list' || !ratings)}
              <select class="select season" value={season} onchange={(e) => (season = +e.currentTarget.value)} aria-label="Season">
                {#each seasons as s (s)}<option value={s}>{s === 0 ? 'Specials' : `Season ${s}`}</option>{/each}
              </select>
            {/if}
            {#if (epView === 'list' || !ratings) && seasonReleased.length}
              <button class="btn sm ghost season-mark" onclick={(e) => { const done = !seasonDone; setWatched(seasonReleased.map((x) => x.id), done); if (done) confetti(e.currentTarget); }} title="Right-click an episode for more options">
                <Icon name={seasonDone ? 'eye' : 'check'} size={14} />{seasonDone ? 'Mark season unwatched' : 'Mark season watched'}
              </button>
            {/if}
          </div>
          {#if epView === 'ratings' && ratings}
            <div class="heat-wrap" use:dragScroll>
              <table class="heat">
                <thead><tr><th></th>{#each ratings.seasons as s (s.season)}<th>S{s.season}</th>{/each}</tr></thead>
                <tbody>
                  {#each Array(maxEps) as _, i (i)}
                    <tr>
                      <th>E{i + 1}</th>
                      {#each ratings.seasons as s (s.season)}
                        {@const e = s.episodes.find((x) => x.episode === i + 1)}
                        <td>
                          {#if e}
                            <button
                              class="cell"
                              style:background={ratingColor(e.rating)}
                              title={`S${s.season}E${e.episode} · ${e.name}${e.votes ? ` · ${e.rating.toFixed(1)} (${e.votes} votes)` : ' · not rated yet'}`}
                              onclick={() => openRated(s.season, e.episode)}
                            >{e.rating ? e.rating.toFixed(1) : '–'}</button>
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
            <div class="legend">
              {#each [['Awesome', 9], ['Great', 8.5], ['Good', 8], ['Regular', 7], ['Bad', 6], ['Garbage', 5]] as [l, r] (l)}
                <span><i style:background={ratingColor(r as number)}></i>{l}</span>
              {/each}
              <button class="link" onclick={() => openExternal(seriesGraphUrl(ratings!, meta!.name))}>Open in Series Graph</button>
              <span class="src">Ratings from TMDB</span>
            </div>
          {:else}
          <!-- "Staggered list" (animation hub): switching season brings its episodes in one after another. -->
          {#key season}
          <div class="episodes" class:grid={look.episodeLayout === 'grid'}>
            {#each episodes as v, n (v.id)}
              {@const rp = library.progress?.[v.id]}
              <div
                class="ep"
                style:--n={Math.min(n, 14)}
                class:dim={unreleased(v)}
                role="button"
                tabindex="0"
                onclick={() => openSources({ videoId: v.id, label: epLabel(v), episode: v })}
                onkeydown={(e) => {
                  // Only the row itself: Enter on the watched button inside it shouldn't open sources.
                  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                  e.preventDefault();
                  openSources({ videoId: v.id, label: epLabel(v), episode: v });
                }}
                oncontextmenu={(e) => epMenu(e, v)}
              >
                <div class="thumb">
                  {#if v.thumbnail}<img src={v.thumbnail} alt="" loading="lazy" use:sharpen />{/if}
                  <span class="epn">{v.episode ?? v.number ?? ''}</span>
                  {#if rp && rp.d > 0}<span class="bar"><i style:width="{Math.min(100, (rp.t / rp.d) * 100)}%"></i></span>{/if}
                  <span class="hover-play"><Icon name="play" size={16} fill /></span>
                </div>
                <div class="ep-body">
                  <div class="ep-title">
                    {#if playTarget?.videoId === v.id && library.history.some((h) => h.meta.id === meta?.id)}<span class="upnext">{resumePoint(v.id) ? 'Resume' : 'Up next'}</span>{/if}
                    {v.title ?? v.name ?? `Episode ${v.episode ?? ''}`}
                  </div>
                  <div class="ep-date">{unreleased(v) ? 'Airs ' : ''}{fmtDate(v.released)}</div>
                  {#if v.overview ?? v.description}<div class="ep-desc">{v.overview ?? v.description}</div>{/if}
                </div>
                <button
                  class="icon-btn seen"
                  class:on={isWatched(v.id)}
                  class:drawn={justSeen === v.id}
                  title={isWatched(v.id) ? 'Mark unwatched' : 'Mark watched'}
                  onclick={(e) => { e.stopPropagation(); tickSeen(v.id); }}
                >{#if justSeen === v.id}<svg class="draw" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" /></svg>{:else}<Icon name={isWatched(v.id) ? 'check' : 'eye'} size={16} />{/if}</button>
              </div>
            {/each}
          </div>
          {/key}
          {/if}
        </section>
      {/if}

      {#if look.showCast && cast.length}
        <section class="block">
          <h2>Cast</h2>
          {#if !hasEpisodes && !settings.tmdbKey && !cast.some((c) => c.photo)}
            <p class="hint">Add a free TMDB key in <a href="#/settings?tab=integrations">Settings → Integrations</a> to see the full cast with photos.</p>
          {/if}
          <div class="cast" use:dragScroll>
            {#each cast as c, i (i)}
              <svelte:element this={c.tmdbId ? 'a' : 'div'} class="person" class:clickable={!!c.tmdbId} href={c.tmdbId ? href('person', String(c.tmdbId)) : undefined}>
                <div class="face">
                  <span>{initials(c.name)}</span>
                  {#if c.photo}<img src={c.photo} alt="" loading="lazy" onerror={(e) => ((e.currentTarget as HTMLElement).style.display = 'none')} />{/if}
                </div>
                <div class="pname" title={c.name}>{c.name}</div>
                {#if c.character}<div class="role" title={c.character}>{c.character}</div>{/if}
              </svelte:element>
            {/each}
          </div>
          {#if cast.some((c) => c.photo.includes('image.tmdb.org'))}
            <p class="credit">Cast data from <button class="link" onclick={() => openExternal('https://www.themoviedb.org')}>TMDB</button></p>
          {/if}
        </section>
      {/if}

      {#if extras.collection}
        <div class="block"><PosterRow title={extras.collection.name} items={extras.collection.items} /></div>
      {/if}
      {#if extras.recommended.length}
        <div class="block"><PosterRow title="More like this" items={extras.recommended} /></div>
      {/if}

      {#if trailers.length}
        <section class="block">
          <h2>Trailers</h2>
          <div class="trailers" use:dragScroll>
            {#each trailers as t (t.id)}
              <button class="trailer" onclick={() => openTrailer(t.id, `${meta?.name ?? ''} · ${t.title}`)} title="Play trailer">
                <span class="tthumb">
                  <img src={`https://i.ytimg.com/vi/${t.id}/hqdefault.jpg`} alt="" loading="lazy" />
                  <span class="tplay"><Icon name="play" size={18} fill /></span>
                </span>
                <span class="tname">{t.title}</span>
              </button>
            {/each}
          </div>
        </section>
      {/if}

      {#if details.length}
        <section class="block">
          <h2>{hasEpisodes ? 'Series details' : 'Movie details'}</h2>
          <dl class="details">
            {#each details as [k, v] (k)}<div><dt>{k}</dt><dd>{v}</dd></div>{/each}
          </dl>
        </section>
      {/if}
    {/if}
  </div>

  {#if selected && meta}
    <Sources {meta} videoId={selected.videoId} label={selected.label} episode={selected.episode} onclose={() => (selected = null)} />
  {/if}
</div>

<style>
  .detail { position: relative; height: 100%; overflow: hidden; }
  .bg { position: absolute; inset: 0; background-size: cover; background-position: center top; pointer-events: none; }
  /* "Trailer background blooms" (animation hub): the backdrop blooms in from a slight zoom, then the
     title, facts and buttons slide in after it. */
  .bg { animation: bg-bloom 0.9s cubic-bezier(0.2, 0.9, 0.2, 1) backwards; }
  @keyframes bg-bloom { from { scale: 1.12; opacity: 0; } }
  .hero:not(.loading) .info > :global(*) { animation: hero-in 0.5s cubic-bezier(0.2, 0.9, 0.2, 1) backwards; }
  .hero:not(.loading) .info > :global(:nth-child(1)) { animation-delay: 0.15s; }
  .hero:not(.loading) .info > :global(:nth-child(2)) { animation-delay: 0.22s; }
  .hero:not(.loading) .info > :global(:nth-child(3)) { animation-delay: 0.29s; }
  .hero:not(.loading) .info > :global(:nth-child(n + 4)) { animation-delay: 0.36s; }
  @keyframes hero-in { from { translate: -40px 0; opacity: 0; } }
  :global(:root[data-motion='reduce']) .bg, :global(:root[data-motion='reduce']) .hero .info > :global(*) { animation: none; }
  .shade {
    position: absolute; inset: 0; pointer-events: none;
    background:
      linear-gradient(90deg, var(--bg) 0%, color-mix(in srgb, var(--bg) 88%, transparent) 26%, color-mix(in srgb, var(--bg) 40%, transparent) 50%, transparent 72%),
      linear-gradient(0deg, var(--bg) 0%, color-mix(in srgb, var(--bg) 60%, transparent) 30%, transparent 60%);
  }
  .scroll { position: relative; height: 100%; overflow-y: auto; padding: 18px var(--page-pad) calc(var(--dock-space, 0px) + 50px); }

  .topbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .circle {
    width: 42px; height: 42px; display: grid; place-items: center; border: 0; border-radius: 50%; cursor: pointer;
    color: var(--text); background: color-mix(in srgb, var(--bg-3) 70%, transparent); backdrop-filter: blur(8px);
    transition: background var(--dur);
  }
  .circle:hover { background: color-mix(in srgb, var(--text) 18%, transparent); }

  .hero { display: flex; gap: 32px; align-items: flex-end; min-height: max(320px, calc(52vh - 60px)); padding-bottom: 8px; }
  .hero.loading { flex-direction: column; align-items: flex-start; justify-content: flex-end; gap: 0; }
  .poster { width: 200px; aspect-ratio: 2 / 3; border-radius: var(--radius); object-fit: cover; box-shadow: 0 16px 40px rgb(0 0 0 / 0.45); flex-shrink: 0; }
  .info { max-width: 600px; min-width: 0; }
  .logo { display: block; max-width: min(440px, 100%); max-height: 150px; object-fit: contain; object-position: left bottom; margin-bottom: 18px; filter: drop-shadow(0 6px 22px rgb(0 0 0 / 0.5)); }
  h1 { font-size: 50px; margin: 0 0 14px; letter-spacing: -0.03em; line-height: 1.02; }
  .sk-logo { width: 340px; height: 110px; border-radius: 12px; margin-bottom: 16px; }
  .sk-line { width: 520px; max-width: 100%; height: 14px; border-radius: 6px; margin-top: 10px; }
  .sk-line.short { width: 300px; }

  .facts { display: flex; align-items: center; gap: 14px; font-weight: 700; font-size: 14px; }
  .cert { padding: 0 5px; border: 1.5px solid var(--text-2); border-radius: 4px; font-size: 11.5px; line-height: 17px; color: var(--text-2); }
  .trailer-btn {
    display: inline-flex; align-items: center; gap: 8px; height: 46px; padding: 0 20px; border-radius: 999px; cursor: pointer;
    border: 1px solid color-mix(in srgb, var(--text) 22%, transparent); background: color-mix(in srgb, var(--bg) 40%, transparent);
    color: var(--text); font: 700 15px var(--font); backdrop-filter: blur(10px); transition: background var(--dur), border-color var(--dur);
  }
  .trailer-btn:hover { background: color-mix(in srgb, var(--text) 12%, transparent); border-color: color-mix(in srgb, var(--text) 40%, transparent); }
  .score { display: inline-flex; align-items: center; gap: 6px; }
  .imdb { color: #f5c518; }
  .rt { color: #fa6a4a; gap: 4px; }
  .rt.rotten { color: #33d07a; }
  .mc b { min-width: 24px; height: 22px; display: grid; place-items: center; padding: 0 4px; border-radius: 4px; background: #00ce7a; color: #fff; font-size: 12.5px; font-weight: 800; }
  .mc.mid b { background: #ffbd3f; color: #222; }
  .mc.low b { background: #ff6874; }
  .tmdb { color: #01b4e4; }
  .tmdb b { background: linear-gradient(90deg, #90cea1, #01b4e4); color: #0d253f; font-size: 10.5px; font-weight: 900; padding: 1px 4px; border-radius: 3px; }
  .imdb b { background: #f5c518; color: #000; font-size: 10.5px; font-weight: 900; padding: 1px 4px; border-radius: 3px; letter-spacing: -0.01em; }
  .genres { margin-top: 6px; font-size: 13.5px; color: var(--text-2); font-weight: 600; }
  .desc { margin: 14px 0 0; font-size: 15px; line-height: 1.6; max-width: 62ch; text-shadow: 0 1px 12px color-mix(in srgb, var(--bg) 70%, transparent); }

  .actions { display: flex; align-items: center; gap: 12px; margin-top: 22px; }
  .play {
    display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-width: 300px; height: 48px; padding: 0 28px;
    border: 0; border-radius: 24px; cursor: pointer; background: #fff; color: #0b0b0d; font-size: 15.5px; font-weight: 800;
    box-shadow: 0 8px 26px rgb(0 0 0 / 0.35); transition: transform var(--dur), filter var(--dur);
  }
  :global(:root[data-light='1']) .play { background: var(--text); color: var(--bg); }
  .play:hover { transform: scale(1.02); filter: brightness(0.94); }
  .play:active { transform: scale(0.99); }
  .more-wrap { position: relative; }
  .more { width: 48px; height: 48px; }
  .menu {
    position: absolute; top: 56px; left: 0; z-index: 10; min-width: 220px; padding: 6px; border-radius: 12px;
    background: var(--bg-2); border: 1px solid var(--line); box-shadow: 0 16px 40px rgb(0 0 0 / 0.45);
  }
  .menu button {
    display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border: 0; border-radius: 8px;
    background: none; cursor: pointer; font-size: 13.5px; text-align: left;
  }
  .menu button:hover { background: var(--bg-3); }
  .saved { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: var(--text-2); }

  .block { margin-top: 34px; }
  h2 { font-size: 20px; font-weight: 800; margin: 0 0 14px; letter-spacing: -0.01em; }
  .block-head { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
  .block-head h2 { margin: 0; }
  .season { width: auto; height: 34px; border-radius: 17px; padding-left: 14px; font-weight: 700; }

  /* Cast */
  .cast { display: flex; gap: 18px; overflow-x: auto; padding: 2px 2px 8px; scrollbar-width: none; }
  .cast::-webkit-scrollbar { display: none; }
  .person { width: 92px; flex-shrink: 0; text-align: center; color: inherit; text-decoration: none; }
  .person.clickable { cursor: pointer; }
  .person.clickable:hover .pname { color: var(--accent); }
  .person.clickable:hover .face { box-shadow: 0 0 0 2px var(--accent); }
  .face {
    position: relative; width: 84px; height: 84px; margin: 0 auto 8px; border-radius: 50%; overflow: hidden;
    background: color-mix(in srgb, var(--accent) 22%, var(--bg-3)); display: grid; place-items: center;
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--text) 12%, transparent);
  }
  .face span { font-weight: 800; font-size: 22px; color: var(--text-2); }
  .face img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .hint { margin: -6px 0 12px; font-size: 12.5px; color: var(--text-3); }
  .hint a { color: var(--accent); }
  /* Episodes: list / ratings switch and heatmap */
  .viewtabs { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: color-mix(in srgb, var(--text) 8%, transparent); }
  .viewtabs button {
    display: flex; align-items: center; gap: 6px; border: 0; background: none; color: var(--text-2); padding: 5px 11px; border-radius: 8px;
    font: 600 12.5px var(--font); cursor: pointer;
  }
  .viewtabs button.on { background: var(--accent); color: var(--on-accent); }
  .heat-wrap { overflow-x: auto; padding-bottom: 6px; scrollbar-width: thin; }
  .heat { border-collapse: separate; border-spacing: 4px; }
  .heat th { font-size: 11.5px; font-weight: 700; color: var(--text-2); padding: 0 4px; text-align: center; }
  .heat tbody th { text-align: right; }
  .heat td { padding: 0; }
  .cell {
    width: 46px; height: 30px; border: 0; border-radius: 6px; color: #fff; font: 700 12.5px var(--font); cursor: pointer;
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.35); transition: transform 120ms, box-shadow 120ms;
  }
  .cell:hover { transform: scale(1.08); box-shadow: 0 0 0 2px var(--text); }
  .legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin-top: 10px; font-size: 12px; color: var(--text-2); }
  .legend span { display: flex; align-items: center; gap: 6px; }
  .legend i { width: 12px; height: 12px; border-radius: 3px; }
  .legend .link { border: 0; background: none; padding: 0; color: var(--accent); font: 600 12px var(--font); cursor: pointer; }
  .legend .src { margin-left: auto; color: var(--text-3); font-size: 11.5px; }
  .credit { margin: 4px 0 0; font-size: 11.5px; color: var(--text-3); }
  .credit .link { padding: 0; border: 0; background: none; font: inherit; color: var(--text-2); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
  .credit .link:hover { color: var(--accent); }
  .pname { font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .role { font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  /* Trailers */
  .trailers { display: flex; gap: 14px; overflow-x: auto; padding: 2px 2px 8px; scrollbar-width: none; }
  .trailers::-webkit-scrollbar { display: none; }
  .trailer { flex-shrink: 0; width: 230px; border: 0; background: none; padding: 0; text-align: left; cursor: pointer; }
  .tthumb { position: relative; display: block; aspect-ratio: 16 / 9; border-radius: var(--radius); overflow: hidden; background: var(--bg-3); }
  .tthumb img { width: 100%; height: 100%; object-fit: cover; transition: transform var(--dur) var(--ease); }
  .trailer:hover .tthumb img { transform: scale(1.04); }
  .tplay {
    position: absolute; left: 50%; top: 50%; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%;
    display: grid; place-items: center; background: rgb(0 0 0 / 0.55); color: #fff; opacity: 0; transition: opacity var(--dur);
  }
  .trailer:hover .tplay { opacity: 1; }
  .tname { display: block; margin-top: 8px; font-size: 13.5px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  /* Episodes */
  .episodes { display: flex; flex-direction: column; gap: 6px; max-width: 900px; }
  .ep {
    display: flex; gap: 16px; align-items: center; padding: 10px; border-radius: calc(var(--radius) + 2px); cursor: pointer;
    background: color-mix(in srgb, var(--bg-2) 70%, transparent); border: 1px solid transparent;
    transition: background var(--dur), border-color var(--dur);
  }
  .ep:hover, .ep:focus-visible { background: color-mix(in srgb, var(--bg-3) 85%, transparent); border-color: color-mix(in srgb, var(--accent) 50%, transparent); outline: none; }
  .ep.dim { opacity: 0.55; }
  .thumb { position: relative; width: 190px; aspect-ratio: 16 / 9; border-radius: var(--radius); overflow: hidden; background: var(--bg-3); flex-shrink: 0; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; }
  .epn { position: absolute; left: 8px; bottom: 6px; font-weight: 900; font-size: 22px; color: #fff; text-shadow: 0 2px 8px rgb(0 0 0 / 0.8); }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: rgb(255 255 255 / 0.25); }
  .bar i { display: block; height: 100%; background: var(--accent); }
  .hover-play {
    position: absolute; inset: 0; display: grid; place-items: center; color: #fff; background: rgb(0 0 0 / 0.35);
    opacity: 0; transition: opacity var(--dur);
  }
  .ep:hover .hover-play { opacity: 1; }
  .ep-body { flex: 1; min-width: 0; }
  .ep-title { font-weight: 700; font-size: 15px; }
  .upnext {
    display: inline-block; margin-right: 6px; padding: 1px 6px; border-radius: 5px; vertical-align: 1px;
    font-size: 10px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; background: var(--accent); color: var(--on-accent);
  }
  .season-mark { margin-left: auto; }
  .ep { animation: ep-in 0.45s cubic-bezier(0.2, 0.9, 0.3, 1) backwards; animation-delay: calc(var(--n) * 40ms); }
  @keyframes ep-in { from { opacity: 0; transform: translateY(14px); } }
  .rise .w { display: inline-block; white-space: nowrap; }
  .rise .w span { display: inline-block; animation: letter-rise 0.6s cubic-bezier(0.2, 1.3, 0.4, 1) backwards; animation-delay: calc(var(--k) * 28ms); }
  @keyframes letter-rise { from { opacity: 0; transform: translateY(0.5em) rotate(6deg); } }
  /* "Text shine" (animation hub): the Up next / Resume badge has a light sweep across it now and then. */
  .upnext { position: relative; overflow: hidden; }
  .upnext::after {
    content: ''; position: absolute; inset: 0; background: linear-gradient(105deg, transparent 30%, rgb(255 255 255 / 0.55) 50%, transparent 70%);
    transform: translateX(-120%); animation: badge-shine 3.2s ease-in-out 0.6s infinite;
  }
  @keyframes badge-shine { 0% { transform: translateX(-120%); } 30%, 100% { transform: translateX(120%); } }
  .play { position: relative; }
  .play::before {
    content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 2px; pointer-events: none; opacity: 0;
    background: conic-gradient(from var(--trace), transparent 0 62%, var(--accent) 80%, transparent 96%);
    mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
    transition: opacity 0.25s;
  }
  .play:hover::before { opacity: 1; animation: trace-run 1.6s linear infinite; }
  @keyframes trace-run { to { --trace: 360deg; } }
  :global(:root[data-motion='reduce']) .ep, :global(:root[data-motion='reduce']) .rise .w span, :global(:root[data-motion='reduce']) .upnext::after, :global(:root[data-motion='reduce']) .play:hover::before { animation: none; }
  :global(:root[data-motion='reduce']) .upnext::after { display: none; }
  .ep-date { font-size: 12.5px; color: var(--text-3); margin-top: 1px; }
  .ep-desc { font-size: 13px; color: var(--text-2); margin-top: 5px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .seen.on { color: var(--ok); }
  .seen { position: relative; }
  .seen.drawn { animation: seen-bump 0.45s 0.3s cubic-bezier(0.3, 1.8, 0.5, 1) both; }
  .seen.drawn::after {
    content: ''; position: absolute; inset: 4px; border-radius: 50%; border: 2px solid var(--ok);
    pointer-events: none; animation: seen-ring 0.6s 0.25s ease-out both;
  }
  .draw path { fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1 2; animation: seen-draw 0.35s ease-out both; }
  @keyframes seen-draw { from { stroke-dashoffset: 1.05; } to { stroke-dashoffset: 0; } }
  @keyframes seen-bump { 40% { transform: scale(1.2); } }
  @keyframes seen-ring { from { opacity: 0.9; transform: scale(0.6); } to { opacity: 0; transform: scale(1.6); } }
  :global(:root[data-motion='reduce']) .seen.drawn, :global(:root[data-motion='reduce']) .seen.drawn::after, :global(:root[data-motion='reduce']) .draw path { animation: none; }
  :global(:root[data-motion='reduce']) .seen.drawn::after { display: none; }
  .episodes.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); max-width: none; gap: 12px; }
  .episodes.grid .ep { flex-direction: column; align-items: stretch; position: relative; }
  .episodes.grid .thumb { width: 100%; }
  .episodes.grid .seen { position: absolute; top: 16px; right: 16px; background: rgb(0 0 0 / 0.6); color: #fff; }

  /* Details */
  .details { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px 28px; margin: 0; max-width: 1000px; }
  .details dt { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-3); font-weight: 700; }
  .details dd { margin: 4px 0 0; font-size: 14px; line-height: 1.5; }

  .empty { padding: 80px 20px; text-align: center; color: var(--text-2); }
  @media (max-width: 900px) {
    .poster { display: none; }
    .play { min-width: 0; flex: 1; }
  }
</style>
