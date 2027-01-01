<script lang="ts">
  // "Search OpenSubtitles" at the bottom of the player's subtitle list.
  import Icon from './Icon.svelte';
  import Spinner from './Spinner.svelte';
  import { hasOpenSubs, loadOpenSub, osLang, playingFileName, preferredOsLangs, searchOpenSubs, type OsSub } from '../opensubs.svelte';
  import { langName } from '../lang';
  import { playback } from '../stores/playback.svelte';
  import { toast } from '../stores/toast.svelte';
  import { go } from '../stores/router.svelte';
  import { setMini } from '../stores/playback.svelte';

  const COMMON = ['en', 'es', 'fr', 'de', 'it', 'pt-br', 'pt-pt', 'nl', 'pl', 'ru', 'tr', 'ar', 'he', 'ja', 'ko', 'zh-cn', 'zh-tw', 'sv', 'no', 'da', 'fi', 'cs', 'el', 'hu', 'ro', 'uk', 'vi', 'th', 'id', 'hi'];
  const prefs = preferredOsLangs();
  const langs = [...prefs, ...COMMON.filter((l) => !prefs.includes(l))];
  let lang = $state(prefs[0] ?? 'en');
  let open = $state(false);
  let busy = $state(false);
  let results: OsSub[] = $state([]);
  let error = $state('');
  let loading = $state<number | null>(null);
  let added = $state(new Set<number>());

  const canSearch = $derived(/^tt\d+/.test(playback.videoId) || !!playingFileName());

  async function search() {
    open = true;
    busy = true;
    error = '';
    try {
      results = (await searchOpenSubs(playback.videoId, [lang], playingFileName())).slice(0, 12);
      if (!results.length) error = `No ${langName(lang) || lang} subtitles on OpenSubtitles for this one.`;
    } catch {
      error = "Couldn't reach OpenSubtitles. Check your key in Settings → Integrations.";
      results = [];
    } finally {
      busy = false;
    }
  }

  async function pick(s: OsSub) {
    loading = s.fileId;
    try {
      await loadOpenSub(s, true);
      added = new Set([...added, s.fileId]);
      toast(`${langName(s.lang) || s.lang} subtitles added`, 'success', 2200);
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error', 7000);
    } finally {
      loading = null;
    }
  }

  function toSettings() {
    void setMini(true);
    go('settings', [], { tab: 'integrations' });
  }
</script>

<div class="os">
  {#if !hasOpenSubs()}
    <button class="link" onclick={toSettings}><Icon name="search" size={14} />Find more on OpenSubtitles · add a free key in Settings</button>
  {:else if !canSearch}
    <p class="msg">OpenSubtitles can't look this one up.</p>
  {:else}
    <div class="bar">
      <Icon name="search" size={14} /><span>OpenSubtitles</span>
      <select bind:value={lang} aria-label="Language to search">
        {#each langs as l (l)}<option value={l}>{langName(l) || l}</option>{/each}
      </select>
      <button class="go" onclick={search} disabled={busy}>{busy ? 'Searching…' : open ? 'Search again' : 'Search'}</button>
    </div>
    {#if open}
      <div class="list">
        {#if busy}<div class="msg"><Spinner size={16} /> Looking…</div>
        {:else if error}<p class="msg">{error}</p>
        {:else}
          {#each results as s, i (s.fileId)}
            <button class="res" style:--i={i} onclick={() => pick(s)} disabled={loading !== null || added.has(s.fileId)} title={s.release}>
              <span class="rn">{s.release || 'Untitled'}</span>
              <span class="meta">
                {#if s.matches}<em class="ok">Matches your file</em>{/if}
                {#if s.hearingImpaired}<em>SDH</em>{/if}
                {#if s.machine}<em>Machine translated</em>{/if}
                <small>{s.downloads.toLocaleString()} downloads</small>
              </span>
              {#if loading === s.fileId}<Spinner size={14} />{:else if added.has(s.fileId)}<Icon name="check" size={15} stroke={2.4} />{/if}
            </button>
          {/each}
          <p class="foot">Each one you add uses a download (5 a day, or 20 signed in).</p>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .os { margin-top: 6px; padding-top: 8px; border-top: 1px solid rgb(255 255 255 / 0.08); }
  .bar { display: flex; align-items: center; gap: 8px; padding: 0 6px 0 10px; font-size: 12px; font-weight: 700; color: rgb(255 255 255 / 0.6); }
  .bar span { flex: 1; text-transform: uppercase; letter-spacing: 0.06em; font-size: 11px; }
  select { max-width: 120px; padding: 4px 6px; border-radius: 7px; border: 1px solid rgb(255 255 255 / 0.14); background: rgb(255 255 255 / 0.06); color: #fff; font: 500 12px var(--font); }
  select option { color: #000; }
  .go, .link { border: 0; border-radius: 8px; padding: 5px 10px; background: rgb(255 255 255 / 0.1); color: #fff; font: 600 12px var(--font); cursor: pointer; }
  .go:hover, .link:hover { background: rgb(255 255 255 / 0.18); }
  .link { display: flex; align-items: center; gap: 7px; width: 100%; background: none; color: rgb(255 255 255 / 0.65); text-align: left; padding: 8px 10px; }
  .list { margin-top: 6px; max-height: 220px; overflow-y: auto; scrollbar-width: thin; }
  .res { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 10px; border: 0; border-radius: 9px; background: none; color: #fff; text-align: left; cursor: pointer; font: inherit; animation: res-in 0.3s cubic-bezier(0.2, 0.9, 0.3, 1.1) backwards; animation-delay: calc(var(--i) * 30ms); }
  @keyframes res-in { from { opacity: 0; transform: translateY(6px); } }
  .res:hover:not(:disabled) { background: rgb(255 255 255 / 0.08); }
  .res:disabled { cursor: default; opacity: 0.75; }
  .rn { flex: 1; min-width: 0; font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
  em { font-style: normal; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; padding: 1px 5px; border-radius: 4px; border: 1px solid rgb(255 255 255 / 0.2); color: rgb(255 255 255 / 0.7); }
  em.ok { border-color: var(--player-accent); color: var(--player-accent); }
  small { font-size: 11px; color: rgb(255 255 255 / 0.45); }
  .msg { display: flex; align-items: center; gap: 8px; margin: 6px 10px; font-size: 12px; color: rgb(255 255 255 / 0.6); }
  .foot { margin: 6px 10px 2px; font-size: 11px; color: rgb(255 255 255 / 0.4); }
  :global(:root[data-motion='reduce']) .res { animation: none; }
</style>
