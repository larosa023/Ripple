// Your Letterboxd watchlist as a Home row. Letterboxd has no public API, so this reads your
// public watchlist page (28 films a page), then finds each film's IMDb id on its Letterboxd page
// (cached, so each film is looked up once) to open it in Ripple. Read-only: nothing is sent back.
import { getJson, getText } from './stremio/http';
import { load, save } from './stores/persist';
import { library } from './stores/library.svelte';
import { settings } from './stores/settings.svelte';
import type { MetaPreview } from './stremio/types';

export interface WatchFilm {
  slug: string;
  name: string;
  year: string;
}

interface Saved {
  user: string;
  at: number;
  films: WatchFilm[];
  total: number | null;
}

export const lbWatchlist: { films: WatchFilm[]; total: number | null; loading: boolean; error: string; ids: Record<string, string> } = $state({
  films: [],
  total: null,
  loading: false,
  error: '',
  ids: {},
});

const PAGES = 3; // up to 84 films per refresh
const FRESH_MS = 3 * 3600_000;

/** Films on one watchlist page, the watchlist's size if shown, and whether there's a next page. */
export function parseWatchlistPage(html: string): { films: WatchFilm[]; total: number | null; next: boolean } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const seen = new Set<string>();
  const films: WatchFilm[] = [];
  const els = doc.querySelectorAll<HTMLElement>('[data-item-slug], [data-film-slug], [data-target-link^="/film/"], [data-item-link^="/film/"]');
  for (const el of els) {
    const link = el.dataset.targetLink ?? el.dataset.itemLink ?? '';
    const slug = el.dataset.itemSlug || el.dataset.filmSlug || /^\/film\/([^/]+)\//.exec(link)?.[1] || '';
    if (!slug || seen.has(slug)) continue;
    const raw = (el.dataset.itemName || el.dataset.itemFullDisplayName || el.dataset.filmName || el.querySelector('img')?.getAttribute('alt') || '').trim();
    if (!raw) continue;
    seen.add(slug);
    const m = /^(.*?)\s*\((\d{4})\)\s*$/.exec(raw);
    films.push({ slug, name: m ? m[1] : raw, year: m ? m[2] : (el.dataset.filmReleaseYear ?? '') });
  }
  const countEl = doc.querySelector<HTMLElement>('.s-watchlist-content[data-num-entries]');
  const countText = doc.querySelector('.js-watchlist-count')?.textContent ?? '';
  const total = countEl ? Number(countEl.dataset.numEntries) : parseInt(countText.replace(/,/g, ''), 10);
  return { films, total: Number.isFinite(total) ? total : null, next: !!doc.querySelector('a.next') };
}

const user = () => settings.letterboxdUser.trim();
const pageUrl = (u: string, n: number) => `https://letterboxd.com/${encodeURIComponent(u)}/watchlist/${n > 1 ? `page/${n}/` : ''}`;

/** IMDb id of a Letterboxd film: from its page, else by title and year in Cinemeta. '' if none. */
async function imdbOf(f: WatchFilm): Promise<string> {
  try {
    const html = await getText(`https://letterboxd.com/film/${encodeURIComponent(f.slug)}/`, 12000);
    const id = /imdb\.com\/title\/(tt\d+)/.exec(html)?.[1];
    if (id) return id;
  } catch {
    /* fall back to a title search */
  }
  try {
    const r = await getJson<{ metas?: { id: string; name: string; releaseInfo?: string }[] }>(
      `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(f.name)}.json`,
      10000,
    );
    const metas = (r.metas ?? []).filter((m) => m.id.startsWith('tt'));
    const hit = metas.find((m) => String(m.releaseInfo ?? '').startsWith(f.year)) ?? (f.year ? undefined : metas[0]);
    return hit?.id ?? '';
  } catch {
    return '';
  }
}

let idsLoaded = false;
function loadIds() {
  if (idsLoaded) return;
  idsLoaded = true;
  lbWatchlist.ids = load<Record<string, string>>('lbImdb', {});
}

/** Looks up IMDb ids for the first `want` unresolved films, a few at a time. One run at a time. */
let resolving: Promise<void> | null = null;
function resolveIds(films: WatchFilm[], want: number): Promise<void> {
  resolving ??= runResolve(films, want).finally(() => (resolving = null));
  return resolving;
}
async function runResolve(films: WatchFilm[], want: number) {
  loadIds();
  const todo = films.filter((f) => !(f.slug in lbWatchlist.ids)).slice(0, want);
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const f = todo[i++];
      const id = await imdbOf(f);
      lbWatchlist.ids = { ...lbWatchlist.ids, [f.slug]: id };
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, todo.length) }, worker));
  save('lbImdb', $state.snapshot(lbWatchlist.ids));
}

let shownAt = 0;

/** Reads the watchlist (using the saved copy if it's recent, unless `force`). */
export async function refreshWatchlist(force = false) {
  const u = user();
  if (!u) {
    lbWatchlist.films = [];
    lbWatchlist.error = '';
    return;
  }
  const saved = load<Saved | null>('lbWatchlist', null);
  if (saved && saved.user.toLowerCase() === u.toLowerCase()) {
    // Only swap the list in when it's a different save, so the row on screen isn't rebuilt.
    if (shownAt !== saved.at) {
      shownAt = saved.at;
      lbWatchlist.films = saved.films;
      lbWatchlist.total = saved.total;
    }
    if (!force && Date.now() - saved.at < FRESH_MS) {
      void resolveIds(saved.films, 40);
      return;
    }
  } else {
    shownAt = 0;
    lbWatchlist.films = [];
    lbWatchlist.total = null;
  }
  if (lbWatchlist.loading) return;
  lbWatchlist.loading = true;
  lbWatchlist.error = '';
  try {
    const films: WatchFilm[] = [];
    let total: number | null = null;
    for (let n = 1; n <= PAGES; n++) {
      let html: string;
      try {
        html = await getText(pageUrl(u, n), 15000);
      } catch (e) {
        if (n === 1) throw e;
        break;
      }
      const page = parseWatchlistPage(html);
      if (n === 1) total = page.total;
      for (const f of page.films) if (!films.some((x) => x.slug === f.slug)) films.push(f);
      if (!page.next || !page.films.length) break;
    }
    if (!films.length && total !== 0) throw new Error('empty');
    const at = Date.now();
    shownAt = at;
    lbWatchlist.films = films;
    lbWatchlist.total = total ?? films.length;
    save('lbWatchlist', { user: u, at, films, total: lbWatchlist.total } satisfies Saved);
    await resolveIds(films, 40);
  } catch {
    lbWatchlist.error = "Couldn't read that Letterboxd watchlist. Check the username, and that the watchlist is public.";
  } finally {
    lbWatchlist.loading = false;
  }
}

/** The watchlist as poster cards, minus films you've already watched in Ripple. */
export function watchlistItems(limit = 30): MetaPreview[] {
  const watched = new Set(library.watched);
  const out: MetaPreview[] = [];
  const shown = new Set<string>();
  for (const f of lbWatchlist.films) {
    // Stop at the first film still being looked up, so cards only ever get added at the end of the
    // row and nothing already on screen shifts along.
    if (!(f.slug in lbWatchlist.ids)) break;
    const id = lbWatchlist.ids[f.slug];
    if (!id || watched.has(id) || shown.has(id)) continue;
    shown.add(id);
    out.push({ id, type: 'movie', name: f.name, poster: `https://images.metahub.space/poster/medium/${id}/img`, releaseInfo: f.year });
    if (out.length >= limit) break;
  }
  return out;
}

export const watchlistUrl = () => `https://letterboxd.com/${encodeURIComponent(user())}/watchlist/`;
