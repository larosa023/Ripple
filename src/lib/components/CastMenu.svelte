<script lang="ts">
  // The player's "Cast to TV" list: looks for TVs when it opens ("Cast connect rings" from the
  // animation hub while it looks).
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { castTo, findTvs, stopCasting, tvcast, type Tv } from '../tvcast.svelte';
  let { onclose }: { onclose: () => void } = $props();

  onMount(() => void findTvs());

  function pick(tv: Tv) {
    onclose();
    void castTo(tv);
  }
</script>

<div class="cmenu" role="dialog" aria-label="Cast to TV">
  <div class="head">
    <Icon name="cast" size={16} /><span>Cast to TV</span>
    <button class="re" onclick={() => findTvs()} disabled={tvcast.scanning} title="Look again"><Icon name="refresh" size={15} /></button>
  </div>
  {#if tvcast.session}
    <button class="row stop" onclick={() => { onclose(); void stopCasting(); }}><Icon name="x" size={17} /><span class="t"><b>Stop casting</b><small>Carry on here from {tvcast.session.device}'s spot</small></span></button>
  {/if}
  {#each tvcast.tvs as tv, i (tv.id)}
    <button class="row" style:--i={i} class:on={tvcast.session?.deviceId === tv.id} onclick={() => pick(tv)}>
      <Icon name={tv.kind === 'chromecast' ? 'cast' : 'tv'} size={18} />
      <span class="t"><b>{tv.name}</b><small>{tv.kind === 'chromecast' ? 'Chromecast' : 'Smart TV (DLNA)'}{tv.model && tv.model !== 'Chromecast' ? ` · ${tv.model}` : ''}</small></span>
      {#if tvcast.lastTv === tv.id && !tvcast.session}<em>Last used</em>{/if}
    </button>
  {/each}
  {#if tvcast.scanning}
    <div class="scan" aria-live="polite">
      <span class="rings" aria-hidden="true"><i></i><i></i><i></i><Icon name="cast" size={18} /></span>
      <span>Looking for TVs on your Wi-Fi…</span>
    </div>
  {:else if tvcast.scanned && !tvcast.tvs.length}
    <p class="none">No TVs found. Make sure the TV is on and on the same Wi-Fi as this PC. Chromecasts, TVs with Chromecast built in, and most Samsung, LG and Sony smart TVs work.</p>
  {:else if !tvcast.scanning && tvcast.tvs.length}
    <p class="note">Subtitles stay on this PC for now. Some TVs can't play every format (MKV with HEVC is the usual one).</p>
  {/if}
</div>

<style>
  .cmenu {
    position: absolute; top: calc(100% + 6px); right: 0; z-index: 6; width: 300px; padding: 8px; border-radius: 16px;
    background: rgb(16 17 22 / 0.9); border: 1px solid rgb(255 255 255 / 0.09); box-shadow: 0 24px 60px rgb(0 0 0 / 0.55);
    backdrop-filter: blur(24px) saturate(1.4); -webkit-backdrop-filter: blur(24px) saturate(1.4); font-size: 13.5px; color: #fff;
    transform-origin: top right; animation: cm-in 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.2);
  }
  @keyframes cm-in { from { opacity: 0; transform: translateY(-6px) scale(0.96); } }
  .head { display: flex; align-items: center; gap: 8px; padding: 4px 6px 8px 8px; font-size: 11.5px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: rgb(255 255 255 / 0.55); }
  .head span { flex: 1; }
  .re { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: none; color: #fff; cursor: pointer; }
  .re:hover { background: rgb(255 255 255 / 0.1); }
  .re:disabled { opacity: 0.4; }
  .row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; min-height: 46px; border: 0; border-radius: 10px; background: none; color: #fff; text-align: left; cursor: pointer; font: inherit; animation: row-in 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.1) backwards; animation-delay: calc(var(--i, 0) * 45ms); }
  @keyframes row-in { from { opacity: 0; transform: translateX(10px); } }
  .row:hover { background: rgb(255 255 255 / 0.08); }
  .row.on { background: color-mix(in srgb, var(--player-accent) 18%, transparent); }
  .row.stop { color: var(--player-accent); }
  .t { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .t b { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .t small { font-size: 11.5px; color: rgb(255 255 255 / 0.55); }
  em { font-style: normal; font-size: 10.5px; font-weight: 700; color: rgb(255 255 255 / 0.5); }
  .scan { display: flex; align-items: center; gap: 12px; padding: 10px; color: rgb(255 255 255 / 0.7); font-size: 12.5px; }
  .rings { position: relative; display: grid; place-items: center; width: 34px; height: 34px; color: var(--player-accent); }
  .rings i { position: absolute; inset: 0; border-radius: 50%; border: 2px solid var(--player-accent); opacity: 0; animation: ring 1.8s cubic-bezier(0.2, 0.6, 0.4, 1) infinite; }
  .rings i:nth-child(2) { animation-delay: 0.6s; }
  .rings i:nth-child(3) { animation-delay: 1.2s; }
  @keyframes ring { 0% { transform: scale(0.4); opacity: 0.9; } 100% { transform: scale(1.5); opacity: 0; } }
  .none, .note { margin: 4px 10px 8px; font-size: 12px; line-height: 1.45; color: rgb(255 255 255 / 0.6); }
  :global(:root[data-motion='reduce']) .cmenu, :global(:root[data-motion='reduce']) .row, :global(:root[data-motion='reduce']) .rings i { animation: none; }
</style>
