// OpenSubtitles.com: finds subtitles when none of your addons have them, and lets you search it
// from the player. Needs a free API key (Settings → Integrations). Searching is free; each
// subtitle you load counts as a download (5 a day without an account, 20 when signed in).
import { untrack } from 'svelte';
import { getJson, HttpError } from './stremio/http';
import { baseLang, langName, sameLang } from './lang';
import { mpv, playback, trackLang } from './stores/playback.svelte';
import { settings } from './stores/settings.svelte';
import { shows } from './stores/shows.svelte';
import { toast } from './stores/toast.svelte';
import type { SubInfo } from './player';

const API = 'https://api.opensubtitles.com/api/v1';
const UA = 'Ripple v1.14.0';

/** ISO 639-2 codes (what Ripple's settings use) → the codes OpenSubtitles uses. */
const OS_LANG: Record<string, string> = {
  eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', por: 'pt-pt', pob: 'pt-br', rus: 'ru', jpn: 'ja', kor: 'ko',
  chi: 'zh-cn', zho: 'zh-cn', ara: 'ar', hin: 'hi', tur: 'tr', pol: 'pl', dut: 'nl', nld: 'nl', swe: 'sv', nor: 'no', nob: 'no', dan: 'da',
  fin: 'fi', cze: 'cs', ces: 'cs', gre: 'el', ell: 'el', heb: 'he', hun: 'hu', rum: 'ro', ron: 'ro', tha: 'th', vie: 'vi', ind: 'id',
  ukr: 'uk', bul: 'bg', hrv: 'hr', srp: 'sr', slo: 'sk', slk: 'sk', slv: 'sl', may: 'ms', msa: 'ms', per: 'fa', fas: 'fa', cat: 'ca',
  est: 'et', lav: 'lv', lit: 'lt', ice: 'is', isl: 'is', ben: 'bn', tam: 'ta', tel: 'te', urd: 'ur', baq: 'eu', eus: 'eu', glg: 'gl',
  mac: 'mk', mkd: 'mk', alb: 'sq', sqi: 'sq', bos: 'bs', geo: 'ka', kat: 'ka', arm: 'hy', hye: 'hy', mal: 'ml', kan: 'kn', mar: 'mr',
  tgl: 'tl', fil: 'tl', khm: 'km', mon: 'mn', nep: 'ne', sin: 'si', swa: 'sw', afr: 'af', wel: 'cy', cym: 'cy', gle: 'ga', lao: 'lo',
  bur: 'my', mya: 'my', kaz: 'kk', uzb: 'uz', aze: 'az', bel: 'be', epo: 'eo',
};

export function osLang(code: string): string {
  const c = code.trim().toLowerCase().replace('_', '-');
  if (!c) return '';
  if (c === 'pt-br' || c === 'pb') return 'pt-br';
  if (c === 'pt') return 'pt-pt';
  if (c === 'zh' || c === 'zh-hans') return 'zh-cn';
  if (c === 'zh-hant') return 'zh-tw';
  if (OS_LANG[c]) return OS_LANG[c];
  return /^[a-z]{2}(-[a-z]{2})?$/.test(c) ? c : '';
}

/** Your subtitle languages from Settings, as OpenSubtitles codes. */
export function preferredOsLangs(): string[] {
  return [...new Set(settings.subtitleLangs.split(',').map(osLang).filter(Boolean))];
}

export const hasOpenSubs = () => !!settings.opensubsKey.trim();

function headers(withAuth = true): Record<string, string> {
  const h: Record<string, string> = { 'Api-Key': settings.opensubsKey.trim(), 'User-Agent': UA, Accept: 'application/json' };
  if (withAuth && settings.opensubsToken) h.Authorization = `Bearer ${settings.opensubsToken}`;
  return h;
}

export async function testOpenSubsKey(key: string): Promise<boolean> {
  try {
    await getJson(`${API}/infos/formats`, 10000, { headers: { 'Api-Key': key.trim(), 'User-Agent': UA } });
    return true;
  } catch {
    return false;
  }
}

/** Signs in and keeps only the session token (never the password). */
export async function openSubsLogin(username: string, password: string): Promise<{ allowed: number }> {
  try {
    const r = await getJson<{ token: string; user?: { allowed_downloads?: number } }>(`${API}/login`, 15000, {
      method: 'POST',
      headers: { ...headers(false), 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    settings.opensubsToken = r.token;
    settings.opensubsUser = username;
    return { allowed: r.user?.allowed_downloads ?? 20 };
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) throw new Error("OpenSubtitles didn't accept that username and password.");
    throw new Error("Couldn't reach OpenSubtitles. Check the API key above and try again.");
  }
}

export function openSubsLogout() {
  settings.opensubsToken = '';
  settings.opensubsUser = '';
}

export interface OsSub {
  fileId: number;
  lang: string;
  release: string;
  downloads: number;
  hearingImpaired: boolean;
  /** Machine or AI translated. */
  machine: boolean;
  trusted: boolean;
  /** The release name matches the file that's playing. */
  matches: boolean;
}

interface OsItem {
  attributes: {
    language?: string;
    release?: string;
    download_count?: number;
    hearing_impaired?: boolean;
    machine_translated?: boolean;
    ai_translated?: boolean;
    from_trusted?: boolean;
    moviehash_match?: boolean;
    files?: { file_id: number; file_name?: string }[];
  };
}

/** "tt0944947:3:9" → the IMDb numbers and episode; null when the id isn't an IMDb one. */
function parseId(videoId: string): { imdb: number; season?: number; episode?: number } | null {
  const m = /^tt(\d+)(?::(\d+):(\d+))?$/.exec(videoId);
  if (!m) return null;
  return { imdb: Number(m[1]), season: m[2] ? Number(m[2]) : undefined, episode: m[3] ? Number(m[3]) : undefined };
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

/** Overlap between a subtitle's release name and the file playing (0..1). */
function closeness(release: string, file: string): number {
  if (!release || !file) return 0;
  const a = new Set(words(release));
  const b = words(file);
  if (!b.length) return 0;
  return b.filter((w) => a.has(w)).length / b.length;
}

const cache = new Map<string, Promise<OsSub[]>>();

/** Subtitles for a movie or episode, best first. `file` is the release's file name, if known. */
export function searchOpenSubs(videoId: string, langs: string[], file = ''): Promise<OsSub[]> {
  const id = parseId(videoId);
  if (!hasOpenSubs() || (!id && !file) || !langs.length) return Promise.resolve([]);
  const params = new URLSearchParams();
  // OpenSubtitles asks for parameters in alphabetical order, lower case, for its cache.
  const add: [string, string][] = [];
  if (id?.season != null) {
    add.push(['episode_number', String(id.episode)], ['parent_imdb_id', String(id.imdb)], ['season_number', String(id.season)]);
  } else if (id) add.push(['imdb_id', String(id.imdb)]);
  else add.push(['query', file.toLowerCase()]);
  add.push(['languages', [...langs].sort().join(',')]);
  add.sort((x, y) => x[0].localeCompare(y[0])).forEach(([k, v]) => params.append(k, v));
  const url = `${API}/subtitles?${params}`;
  const hit = cache.get(url);
  if (hit) return hit.then((list) => rank(list, langs, file));
  const p = getJson<{ data?: OsItem[] }>(url, 15000, { headers: headers(false) }).then((r) =>
    (r.data ?? []).flatMap((d) => {
      const a = d.attributes;
      const f = a.files?.[0];
      if (!f) return [];
      return [
        {
          fileId: f.file_id,
          lang: a.language ?? '',
          release: a.release || f.file_name || '',
          downloads: a.download_count ?? 0,
          hearingImpaired: !!a.hearing_impaired,
          machine: !!(a.machine_translated || a.ai_translated),
          trusted: !!a.from_trusted,
          matches: !!a.moviehash_match,
        },
      ];
    }),
  );
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p.then((list) => rank(list, langs, file));
}

function rank(list: OsSub[], langs: string[], file: string): OsSub[] {
  const score = (s: OsSub) =>
    closeness(s.release, file) * 1000 +
    (s.matches ? 500 : 0) +
    (s.machine ? -800 : 0) +
    (s.trusted ? 60 : 0) +
    (s.hearingImpaired ? -20 : 0) +
    Math.log10(s.downloads + 1) * 30;
  const li = (s: OsSub) => {
    const i = langs.indexOf(s.lang.toLowerCase());
    return i < 0 ? 99 : i;
  };
  return list.map((s) => ({ ...s, matches: s.matches || closeness(s.release, file) >= 0.6 })).sort((a, b) => li(a) - li(b) || score(b) - score(a));
}

/** Asks OpenSubtitles for the file's address. Each call counts as one download. */
export async function openSubsLink(fileId: number): Promise<string> {
  const call = (auth: boolean) =>
    getJson<{ link?: string; remaining?: number; message?: string }>(`${API}/download`, 15000, {
      method: 'POST',
      headers: { ...headers(auth), 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: fileId }),
    });
  let r;
  try {
    r = await call(true);
  } catch (e) {
    if (e instanceof HttpError && e.status === 401 && settings.opensubsToken) {
      // The session ran out: carry on without it, and say so once.
      settings.opensubsToken = '';
      toast('Your OpenSubtitles sign-in ran out. Sign in again in Settings → Integrations for 20 downloads a day.', 'info', 7000);
      r = await call(false);
    } else if (e instanceof HttpError && e.status === 406) {
      throw new Error(
        settings.opensubsToken
          ? "You've used today's OpenSubtitles downloads. They reset within a day."
          : "You've used today's 5 OpenSubtitles downloads. Sign in to a free account in Settings → Integrations for 20 a day.",
      );
    } else throw new Error("Couldn't reach OpenSubtitles just now.");
  }
  if (!r.link) throw new Error(r.message || "OpenSubtitles didn't send the subtitle.");
  return r.link;
}

/** Loads an OpenSubtitles result into the player. */
export async function loadOpenSub(s: OsSub, select = true): Promise<SubInfo> {
  const url = await openSubsLink(s.fileId);
  const info: SubInfo = { url, lang: s.lang, source: 'OpenSubtitles' };
  (playback.source?.subInfo ?? []).push(info);
  await mpv('sub-add', url, select ? 'select' : 'auto', ['OpenSubtitles', langName(s.lang)].filter(Boolean).join(' · '), s.lang);
  return info;
}

/** The file name of what's playing, for matching releases. */
export function playingFileName(): string {
  return playback.stream?.behaviorHints?.filename || playback.stream?.title?.split('\n')[0] || '';
}

// ---------- automatic fallback ----------

let autoFor = '';

/**
 * When a video has played for a few seconds with no subtitles in any of your languages (from
 * the file or your addons), fetch the best one from OpenSubtitles, once per video.
 */
export function startOpenSubsAuto() {
  $effect.root(() => {
    $effect(() => {
      const ready = playback.active && playback.loaded && !playback.live && !!playback.videoId;
      if (!ready) return;
      const vid = playback.videoId;
      if (untrack(() => autoFor === vid)) return;
      // Give slow subtitle addons time to answer first.
      const t = setTimeout(() => void autoFind(vid), 9000);
      return () => clearTimeout(t);
    });
  });
}

async function autoFind(vid: string) {
  if (autoFor === vid || playback.videoId !== vid || !playback.active) return;
  autoFor = vid;
  if (!settings.opensubsAuto || !hasOpenSubs()) return;
  const langs = preferredOsLangs();
  if (!langs.length) return;
  const have = playback.tracks.some((t) => t.type === 'sub' && langs.some((l) => sameLang(trackLang(t), l)));
  if (have) return;
  // Subtitles turned off for this show: don't spend a download.
  const pref = settings.rememberPerShow && playback.meta ? shows[playback.meta.id] : undefined;
  if (pref?.subLang === 'off') return;
  try {
    const list = await searchOpenSubs(vid, langs.slice(0, 1), playingFileName());
    const best = list.find((s) => !s.machine) ?? list[0];
    if (!best || playback.videoId !== vid) return;
    await loadOpenSub(best, playback.sid === false);
    toast(`Added ${langName(best.lang) || baseLang(best.lang)} subtitles from OpenSubtitles`, 'success', 3500);
  } catch {
    /* quiet: this is a fallback, and the player menu still offers a search */
  }
}
