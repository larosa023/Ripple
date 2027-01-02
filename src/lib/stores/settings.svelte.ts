import type { Quality, StreamSort } from '../stremio/streams';
import { load, save } from './persist';

export type PlayerKind = 'mpv' | 'vlc' | 'custom';
export type StartPage = 'home' | 'discover' | 'library' | 'live';

export type RowDisplay = 'poster' | 'wide' | 'top10';

export interface HomeRow {
  /** `${addonId}|${type}|${catalogId}` */
  key: string;
  enabled: boolean;
  /** Custom row title; empty uses the catalog name. */
  title?: string;
  display?: RowDisplay;
}

/** What "Surprise me" picks from, and the filters it applies. */
export interface SurpriseFilters {
  /** 'library' = Saved + History; otherwise a catalog key `${addonId}|${type}|${catalogId}`. */
  source: string;
  /** '' = movies and shows. */
  type: string;
  genre: string;
  yearFrom: number;
  yearTo: number;
  /** IMDb rating, 0 = any. */
  minRating: number;
  /** Minutes, 0 = any length. */
  maxRuntime: number;
  /** Skip movies you've watched and shows you've finished. */
  unwatched: boolean;
  /** For shows: a random episode instead of the next one you haven't seen. */
  randomEpisode: boolean;
  /** Start playing right away instead of showing the pick first. */
  autoplay: boolean;
}

export const DEFAULT_SURPRISE: SurpriseFilters = {
  source: 'library',
  type: '',
  genre: '',
  yearFrom: 0,
  yearTo: 0,
  minRating: 0,
  maxRuntime: 0,
  unwatched: true,
  randomEpisode: false,
  autoplay: false,
};

export interface Settings {
  startPage: StartPage;
  /** Use the standard Windows title bar instead of Ripple's themed one. */
  nativeTitleBar: boolean;
  // Home
  homeRows: HomeRow[];
  rowItemLimit: number;
  showContinueWatching: boolean;
  hideAdultAddons: boolean;
  // Playback
  /** Play inside Ripple (embedded mpv) or hand off to an external player. */
  playIn: 'ripple' | 'external';
  volume: number;
  /** Pick up where you left off. */
  resume: boolean;
  player: PlayerKind;
  playerPath: string;
  playerArgs: string;
  streamingServer: string;
  /** P2P streams: Ripple's own engine, or a Stremio streaming server. */
  torrentEngine: 'builtin' | 'server';
  /** Picture sizing in the player. */
  videoAspect: 'fit' | 'fill' | 'stretch';
  /** Windows notification when a followed show has a new episode. */
  notifyEpisodes: boolean;
  autoPlayBest: boolean;
  subtitleLangs: string;
  /** Ask Caption (local AI subtitles) for subtitles made from the video's own audio. */
  captionSubs: boolean;
  /** Turn Caption's subtitles on automatically when no other subtitles are selected. */
  captionAutoOn: boolean;
  // Watching
  /** Show a "Next episode" card near the end, and count down to play it. */
  autoplayNext: boolean;
  /** Seconds the next-episode card counts down; 0 waits for a click. */
  nextCountdown: number;
  /** Show the next-episode card on Isle (the Dynamic Island for Windows) too, when it's running. */
  nextOnIsle: boolean;
  skipIntro: 'button' | 'auto' | 'off';
  /** Remember audio, subtitles and source per show. */
  rememberPerShow: boolean;
  /** Offer a corner mini player while you browse. */
  miniPlayer: boolean;
  /** Keep Ripple above other windows while something is playing. */
  onTop: boolean;
  /** Player clock shows time remaining instead of total length. */
  showRemaining: boolean;
  /** Seconds the skip buttons and J / L jump. */
  seekStep: number;
  /** Seconds the arrow keys jump (Shift jumps 3× as far). */
  arrowStep: number;
  /** Seconds without moving the mouse before the player controls hide. */
  hideDelay: number;
  /** What the scroll wheel does over the video. */
  wheelAction: 'volume' | 'seek' | 'off';
  /** What double-clicking the video does. */
  dblClick: 'fullscreen' | 'seek' | 'off';
  /** Home: next unwatched episode of each show you follow. */
  showUpNext: boolean;
  /** Home: "Because you watched…" recommendation rows (needs a TMDB key). */
  showForYou: boolean;
  /** A Home row from your public Letterboxd watchlist. */
  showWatchlist: boolean;
  /** Keep this many upcoming episodes of shows you're watching downloaded (0 = off). */
  autoDownloadNext: number;
  /** OMDb key for Rotten Tomatoes and Metacritic scores. */
  omdbKey: string;
  /** Home banner plays the trailer (muted) instead of a still picture. */
  heroTrailers: boolean;
  /** Try another source automatically when one fails or stalls. */
  autoSwitch: boolean;
  /** Show a frame preview when hovering the seek bar. */
  seekPreviews: boolean;
  /** Where downloads go ('' = Videos\\Ripple). */
  downloadDir: string;
  /** Delete a download once you've finished watching it. */
  downloadAutoDelete: boolean;
  /** "Ends at 10:42 PM" next to the player clock. */
  showEndsAt: boolean;
  /** 12 or 24 hour times across the app. */
  clock: 'auto' | '12h' | '24h';
  // Subtitle look
  subFont: string;
  subScale: number;
  subColor: string;
  subStyle: 'outline' | 'shadow' | 'box';
  /** Vertical position, 100 = bottom edge (mpv sub-pos). */
  subPos: number;
  subBold: boolean;
  /** Background opacity for the Box style, 0..1. */
  subBack: number;
  /** Line addon subtitles up with the dialogue automatically while you watch. */
  subAutoSync: boolean;
  /** Apply the style to styled (ASS) subtitles too; can break anime signs. */
  subOverride: boolean;
  // Streams
  streamSort: StreamSort;
  hideCam: boolean;
  onlyDirect: boolean;
  qualities: Quality[];
  excludeKeywords: string;
  // Integrations
  /** Optional TMDB API key (v3 key or v4 read token) for full cast with photos. */
  tmdbKey: string;
  /** Letterboxd username, for importing your diary. */
  letterboxdUser: string;
  /** Show "Watching …" on your Discord profile. */
  discord: boolean;
  discordAppId: string;
  /** OpenSubtitles.com API key: finds subtitles when your addons have none. */
  opensubsKey: string;
  /** Signed-in OpenSubtitles account (20 downloads a day instead of 5). Only the token is kept. */
  opensubsUser: string;
  opensubsToken: string;
  /** Fetch one from OpenSubtitles by itself when no addon had subtitles in your languages. */
  opensubsAuto: boolean;
  // Phone remote
  /** Lets a phone on the same Wi-Fi control the player (scan the QR code). */
  phoneRemote: boolean;
  /** Secret in the phone remote's link, made the first time it's turned on. */
  remoteKey: string;
  // Surprise me
  surprise: SurpriseFilters;
  // Network & updates
  requestTimeoutSec: number;
  checkUpdates: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  startPage: 'home',
  nativeTitleBar: false,
  homeRows: [],
  rowItemLimit: 20,
  showContinueWatching: true,
  hideAdultAddons: true,
  playIn: 'ripple',
  volume: 100,
  resume: true,
  player: 'mpv',
  playerPath: '',
  playerArgs: '',
  streamingServer: 'http://127.0.0.1:11470',
  torrentEngine: 'builtin',
  videoAspect: 'fit',
  notifyEpisodes: true,
  autoPlayBest: false,
  subtitleLangs: 'eng',
  captionSubs: true,
  captionAutoOn: true,
  autoplayNext: true,
  nextCountdown: 10,
  nextOnIsle: true,
  skipIntro: 'button',
  rememberPerShow: true,
  miniPlayer: true,
  onTop: false,
  showRemaining: false,
  seekStep: 10,
  arrowStep: 5,
  hideDelay: 2.5,
  wheelAction: 'volume',
  dblClick: 'fullscreen',
  showEndsAt: true,
  autoSwitch: true,
  showUpNext: true,
  showForYou: true,
  showWatchlist: true,
  autoDownloadNext: 0,
  omdbKey: '',
  heroTrailers: false,
  seekPreviews: true,
  downloadDir: '',
  downloadAutoDelete: false,
  clock: 'auto',
  subFont: '',
  subScale: 1,
  subColor: '#ffffff',
  subStyle: 'outline',
  subPos: 100,
  subBold: false,
  subBack: 0.7,
  subAutoSync: true,
  subOverride: false,
  streamSort: 'quality',
  hideCam: true,
  onlyDirect: false,
  qualities: [],
  excludeKeywords: '',
  tmdbKey: '',
  letterboxdUser: '',
  discord: false,
  discordAppId: '',
  opensubsKey: '',
  opensubsUser: '',
  opensubsToken: '',
  opensubsAuto: true,
  phoneRemote: false,
  remoteKey: '',
  surprise: { ...DEFAULT_SURPRISE },
  requestTimeoutSec: 12,
  checkUpdates: true,
};

const stored = load('settings', DEFAULT_SETTINGS);
// Filters added in later versions get their defaults too.
stored.surprise = { ...DEFAULT_SURPRISE, ...(stored.surprise ?? {}) };
export const settings: Settings = $state(stored);

$effect.root(() => {
  $effect(() => {
    save('settings', $state.snapshot(settings));
  });
});

export function resetSettings() {
  Object.assign(settings, structuredClone(DEFAULT_SETTINGS));
}

const CLOCKS = new Map<string, Intl.DateTimeFormat>();
/** Formats a time of day the way you chose (12 / 24 hour), e.g. "9:41 PM" or "21:41". */
export function clockTime(t: number | Date): string {
  const key = settings.clock;
  let f = CLOCKS.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', ...(key === 'auto' ? {} : { hour12: key === '12h' }) });
    CLOCKS.set(key, f);
  }
  return f.format(t);
}

/** Splits user-entered player arguments, respecting double quotes. */
export function parseArgs(input: string): string[] {
  return (input.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"|"$/g, ''));
}
