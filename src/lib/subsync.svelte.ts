// Subtitle auto-sync while you watch: every few seconds, line the selected addon subtitles up
// with the dialogue mpv has measured (see subsync.ts for the matching, subsync.rs for the log),
// and adjust the subtitle delay — and speed, for subtitles made for a 25 fps release — when it
// finds a clear match. Built-in (embedded) subtitles come with the video and are already in sync.
import { invoke } from '@tauri-apps/api/core';
import { getText, isTauri } from './stremio/http';
import { findSync, parseCues, type Cue } from './subsync';
import { playback, setProp, type Track } from './stores/playback.svelte';
import { settings } from './stores/settings.svelte';
import { toast } from './stores/toast.svelte';

export type SyncStatus =
  | 'off' // auto-sync off, or no subtitles showing
  | 'builtin' // subtitles that came with the video (already in sync)
  | 'listening' // gathering dialogue, nothing confident yet
  | 'synced' // lined up with the dialogue
  | 'unsure' // heard plenty but no clear match (maybe the subtitles are for another cut)
  | 'manual' // you adjusted the timing yourself, so auto-sync stays out of it for this track
  | 'unavailable'; // couldn't read these subtitles or the audio

export const subSync: { status: SyncStatus; delay: number; speed: number } = $state({ status: 'off', delay: 0, speed: 1 });

const cueCache = new Map<string, Cue[] | null>();
const perTrack = new Map<string, { delay: number; speed: number }>();
let manualKey = '';
let lastKey = '';
let pending: { delay: number; speed: number } | null = null;
let running = false;

const currentSub = (): Track | undefined => playback.tracks.find((t) => t.type === 'sub' && t.id === playback.sid);
const keyOf = (t: Track) => t['external-filename'] ?? `id:${t.id}`;

async function cuesFor(url: string): Promise<Cue[] | null> {
  if (cueCache.has(url)) return cueCache.get(url)!;
  let cues: Cue[] | null = null;
  try {
    if (/^https?:\/\//i.test(url)) cues = parseCues(await getText(url, 15000));
  } catch {
    cues = null;
  }
  if (cues && cues.length < 20) cues = null;
  cueCache.set(url, cues);
  return cues;
}

function apply(delay: number, speed: number) {
  subSync.delay = delay;
  subSync.speed = speed;
  playback.subDelay = Math.round(delay * 10) / 10;
  void setProp('sub-delay', delay);
  void setProp('sub-speed', speed);
}

/** You nudged the timing yourself: auto-sync leaves this subtitle track alone. */
export function markManualSync() {
  const t = currentSub();
  if (!t) return;
  manualKey = keyOf(t);
  pending = null;
  if (subSync.speed !== 1) {
    subSync.speed = 1;
    void setProp('sub-speed', 1);
  }
  subSync.delay = playback.subDelay;
  if (settings.subAutoSync && subSync.status !== 'builtin') subSync.status = 'manual';
}

/** Lets auto-sync take over again after a manual adjustment. */
export function resumeAutoSync() {
  manualKey = '';
  subSync.status = 'listening';
  void check(true);
}

const fmt = (d: number) => {
  const r = Math.round(d * 10) / 10; // same rounding as the delay shown in the menu
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}s`;
};

function onTrackChange(key: string) {
  const prev = lastKey;
  lastKey = key;
  pending = null;
  // The delay belonged to the old track. If auto-sync set it, use this track's own (or none).
  if (prev && manualKey !== prev) {
    const c = perTrack.get(key);
    apply(c?.delay ?? 0, c?.speed ?? 1);
    subSync.status = c ? 'synced' : 'listening';
  }
}

async function check(force = false) {
  if (running) return;
  if (!isTauri || !settings.subAutoSync || !playback.active || playback.live) {
    subSync.status = 'off';
    return;
  }
  const t = currentSub();
  if (!t) {
    subSync.status = 'off';
    return;
  }
  if (!t.external || !t['external-filename']) {
    subSync.status = 'builtin';
    return;
  }
  const key = keyOf(t);
  if (key !== lastKey) onTrackChange(key);
  if (manualKey === key) {
    subSync.status = 'manual';
    return;
  }
  if (!playback.ready || (playback.paused && !force)) return;
  running = true;
  try {
    const cues = await cuesFor(t['external-filename']);
    if (!cues) {
      subSync.status = 'unavailable';
      return;
    }
    const now = playback.time;
    const res = await invoke<{ listening: boolean; t?: number[]; db?: number[] }>('subsync_read', { from: Math.max(0, now - 480), to: now + 2 });
    if (!res?.listening || !res.t || !res.db) {
      subSync.status = 'unavailable';
      return;
    }
    if (keyOf(currentSub() ?? t) !== key || manualKey === key) return; // changed while we looked
    const r = findSync({ t: res.t, db: res.db }, cues, { around: subSync.delay, aroundSpeed: subSync.speed });
    if (!r || r.confidence < 0.3) {
      if (subSync.status !== 'synced') subSync.status = res.t.length < 1500 ? 'listening' : 'unsure';
      return;
    }
    const same = r.speed === subSync.speed && Math.abs(r.delay - subSync.delay) < 0.2;
    if (same) {
      subSync.status = 'synced';
      pending = null;
      perTrack.set(key, { delay: subSync.delay, speed: subSync.speed });
      return;
    }
    // A clear match is used straight away; a weaker one has to come out the same twice in a row.
    const confirmed = r.confidence >= 0.6 || (!!pending && pending.speed === r.speed && Math.abs(pending.delay - r.delay) < 0.3);
    if (!confirmed) {
      pending = { delay: r.delay, speed: r.speed };
      return;
    }
    pending = null;
    const first = subSync.status !== 'synced';
    apply(r.delay, r.speed);
    subSync.status = 'synced';
    perTrack.set(key, { delay: r.delay, speed: r.speed });
    if (first && (Math.abs(r.delay) >= 0.3 || r.speed !== 1)) {
      toast(`Subtitles synced to the dialogue (${fmt(r.delay)}${r.speed !== 1 ? ', speed fixed' : ''})`, 'info', 3500);
    }
  } catch {
    /* try again next time */
  } finally {
    running = false;
  }
}

/** Starts the background checks (every 15 s while something plays, and soon after the subtitles change). */
export function startSubSync() {
  if (!isTauri) return;
  let video = '';
  $effect.root(() => {
    $effect(() => {
      // A new video starts with mpv's delay and speed back at zero and one.
      const v = playback.active ? `${playback.videoId}|${playback.source?.url ?? ''}` : '';
      if (v === video) return;
      video = v;
      lastKey = '';
      manualKey = '';
      pending = null;
      perTrack.clear();
      subSync.delay = 0;
      subSync.speed = 1;
      subSync.status = 'off';
    });
    $effect(() => {
      void playback.sid;
      void playback.tracks.length;
      void settings.subAutoSync;
      const id = setTimeout(() => void check(true), 800);
      return () => clearTimeout(id);
    });
  });
  setInterval(() => void check(), 15_000);
}
