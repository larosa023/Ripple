<script lang="ts">
  import { onMount } from 'svelte';
  import { startPressRipples } from './lib/press';
  import Backdrop from './lib/components/Backdrop.svelte';
  import Nav from './lib/components/Nav.svelte';
  import Studio from './lib/components/Studio.svelte';
  import Player from './lib/components/Player.svelte';
  import { playback, setFullscreen } from './lib/stores/playback.svelte';
  import Toasts from './lib/components/Toasts.svelte';
  import ContextMenu from './lib/components/ContextMenu.svelte';
  import TitleBar from './lib/components/TitleBar.svelte';
  import { isTauri } from './lib/stremio/http';
  import UpdateBanner from './lib/components/UpdateBanner.svelte';
  import VersionRoll from './lib/components/VersionRoll.svelte';
  import Connection from './lib/components/Connection.svelte';
  import { checkForUpdate, loadVersion } from './lib/stores/updater.svelte';
  import { setRequestTimeout } from './lib/stremio/client';
  import { refreshAddons } from './lib/stores/addons.svelte';
  import { go, router } from './lib/stores/router.svelte';
  import { settings } from './lib/stores/settings.svelte';
  import { applyLook, look } from './lib/theme/look.svelte';
  import { startDiscordSync } from './lib/discord.svelte';
  import { startEpisodeChecks } from './lib/episodes.svelte';
  import { startMediaKeys } from './lib/mediakeys.svelte';
  import { startDownloads } from './lib/downloads.svelte';
  import { startAutoDownloads } from './lib/autodl.svelte';
  import { startStats } from './lib/stats.svelte';
  import { startSubSync } from './lib/subsync.svelte';
  import { startRemote } from './lib/remote.svelte';
  import { startCastWatch } from './lib/tvcast.svelte';
  import { startOpenSubsAuto } from './lib/opensubs.svelte';
  import Surprise from './lib/components/Surprise.svelte';
  import TrailerModal from './lib/components/TrailerModal.svelte';
  import type { Component } from 'svelte';
  import Detail from './routes/Detail.svelte';
  import Discover from './routes/Discover.svelte';
  import Home from './routes/Home.svelte';
  import Library from './routes/Library.svelte';
  import Search from './routes/Search.svelte';

  // Browsing pages load with the app; the rest load on first visit (and quietly in the
  // background a few seconds after launch), so startup has less to parse.
  const pages: Record<string, Component> = { home: Home, discover: Discover, search: Search, detail: Detail, library: Library };
  const later: Record<string, () => Promise<{ default: Component }>> = {
    live: () => import('./routes/Live.svelte'),
    calendar: () => import('./routes/Calendar.svelte'),
    downloads: () => import('./routes/Downloads.svelte'),
    stats: () => import('./routes/Stats.svelte'),
    addons: () => import('./routes/Addons.svelte'),
    settings: () => import('./routes/Settings.svelte'),
    person: () => import('./routes/Person.svelte'),
  };
  let loadedPages = $state<Record<string, Component>>({});
  function loadPage(name: string) {
    if (pages[name] || loadedPages[name] || !later[name]) return;
    void later[name]().then((m) => (loadedPages = { ...loadedPages, [name]: m.default }));
  }
  $effect(() => loadPage(router.route.name));
  onMount(() => {
    const t = setTimeout(() => Object.keys(later).forEach(loadPage), 4000);
    return () => clearTimeout(t);
  });
  const Page = $derived(pages[router.route.name] ?? loadedPages[router.route.name]);

  // Apply the whole look (colors, fonts, layout attributes, custom CSS) whenever any part changes.
  $effect(() => {
    applyLook($state.snapshot(look) as typeof look);
  });

  // Clamped: an empty or zero field must never turn into a 0 ms timeout that fails every request.
  $effect(() => setRequestTimeout(Math.min(60, Math.max(3, Number(settings.requestTimeoutSec) || 12)) * 1000));

  // Ripple draws its own themed title bar unless the user picks the standard Windows one.
  const customChrome = $derived(isTauri && !settings.nativeTitleBar);
  $effect(() => {
    const native = settings.nativeTitleBar;
    if (!isTauri) return;
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setDecorations(native)).catch(() => {});
  });
  // Height of the window-button area, so overlays (Customize panel) never cover the buttons.
  $effect(() => {
    const h = !customChrome ? '0px' : look.nav === 'top' ? '56px' : '32px';
    document.documentElement.style.setProperty('--chrome-h', h);
  });

  startDiscordSync();
  onMount(startEpisodeChecks);
  onMount(startMediaKeys);
  onMount(startDownloads);
  onMount(startAutoDownloads);
  onMount(startStats);
  onMount(startSubSync);
  onMount(startPressRipples);
  onMount(startRemote);
  onMount(startCastWatch);
  onMount(startOpenSubsAuto);

  onMount(() => {
    if (!location.hash && settings.startPage !== 'home') go(settings.startPage);
    // Refresh manifests in the background so new catalogs appear without blocking startup.
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb) => setTimeout(cb, 1500));
    idle(() => void refreshAddons());
    void loadVersion();
    // Look for a newer GitHub release a few seconds after launch.
    if (settings.checkUpdates) setTimeout(() => void checkForUpdate(), 4000);
  });

  function onKey(e: KeyboardEvent) {
    // F11: fullscreen anywhere, player included, like a browser.
    if (e.key === 'F11') {
      e.preventDefault();
      void setFullscreen(!playback.fullscreen, playback.active && !playback.mini);
      return;
    }
    if (playback.active && !playback.mini) return; // the player handles its own keys
    // Esc leaves window fullscreen (entered from a title page) when nothing else wants Esc.
    if (e.key === 'Escape' && playback.fullscreen && !e.defaultPrevented) {
      void setFullscreen(false, false);
      return;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
    if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (!typing && e.key === '/')) {
      e.preventDefault();
      if (router.route.name === 'search') window.dispatchEvent(new Event('ripple:focus-search'));
      else go('search');
    } else if (!typing && e.altKey && e.key === 'ArrowLeft') {
      history.back();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<Backdrop />
<div class="shell" class:column={look.nav === 'top'} class:has-bg={!!look.bgImage || look.bgAnimation !== 'none'}>
  <Nav />
  <main>
    {#if customChrome && look.nav !== 'top'}<TitleBar />{/if}
    <UpdateBanner />
    <div class="view">
      {#key router.route.name === 'detail' ? router.route.params.join('/') : router.route.name}
        {#if Page}<Page />{/if}
      {/key}
    </div>
  </main>
</div>
<Studio />
<Player />
<TrailerModal />
<Surprise />
<Toasts />
<VersionRoll />
<Connection />
<ContextMenu />

<style>
  .shell { position: relative; z-index: 1; display: flex; height: 100%; }
  .shell.column { flex-direction: column; }
  main { flex: 1; min-width: 0; min-height: 0; height: 100%; display: flex; flex-direction: column; }
  .view { flex: 1; min-height: 0; }
  /* Let a custom background show through the main area. */
  :global(html:has(.shell.has-bg)) { background: var(--bg); }
  :global(html:has(.shell.has-bg) body) { background: transparent; }
</style>
