<script lang="ts">
  import { installUpdate, updater } from '../stores/updater.svelte';
  import { openExternal } from '../player';
  import Icon from './Icon.svelte';

  const show = $derived(
    !updater.dismissed && (updater.status === 'available' || updater.status === 'installing') && !!updater.info,
  );
</script>

{#if show && updater.info}
  <div class="banner" role="status">
    <div class="dot"></div>
    <div class="text">
      <strong>Ripple {updater.info.version} is available</strong>
      <span class="muted">You have {updater.info.current}.</span>
      <button class="link" onclick={() => openExternal(updater.info!.pageUrl)}>What's new</button>
    </div>
    {#if updater.status === 'installing'}
      <!-- "Update and relaunch" (animation hub): a bar that fills with the real download, then a relaunch spin. -->
      <span class="busy">
        {#if updater.progress >= 1}
          <span class="relaunch" aria-hidden="true"></span>Restarting into {updater.info.version}…
        {:else}
          <span class="track" class:unknown={updater.progress < 0}><i style:transform="scaleX({Math.max(0, updater.progress)})"></i></span>
          {updater.progress >= 0 ? `${Math.round(updater.progress * 100)}%` : 'Downloading…'}
        {/if}
      </span>
    {:else}
      <button class="btn primary sm" onclick={installUpdate}>Update now</button>
      <button class="icon-btn" aria-label="Later" title="Later" onclick={() => (updater.dismissed = true)}><Icon name="x" size={16} /></button>
    {/if}
  </div>
{/if}

<style>
  .banner {
    display: flex; align-items: center; gap: 12px; padding: 8px 12px 8px 16px; margin: 12px 16px 0;
    border-radius: 12px; background: color-mix(in srgb, var(--accent) 14%, var(--bg-2));
    border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); flex-shrink: 0; }
  .text { flex: 1; display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; font-size: 13px; }
  .link { background: none; border: 0; padding: 0; color: var(--accent); cursor: pointer; font-size: 13px; }
  .link:hover { text-decoration: underline; }
  .busy { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--text-2); font-variant-numeric: tabular-nums; }
  .track { position: relative; width: 140px; height: 7px; border-radius: 4px; overflow: hidden; background: color-mix(in srgb, var(--text) 14%, transparent); }
  .track i { position: absolute; inset: 0; border-radius: 4px; background: var(--accent); transform-origin: left; transition: transform 0.25s linear; }
  .track.unknown i { transform: none !important; width: 35%; animation: upd-slide 1.1s ease-in-out infinite; }
  @keyframes upd-slide { from { translate: -100% 0; } to { translate: 300% 0; } }
  .relaunch { width: 16px; height: 16px; border-radius: 5px; background: var(--accent); animation: upd-spin 0.9s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
  @keyframes upd-spin { to { transform: rotate(1turn); } }
  :global(:root[data-motion='reduce']) .track.unknown i, :global(:root[data-motion='reduce']) .relaunch { animation: none; }
</style>
