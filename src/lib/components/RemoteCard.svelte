<script lang="ts">
  // The phone remote's QR code, its link and whether it's on. Used in Settings and in the player.
  import Icon from './Icon.svelte';
  import QrCode from './QrCode.svelte';
  import Spinner from './Spinner.svelte';
  import { remote, resetRemoteKey } from '../remote.svelte';
  import { settings } from '../stores/settings.svelte';
  import { toast } from '../stores/toast.svelte';
  let { compact = false }: { compact?: boolean } = $props();

  async function copy() {
    try {
      await navigator.clipboard.writeText(remote.url);
      toast('Link copied', 'success', 1800);
    } catch {
      /* clipboard not allowed */
    }
  }
</script>

<div class="rc" class:compact>
  {#if !settings.phoneRemote}
    <p class="muted">Turn on the phone remote, then scan the code with your phone's camera.</p>
    <button class="btn primary" onclick={() => (settings.phoneRemote = true)}><Icon name="phone" size={16} />Turn on phone remote</button>
  {:else if remote.starting}
    <div class="wait"><Spinner size={26} /><span>Starting…</span></div>
  {:else if remote.error}
    <p class="bad">{remote.error}</p>
    <button class="btn" onclick={() => { settings.phoneRemote = false; setTimeout(() => (settings.phoneRemote = true), 50); }}>Try again</button>
  {:else if remote.url}
    <div class="qrwrap"><QrCode text={remote.url} size={compact ? 150 : 180} /></div>
    <div class="side">
      <ol>
        <li>Connect your phone to the same Wi-Fi as this PC.</li>
        <li>Point its camera at the code and open the link.</li>
        <li>Add it to your home screen to keep it one tap away.</li>
      </ol>
      <button class="url" onclick={copy} title="Copy link">{remote.url.replace(/\?k=.*/, '')}<Icon name="copy" size={13} /></button>
      {#if !compact}
        <p class="faint">The first time, Windows may ask whether Ripple can use private networks. Allow it, or phones can't connect. Only devices on your home network can reach the remote, and only with this code.</p>
        <button class="btn sm ghost" onclick={resetRemoteKey}><Icon name="refresh" size={14} />New code (old links stop working)</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .rc { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
  .rc.compact { flex-direction: column; align-items: stretch; gap: 12px; }
  .compact .qrwrap { align-self: center; }
  .side { flex: 1; min-width: 220px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
  ol { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.55; }
  .url { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line, rgb(255 255 255 / 0.14)); background: none; color: inherit; border-radius: 8px; padding: 5px 9px; font: 500 12px var(--mono, monospace); cursor: pointer; }
  .url:hover { border-color: var(--accent); }
  .faint { margin: 0; font-size: 12px; line-height: 1.45; opacity: 0.65; }
  .muted { margin: 0; font-size: 13px; opacity: 0.75; }
  .bad { margin: 0; color: var(--danger, #ff6b6b); font-size: 13px; }
  .wait { display: flex; align-items: center; gap: 10px; }
</style>
