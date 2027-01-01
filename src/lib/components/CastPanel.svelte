<script lang="ts">
  // Shown over the player while the video plays on a TV: what's on, where, and its controls.
  import Icon from './Icon.svelte';
  import PlayPause from './PlayPause.svelte';
  import Spinner from './Spinner.svelte';
  import { castControl, stopCasting, tvcast } from '../tvcast.svelte';
  import { fmtTime, playback } from '../stores/playback.svelte';
  import { backdropOf } from '../stremio/images';
  import { settings } from '../stores/settings.svelte';

  const s = $derived(tvcast.session);
  const art = $derived(playback.meta ? backdropOf(playback.meta, 'medium') : playback.live?.logo);
  const live = $derived(!!playback.live);
  const busy = $derived(s?.state === 'loading' || s?.state === 'buffering');
  const dur = $derived(s?.duration || playback.duration || 0);
  // The TV reports its position every second or so; move the clock smoothly in between.
  let shown = $state(0);
  let drag = $state<number | null>(null);
  $effect(() => {
    if (!s) return;
    let raf = 0;
    let base = s.time;
    let at = performance.now();
    let last = s.time;
    const tick = () => {
      if (!s) return;
      if (s.time !== last) {
        base = s.time;
        last = s.time;
        at = performance.now();
      }
      shown = s.state === 'playing' ? Math.min(dur || Infinity, base + (performance.now() - at) / 1000) : s.time;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });
  const pct = $derived(dur ? ((drag ?? shown) / dur) * 100 : 0);
  let barEl: HTMLDivElement | undefined = $state();
  const at = (x: number) => {
    const r = barEl!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - r.left) / r.width)) * dur;
  };
  function toggle() {
    if (!s) return;
    castControl(s.state === 'paused' ? 'play' : 'pause');
  }
  function onKey(e: KeyboardEvent) {
    if (!s || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) return;
    const stop = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
      stop();
      toggle();
    } else if (!live && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'j' || e.key === 'l' || e.key === 'J' || e.key === 'L')) {
      stop();
      const step = e.key.startsWith('Arrow') ? settings.arrowStep : settings.seekStep;
      castControl('seek', Math.max(0, shown + (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J' ? -step : step)));
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      stop();
      castControl('volume', Math.min(1, Math.max(0, s.volume + (e.key === 'ArrowUp' ? 0.05 : -0.05))));
    }
  }
</script>

<!-- Capture phase, so the player's own keys (which drive the paused PC copy) don't also fire. -->
<svelte:window onkeydowncapture={onKey} />

{#if s}
  <div class="cast" role="region" aria-label="Casting">
    {#if art}<div class="art" style:background-image={`url("${art}")`}></div>{/if}
    <div class="body">
      <div class="tv" class:busy aria-hidden="true">
        <svg viewBox="0 0 120 80"><rect x="6" y="4" width="108" height="64" rx="6" /><path d="M44 76h32" /></svg>
        <span class="wave"><i></i><i></i><i></i></span>
      </div>
      <p class="where">{busy ? (s.state === 'loading' ? 'Connecting to' : 'Loading on') : s.state === 'paused' ? 'Paused on' : 'Playing on'} <b>{s.device}</b></p>
      <p class="what">{playback.title}{playback.subtitle ? ` · ${playback.subtitle}` : ''}</p>

      {#if !live}
        <div class="seek">
          <span>{fmtTime(drag ?? shown)}</span>
          <div
            class="bar"
            bind:this={barEl}
            role="slider"
            tabindex="-1"
            aria-label="Seek on TV"
            aria-valuemin={0}
            aria-valuemax={Math.round(dur)}
            aria-valuenow={Math.round(shown)}
            onpointerdown={(e) => { if (!dur) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag = at(e.clientX); }}
            onpointermove={(e) => { if (drag !== null) drag = at(e.clientX); }}
            onpointerup={() => { if (drag !== null) { castControl('seek', drag); shown = drag; } drag = null; }}
          >
            <div class="fill" style:width="{pct}%"></div><div class="knob" style:left="{pct}%"></div>
          </div>
          <span>{fmtTime(dur)}</span>
        </div>
      {/if}

      <div class="ctrls">
        {#if !live}<button class="c" onclick={() => castControl('seek', Math.max(0, shown - settings.seekStep))} title="Back {settings.seekStep}s"><Icon name="replay" size={22} /></button>{/if}
        <button class="c big" onclick={toggle} title={s.state === 'paused' ? 'Play on TV' : 'Pause on TV'}>
          {#if busy}<Spinner size={26} color="currentColor" track="rgb(0 0 0 / 0.2)" />{:else}<PlayPause paused={s.state === 'paused'} size={24} />{/if}
        </button>
        {#if !live}<button class="c" onclick={() => castControl('seek', shown + settings.seekStep)} title="Forward {settings.seekStep}s"><Icon name="forward" size={22} /></button>{/if}
      </div>

      <label class="vol" title="TV volume">
        <Icon name="volume" size={18} />
        <input type="range" min="0" max="1" step="0.02" value={s.volume} oninput={(e) => castControl('volume', +e.currentTarget.value)} style:--v="{s.volume * 100}%" aria-label="TV volume" />
      </label>

      <button class="btn glass" onclick={() => stopCasting()}><Icon name="x" size={15} />Stop casting and watch here</button>
    </div>
  </div>
{/if}

<style>
  .cast { position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; background: #07080b; overflow: hidden; animation: cast-in 0.45s ease both; }
  @keyframes cast-in { from { opacity: 0; } }
  .art { position: absolute; inset: -40px; background-size: cover; background-position: center; filter: blur(30px) saturate(1.2); opacity: 0.35; transform: scale(1.1); }
  .body { position: relative; display: flex; flex-direction: column; align-items: center; gap: 14px; width: min(560px, calc(100% - 48px)); text-align: center; color: #fff; }
  .tv { position: relative; width: 150px; height: 100px; color: var(--player-accent); }
  .tv svg { width: 100%; height: 100%; fill: rgb(255 255 255 / 0.04); stroke: currentColor; stroke-width: 3; stroke-linecap: round; }
  /* "Cast connect rings" (animation hub): waves leave the TV while it plays. */
  .wave { position: absolute; left: 50%; top: 45%; }
  .wave i { position: absolute; left: -26px; top: -26px; width: 52px; height: 52px; border-radius: 50%; border: 2px solid currentColor; opacity: 0; animation: wave 2.4s cubic-bezier(0.2, 0.6, 0.4, 1) infinite; }
  .wave i:nth-child(2) { animation-delay: 0.8s; }
  .wave i:nth-child(3) { animation-delay: 1.6s; }
  .tv.busy .wave i { animation-duration: 1.2s; }
  @keyframes wave { 0% { transform: scale(0.3); opacity: 0.9; } 100% { transform: scale(1.7); opacity: 0; } }
  .where { margin: 0; font-size: 15px; color: rgb(255 255 255 / 0.75); }
  .where b { color: #fff; }
  .what { margin: -6px 0 6px; font-family: var(--font-display); font-size: 22px; font-weight: 700; }
  .seek { display: flex; align-items: center; gap: 12px; width: 100%; font-size: 12.5px; font-variant-numeric: tabular-nums; color: rgb(255 255 255 / 0.7); }
  .bar { position: relative; flex: 1; height: 22px; cursor: pointer; touch-action: none; }
  .bar::before { content: ''; position: absolute; left: 0; right: 0; top: 9px; height: 4px; border-radius: 2px; background: rgb(255 255 255 / 0.2); }
  .fill { position: absolute; left: 0; top: 9px; height: 4px; border-radius: 2px; background: var(--player-accent); }
  .knob { position: absolute; top: 5px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: #fff; }
  .ctrls { display: flex; align-items: center; gap: 18px; }
  .c { display: grid; place-items: center; width: 46px; height: 46px; border: 0; border-radius: 50%; background: rgb(255 255 255 / 0.08); color: #fff; cursor: pointer; transition: transform 0.18s cubic-bezier(0.3, 1.6, 0.5, 1), background 0.15s; }
  .c:hover { background: rgb(255 255 255 / 0.16); }
  .c:active { transform: scale(0.9); }
  .c.big { width: 64px; height: 64px; background: var(--player-accent); color: var(--on-accent); }
  .vol { display: flex; align-items: center; gap: 10px; color: rgb(255 255 255 / 0.75); }
  .vol input { width: 150px; height: 4px; appearance: none; border-radius: 2px; background: linear-gradient(90deg, #fff var(--v), rgb(255 255 255 / 0.25) var(--v)); cursor: pointer; }
  .vol input::-webkit-slider-thumb { appearance: none; width: 12px; height: 12px; border-radius: 50%; background: #fff; }
  :global(:root[data-motion='reduce']) .cast, :global(:root[data-motion='reduce']) .wave i { animation: none; }
</style>
