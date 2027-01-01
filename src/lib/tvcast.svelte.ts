// Cast to TV: sends what's playing to a Chromecast or a DLNA smart TV on the home network.
// The Rust side finds TVs and drives them; here the player hands over its video and position,
// pauses itself, and takes the position back when you stop casting.
import { untrack } from 'svelte';
import { invoke } from './player';
import { isTauri } from './stremio/http';
import { backdropOf } from './stremio/images';
import { playback, seekTo, setProp } from './stores/playback.svelte';
import { toast } from './stores/toast.svelte';
import { skipToNext, upNext } from './watch';

export interface Tv {
  id: string;
  name: string;
  kind: 'chromecast' | 'dlna';
  model: string;
}

export interface CastSession {
  device: string;
  deviceId: string;
  state: 'loading' | 'playing' | 'paused' | 'buffering' | 'ended' | 'stopped' | 'error';
  time: number;
  duration: number;
  volume: number;
  error: string;
}

export const tvcast: { tvs: Tv[]; scanning: boolean; scanned: boolean; session: CastSession | null; lastTv: string } = $state({
  tvs: [],
  scanning: false,
  scanned: false,
  session: null,
  lastTv: localStorage.getItem('ripple:lastTv') ?? '',
});

export async function findTvs(): Promise<Tv[]> {
  if (!isTauri) return [];
  if (tvcast.scanning) return tvcast.tvs;
  tvcast.scanning = true;
  try {
    tvcast.tvs = await invoke<Tv[]>('cast_discover');
  } catch (e) {
    toast(`Couldn't look for TVs: ${String((e as Error)?.message ?? e)}`, 'error');
  } finally {
    tvcast.scanning = false;
    tvcast.scanned = true;
  }
  return tvcast.tvs;
}

let poll: ReturnType<typeof setInterval> | undefined;
/** The video being cast, so a new episode starting in the player follows it to the TV. */
let castUrl = '';
/** The TV that just finished an episode, so the next one goes there too. */
let follow: { id: string; at: number } | null = null;

function fileName(): string {
  const s = playback.stream;
  const fromUrl = (playback.source?.url ?? '').split(/[?#]/)[0].split('/').pop() ?? '';
  return s?.behaviorHints?.filename || decodeURIComponent(fromUrl) || '';
}

export async function castTo(tv: Tv, startAt?: number) {
  const src = playback.source;
  if (!src || !playback.active) return;
  const start = startAt ?? (tvcast.session ? tvcast.session.time : playback.time);
  tvcast.session = { device: tv.name, deviceId: tv.id, state: 'loading', time: start, duration: playback.duration, volume: 1, error: '' };
  tvcast.lastTv = tv.id;
  localStorage.setItem('ripple:lastTv', tv.id);
  castUrl = src.url;
  void setProp('pause', true);
  const meta = playback.meta;
  try {
    await invoke('cast_play', {
      req: {
        device: tv.id,
        url: src.url,
        headers: src.headers,
        title: playback.title,
        subtitle: playback.subtitle,
        poster: meta?.poster || (meta ? backdropOf(meta, 'small') : '') || playback.live?.logo || '',
        start: playback.live ? 0 : start,
        fileName: fileName(),
      },
    });
  } catch (e) {
    tvcast.session = null;
    castUrl = '';
    toast(String((e as Error)?.message ?? e), 'error', 7000);
    return;
  }
  clearInterval(poll);
  poll = setInterval(refresh, 1000);
}

async function refresh() {
  const s = await invoke<Omit<CastSession, 'deviceId'> | null>('cast_status').catch(() => null);
  const cur = tvcast.session;
  if (!cur) return clearInterval(poll);
  if (!s) return finish('stopped', cur);
  Object.assign(cur, s, { state: s.state as CastSession['state'] });
  if (s.state === 'error' || s.state === 'stopped' || s.state === 'ended') finish(s.state, cur);
}

/** The TV stopped by itself (finished, stopped from its remote, or failed): carry on here. */
function finish(state: string, cur: CastSession) {
  clearInterval(poll);
  if (tvcast.session !== cur) return;
  tvcast.session = null;
  castUrl = '';
  void invoke('cast_stop').catch(() => {});
  if (state === 'error') toast(cur.error || `${cur.device} stopped playing.`, 'error', 8000);
  else if (state === 'stopped') toast(`Stopped on ${cur.device}. You can carry on here.`, 'info', 5000);
  if (state === 'ended' && playback.active && upNext()) {
    follow = { id: cur.deviceId, at: Date.now() };
    void skipToNext();
    return;
  }
  if (playback.active && !playback.live && cur.time > 0) seekTo(state === 'ended' ? Math.max(0, playback.duration - 1) : cur.time);
}

export function castControl(action: 'play' | 'pause' | 'seek' | 'volume' | 'stop', value?: number) {
  const s = tvcast.session;
  if (!s) return;
  if (action === 'seek' && value != null) s.time = value;
  if (action === 'play') s.state = 'playing';
  if (action === 'pause') s.state = 'paused';
  if (action === 'volume' && value != null) s.volume = value;
  void invoke('cast_control', { action, value: value ?? null }).catch((e) => toast(String((e as Error)?.message ?? e), 'error'));
}

/** Stops the TV. With `resumeHere`, the player picks up from the TV's position. */
export async function stopCasting(resumeHere = true) {
  const s = tvcast.session;
  clearInterval(poll);
  tvcast.session = null;
  castUrl = '';
  await invoke('cast_stop').catch(() => {});
  if (!s || !resumeHere || !playback.active) return;
  if (!playback.live && s.time > 0) seekTo(s.time);
  if (s.state === 'playing') void setProp('pause', false);
}

/** Keeps casting in step with the player: closing it stops the TV, a new episode follows. */
export function startCastWatch() {
  if (!isTauri) return;
  $effect.root(() => {
    $effect(() => {
      const active = playback.active;
      const url = playback.source?.url ?? '';
      const loaded = playback.loaded;
      untrack(() => {
        const s = tvcast.session;
        if (!s) {
          // The TV finished an episode and the next one just started: send it there too.
          if (follow && active && loaded && url && Date.now() - follow.at < 120_000) {
            const tv = tvcast.tvs.find((t) => t.id === follow?.id);
            follow = null;
            if (tv) void castTo(tv, playback.time);
          }
          return;
        }
        if (!active) {
          void stopCasting(false);
          return;
        }
        // Next episode (or another source) started: send it to the same TV.
        if (url && castUrl && url !== castUrl && loaded) {
          const tv = tvcast.tvs.find((t) => t.id === s.deviceId);
          if (tv) void castTo(tv, playback.time);
        }
      });
    });
    // mpv resumes by itself on a new file; keep it quiet while the TV plays.
    $effect(() => {
      if (tvcast.session && playback.active && !playback.paused) untrack(() => void setProp('pause', true));
    });
  });
}
