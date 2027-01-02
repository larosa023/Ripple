// "Surprise me": picks something random to watch from your library or any catalog, with filters
// (movies or shows, genre, years, rating, length, only things you haven't watched).
import { catalogExtras, getCatalog, getMeta } from './stremio/client';
import type { MetaDetail, MetaPreview, Video } from './stremio/types';
import { boardCatalogs } from './home';
import { addons, enabledAddons } from './stores/addons.svelte';
import { isWatched, library } from './stores/library.svelte';
import { settings, type SurpriseFilters } from './stores/settings.svelte';
import { airDate } from './dates';
import { epLabel, pickStream, playStream, playVideo } from './watch';
import { dismiss, toast } from './stores/toast.svelte';

export const GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller', 'War', 'Western'];

export interface SurprisePick {
  meta: MetaDetail;
  /** For shows: the episode that would play. */
  episode: Video | null;
}

export const surprise: {
  open: boolean;
  rolling: boolean;
  pick: SurprisePick | null;
  /** Posters for the spinning reel while it picks. */
  reel: MetaPreview[];
  error: string;
  /** How many titles pass the filters. */
  pool: number | null;
  /** True once `pool` was counted against full details (library), not just previews. */
  poolExact: boolean;
  /** Library only: how many titles fit each genre (with the other filters applied). */
  genreCounts: Record<string, number> | null;
  /** Why nothing fits, when it's down to one filter: 'genre' or 'unwatched'. */
  blocker: '' | 'genre' | 'unwatched';
} = $state({ open: false, rolling: false, pick: null, reel: [], error: '', pool: null, poolExact: false, genreCounts: null, blocker: '' });

/** Catalogs Surprise me can pick from (movies and shows). */
export function surpriseCatalogs() {
  return boardCatalogs(addons.list, settings.hideAdultAddons).filter((b) => b.catalog.type === 'movie' || b.catalog.type === 'series');
}

/** Genres the chosen source can filter by. */
export function sourceGenres(f: SurpriseFilters): string[] {
  if (f.source === 'library') {
    // Only the genres your library actually has, once they're known (plus the one picked now).
    const c = surprise.genreCounts;
    if (!c) return GENRES;
    const have = Object.keys(c).filter((g) => c[g] > 0).sort((a, b) => a.localeCompare(b));
    return f.genre && !have.some((g) => sameGenre(g, f.genre)) ? [f.genre, ...have] : have;
  }
  const c = surpriseCatalogs().find((b) => b.key === f.source);
  const g = c ? catalogExtras(c.catalog).find((e) => e.name === 'genre') : undefined;
  return g?.options?.length ? g.options : GENRES;
}

const yearOf = (m: MetaPreview & { year?: string | number; released?: string }) => {
  const y = String(m.year ?? m.releaseInfo ?? m.released ?? '').match(/\d{4}/);
  return y ? Number(y[0]) : 0;
};
const ratingOf = (m: MetaPreview) => Number.parseFloat(m.imdbRating ?? '') || 0;
function minutesOf(m: MetaDetail): number {
  const r = String(m.runtime ?? '');
  const h = /(\d+)\s*h/i.exec(r);
  const min = /(\d+)\s*m/i.exec(r);
  if (h || min) return (h ? Number(h[1]) * 60 : 0) + (min ? Number(min[1]) : 0);
  return Number.parseInt(r, 10) || 0;
}
/** Genres from any of the shapes addons use: `genres`, the older `genre`, or Genre links. */
function genresOf(m: MetaPreview): string[] {
  const x = m as MetaPreview & { genre?: unknown; links?: { name: string; category: string }[] };
  const out = [...(m.genres ?? [])];
  if (Array.isArray(x.genre)) out.push(...x.genre.filter((g): g is string => typeof g === 'string'));
  for (const l of x.links ?? []) if (/genre/i.test(l.category ?? '') && l.name) out.push(l.name);
  return out;
}
const sameGenre = (a: string, b: string) => a.toLowerCase().replace(/[^a-z]/g, '') === b.toLowerCase().replace(/[^a-z]/g, '');

/** Filters that previews can be checked against (details fill in the rest). */
function quickOk(m: MetaPreview, f: SurpriseFilters): boolean {
  if (m.type !== 'movie' && m.type !== 'series') return false;
  if (f.type && m.type !== f.type) return false;
  const y = yearOf(m);
  if (y && f.yearFrom && y < f.yearFrom) return false;
  if (y && f.yearTo && y > f.yearTo) return false;
  const r = ratingOf(m);
  if (r && f.minRating && r < f.minRating) return false;
  const genres = genresOf(m);
  if (f.genre && genres.length && !genres.some((g) => sameGenre(g, f.genre))) return false;
  if (f.unwatched && m.type === 'movie' && isWatched(m.id)) return false;
  return true;
}

const released = (v: Video) => !v.released || airDate(v.released) <= new Date();
const order = (a: Video, b: Video) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0);

/** Filters that need the full details: genre, years, rating and length when the preview lacked them. */
function fullOk(m: MetaDetail, f: SurpriseFilters): boolean {
  if (!quickOk(m, f)) return false;
  const y = yearOf(m);
  if ((f.yearFrom || f.yearTo) && !y) return false;
  if (f.minRating && ratingOf(m) < f.minRating) return false;
  if (f.genre && !genresOf(m).some((g) => sameGenre(g, f.genre))) return false;
  if (f.maxRuntime && m.type === 'movie') {
    const mins = minutesOf(m);
    if (mins && mins > f.maxRuntime) return false;
  }
  return true;
}

/** The episode a show would start at: the next one you haven't seen, or any one at random. */
function episodeFor(m: MetaDetail, f: SurpriseFilters): Video | null | undefined {
  const eps = (m.videos ?? []).filter((v) => (v.season ?? 0) > 0 && released(v)).sort(order);
  if (!eps.length) return undefined;
  if (f.randomEpisode) {
    const pool = f.unwatched ? eps.filter((v) => !isWatched(v.id)) : eps;
    return (pool.length ? pool : eps)[Math.floor(Math.random() * (pool.length || eps.length))];
  }
  const next = eps.find((v) => !isWatched(v.id));
  if (!next) return f.unwatched ? undefined : eps[0]; // finished: skip it when only unwatched are wanted
  return next;
}

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function candidates(f: SurpriseFilters): Promise<MetaPreview[]> {
  if (f.source === 'library') {
    const seen = new Set<string>();
    return [...library.saved.map((i) => i.meta), ...library.history.map((h) => h.meta)].filter((m) => !seen.has(m.id) && !!seen.add(m.id));
  }
  const c = surpriseCatalogs().find((b) => b.key === f.source);
  if (!c) throw new Error('That catalog is no longer installed. Pick another source.');
  const extras = catalogExtras(c.catalog);
  const genreExtra = extras.find((e) => e.name === 'genre');
  const canSkip = extras.some((e) => e.name === 'skip');
  const genre = f.genre && genreExtra?.options?.some((g) => g === f.genre) ? f.genre : genreExtra?.isRequired ? genreExtra.options?.[0] : undefined;
  // A few pages, so the pick isn't always from the top of the list.
  const pages = canSkip ? [0, 100, 200] : [0];
  const lists = await Promise.all(pages.map((skip) => getCatalog(c.addon, c.catalog.type, c.catalog.id, { genre, skip: skip || undefined }).catch(() => [] as MetaPreview[])));
  const seen = new Set<string>();
  return lists.flat().filter((m) => !seen.has(m.id) && !!seen.add(m.id));
}

/** Does this title really fit, once its full details are loaded? */
async function fits(m: MetaPreview, f: SurpriseFilters, addonsNow = enabledAddons()): Promise<SurprisePick | null> {
  const meta = await getMeta(addonsNow, m.type, m.id).catch(() => null);
  if (!meta || !fullOk({ ...m, ...meta, type: meta.type || m.type }, f)) return null;
  if (meta.type === 'series' || m.type === 'series') {
    const ep = episodeFor(meta, f);
    return ep === undefined ? null : { meta, episode: ep };
  }
  return { meta, episode: null };
}

/** Filters that previews alone can't settle. */
const needsDetails = (f: SurpriseFilters) => !!(f.genre || f.maxRuntime || f.yearFrom || f.yearTo || f.minRating || (f.unwatched && f.type !== 'movie'));

let countToken = 0;
/**
 * How many titles fit, for the count under the button. Your library is small, so its titles are
 * checked against their full details: the count matches what a roll can actually pick, the genre
 * list shows only genres you have, and when nothing fits it can say which filter is the reason.
 */
export async function countPool(): Promise<void> {
  const f = $state.snapshot(settings.surprise) as SurpriseFilters;
  const token = ++countToken;
  try {
    const all = await candidates(f);
    const list = all.filter((m) => quickOk(m, f));
    if (token !== countToken) return;
    surprise.pool = list.length;
    surprise.poolExact = !needsDetails(f);
    surprise.blocker = '';
    if (f.source !== 'library') {
      surprise.genreCounts = null;
      return;
    }
    // Check everything the other filters could let through, so genres can be counted too.
    const noGenre = { ...f, genre: '' };
    const noUnwatched = { ...f, unwatched: false };
    const wide = all.filter((m) => quickOk(m, noGenre) || quickOk(m, noUnwatched)).slice(0, LIBRARY_CHECK);
    const addonsNow = enabledAddons();
    const counts: Record<string, number> = {};
    let n = 0;
    let unknown = 0;
    let withoutGenre = 0;
    let withoutUnwatched = 0;
    let i = 0;
    const worker = async () => {
      while (i < wide.length && token === countToken) {
        const m = wide[i++];
        const meta = await getMeta(addonsNow, m.type, m.id).catch(() => null);
        if (!meta) {
          // Couldn't load its details: count it if the preview fits, rather than hide it.
          if (quickOk(m, f)) unknown++;
          continue;
        }
        const full = { ...m, ...meta, type: meta.type || m.type };
        const ok = (g: SurpriseFilters) => fullOk(full, g) && (full.type !== 'series' || episodeFor(meta, g) !== undefined);
        if (ok(noGenre)) {
          withoutGenre++;
          const seen = new Set<string>();
          for (const g of genresOf(full)) {
            const name = GENRES.find((x) => sameGenre(x, g)) ?? g;
            if (!seen.has(name)) seen.add(name) && (counts[name] = (counts[name] ?? 0) + 1);
          }
        }
        if (ok(f)) n++;
        else if (f.unwatched && ok(noUnwatched)) withoutUnwatched++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (token !== countToken) return;
    surprise.genreCounts = counts;
    surprise.pool = n + unknown;
    surprise.poolExact = !unknown;
    if (!surprise.pool) surprise.blocker = withoutUnwatched ? 'unwatched' : f.genre && withoutGenre ? 'genre' : '';
  } catch {
    if (token === countToken) surprise.pool = null;
  }
}
/** How many library titles are checked in full (everything, for any normal library). */
const LIBRARY_CHECK = 150;

let rollToken = 0;

/** Picks something that fits. Set `play` to start it straight away. */
export async function roll(play = settings.surprise.autoplay): Promise<SurprisePick | null> {
  const f = $state.snapshot(settings.surprise) as SurpriseFilters;
  const token = ++rollToken;
  surprise.rolling = true;
  surprise.error = '';
  surprise.pick = null;
  const started = Date.now();
  try {
    const list = await candidates(f);
    const pool = shuffle(list.filter((m) => quickOk(m, f) && m.id !== lastPick));
    if (surprise.pool == null) surprise.pool = pool.length + (list.some((m) => m.id === lastPick) ? 1 : 0);
    surprise.reel = shuffle(list.filter((m) => m.poster)).slice(0, 14);
    if (!pool.length && !list.some((m) => m.id === lastPick && quickOk(m, f))) {
      surprise.error = list.length ? 'Nothing fits those filters. Try loosening one.' : f.source === 'library' ? 'Your library is empty. Save some titles, or pick a catalog as the source.' : 'That catalog came back empty.';
      return null;
    }
    const addonsNow = enabledAddons();
    let found: SurprisePick | null = null;
    // The library is small, so every title gets a look; catalogs are big, so a handful is plenty.
    let tries = pool.slice(0, f.source === 'library' ? LIBRARY_CHECK : 14);
    for (const m of tries) {
      if (token !== rollToken) return null;
      found = await fits(m, f, addonsNow);
      if (found) break;
    }
    // The only title that fits is the one picked last time: pick it again rather than say nothing fits.
    if (!found && lastPick) {
      const last = list.find((m) => m.id === lastPick && quickOk(m, f));
      if (last) found = await fits(last, f, addonsNow);
    }
    if (!found) {
      surprise.pool = 0;
      surprise.poolExact = true;
      surprise.error = 'Nothing fits those filters. Try loosening one.';
      return null;
    }
    // Let the reel spin for a moment, so the pick lands instead of popping in.
    const wait = Math.max(0, 1400 - (Date.now() - started));
    if (!play) await new Promise((r) => setTimeout(r, wait));
    if (token !== rollToken) return null;
    lastPick = found.meta.id;
    surprise.pick = found;
    if (play) await playPick(found);
    return found;
  } catch (e) {
    surprise.error = String((e as Error)?.message ?? e);
    return null;
  } finally {
    if (token === rollToken) surprise.rolling = false;
  }
}
let lastPick = '';

export async function playPick(p: SurprisePick) {
  surprise.open = false;
  if (p.episode) return playVideo(p.meta, p.episode);
  const t = toast(`Finding a source for ${p.meta.name}…`, 'info', 20000);
  try {
    const s = await pickStream(p.meta, p.meta.id, null);
    if (!s) {
      toast(`Couldn't find a source for ${p.meta.name}. Open its page to pick one.`, 'error', 7000);
      return;
    }
    await playStream(s, { meta: p.meta, videoId: p.meta.id, label: '' });
  } catch (e) {
    toast(String((e as Error)?.message ?? e), 'error', 6000);
  } finally {
    dismiss(t);
  }
}

export const pickLabel = (p: SurprisePick) => (p.episode ? epLabel(p.episode) : '');

export function openSurprise() {
  surprise.open = true;
  surprise.error = '';
  void countPool();
}
