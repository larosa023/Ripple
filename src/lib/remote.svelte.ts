// Phone remote: a phone on the same Wi-Fi scans the QR code in Settings and gets a remote for the
// player. Ripple's Rust side serves the phone's page; this file keeps it told about the player
// and carries out what the phone asks.
import { untrack } from 'svelte';
import { invoke } from './player';
import { isTauri } from './stremio/http';
import { backdropOf } from './stremio/images';
import { closePlayer, chooseAudio, chooseSub, playback, seekBy, seekTo, setFullscreen, setSpeed, setVolume, toggleMute, togglePause, trackLabel } from './stores/playback.svelte';
import { settings } from './stores/settings.svelte';
import { skipToNext, upNext } from './watch';
import { neighbour, zap } from './iptv/play.svelte';
import { SKIP_LABEL } from './skip';
import { tvcast, castControl, stopCasting } from './tvcast.svelte';
import { toast } from './stores/toast.svelte';

export const remote: { url: string; error: string; starting: boolean } = $state({ url: '', error: '', starting: false });

function newKey(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** A fresh secret: phones that had the old link stop working. */
export function resetRemoteKey() {
  settings.remoteKey = newKey();
}

async function start() {
  if (!settings.remoteKey) settings.remoteKey = newKey();
  remote.starting = true;
  remote.error = '';
  try {
    const r = await invoke<{ url: string }>('remote_start', { key: settings.remoteKey, port: null });
    remote.url = r.url;
    pushState(true);
  } catch (e) {
    remote.url = '';
    remote.error = String((e as Error)?.message ?? e);
  } finally {
    remote.starting = false;
  }
}

function stop() {
  remote.url = '';
  void invoke('remote_stop').catch(() => {});
}

const activeSegment = () =>
  settings.skipIntro === 'off'
    ? null
    : (playback.segments.find((g) => playback.time >= g.start && playback.time < g.end - 1 && (g.kind !== 'credits' || !playback.next) && g.kind !== 'preview') ?? null);

function snapshot() {
  const meta = playback.meta;
  const casting = tvcast.session;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--player-accent').trim() || getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  if (!playback.active) return { active: false, accent, seekStep: settings.seekStep };
  const seg = activeSegment();
  const live = !!playback.live;
  return {
    active: true,
    live,
    title: playback.title,
    subtitle: live ? (playback.live?.group ?? '') : playback.subtitle,
    poster: live ? playback.live?.logo || '' : meta?.poster || '',
    backdrop: live ? '' : meta ? backdropOf(meta, 'small') || '' : '',
    time: casting ? casting.time : playback.time,
    duration: casting ? casting.duration || playback.duration : playback.duration,
    paused: casting ? casting.state === 'paused' : playback.paused,
    buffering: casting ? casting.state === 'buffering' || casting.state === 'loading' : playback.buffering,
    ended: casting ? casting.state === 'ended' : playback.ended,
    volume: casting ? Math.round(casting.volume * 100) : playback.volume,
    muted: casting ? false : playback.muted,
    speed: casting ? 1 : playback.speed,
    seekStep: settings.seekStep,
    subs: playback.tracks.filter((t) => t.type === 'sub').map((t) => ({ id: t.id, label: trackLabel(t) })),
    audios: playback.tracks.filter((t) => t.type === 'audio').map((t) => ({ id: t.id, label: trackLabel(t) })),
    sid: playback.sid,
    aid: playback.aid,
    hasNext: live ? !!neighbour(1) : !!upNext(),
    skip: seg && !casting ? SKIP_LABEL[seg.kind] : null,
    fullscreen: playback.fullscreen,
    casting: casting?.device ?? '',
    accent,
  };
}

let lastSent = '';
let lastAt = 0;
let lastTime = 0;
/**
 * Sends the player's state to phones. Phones move the clock on by themselves, so time alone is
 * sent only every few seconds, or at once after a jump (a seek made on the PC).
 */
function pushState(force = false) {
  if (!remote.url) return;
  const s = snapshot() as { time?: number; paused?: boolean; speed?: number };
  const { time = 0, ...rest } = s;
  const key = JSON.stringify(rest);
  const now = Date.now();
  const expected = s.paused ? lastTime : lastTime + ((now - lastAt) / 1000) * (s.speed ?? 1);
  const jumped = Math.abs(time - expected) > 2;
  if (!force && !jumped && key === lastSent && now - lastAt < 5000) return;
  lastSent = key;
  lastAt = now;
  lastTime = time;
  void invoke('remote_state', { state: JSON.stringify(s) }).catch(() => {});
}

function run(action: string, value: unknown) {
  const casting = !!tvcast.session;
  const num = typeof value === 'number' && Number.isFinite(value) ? value : NaN;
  if (action === 'surprise') {
    window.dispatchEvent(new CustomEvent('ripple:surprise', { detail: { play: true } }));
    return;
  }
  if (!playback.active) return;
  switch (action) {
    case 'toggle':
      if (casting) castControl(tvcast.session?.state === 'paused' ? 'play' : 'pause');
      else togglePause();
      break;
    case 'seek':
      if (!Number.isNaN(num)) casting ? castControl('seek', num) : seekTo(num);
      break;
    case 'seekBy':
      if (!Number.isNaN(num)) casting ? castControl('seek', Math.max(0, (tvcast.session?.time ?? 0) + num)) : seekBy(num);
      break;
    case 'volume':
      if (!Number.isNaN(num)) casting ? castControl('volume', Math.min(1, Math.max(0, num / 100))) : setVolume(num);
      break;
    case 'mute':
      if (!casting) toggleMute();
      break;
    case 'speed':
      if (!Number.isNaN(num) && !casting) setSpeed(Math.min(3, Math.max(0.25, num)));
      break;
    case 'sub': {
      const t = playback.tracks.find((x) => x.type === 'sub' && x.id === value);
      chooseSub(value === false || !t ? null : t);
      break;
    }
    case 'audio': {
      const t = playback.tracks.find((x) => x.type === 'audio' && x.id === value);
      if (t) chooseAudio(t);
      break;
    }
    case 'next':
      if (playback.live) zap(1);
      else void skipToNext();
      break;
    case 'skip': {
      const g = activeSegment();
      if (g) seekTo(g.end);
      break;
    }
    case 'fullscreen':
      if (!casting) void setFullscreen(!playback.fullscreen);
      break;
    case 'close':
      if (casting) void stopCasting(false);
      void closePlayer();
      break;
  }
  setTimeout(() => pushState(true), 150);
}

export function startRemote() {
  if (!isTauri) return;
  $effect.root(() => {
    $effect(() => {
      const on = settings.phoneRemote;
      void settings.remoteKey;
      untrack(() => (on ? void start() : stop()));
    });
    // Anything the phone shows changed: tell it (time is throttled inside).
    $effect(() => {
      void [
        playback.active, playback.title, playback.subtitle, playback.paused, playback.buffering, playback.ended, playback.volume,
        playback.muted, playback.speed, playback.tracks, playback.sid, playback.aid, playback.fullscreen, playback.next?.status,
        playback.segments, Math.floor(playback.time), tvcast.session?.state, tvcast.session?.device, tvcast.session?.volume,
        Math.floor(tvcast.session?.time ?? 0),
      ];
      untrack(() => pushState());
    });
  });
  void import('@tauri-apps/api/event').then(({ listen }) =>
    listen<{ action: string; value?: unknown }>('remote://cmd', ({ payload }) => {
      try {
        run(String(payload.action), payload.value);
      } catch (e) {
        toast(String((e as Error)?.message ?? e), 'error');
      }
    }),
  );
}
