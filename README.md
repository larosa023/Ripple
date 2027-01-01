<p align="center">
  <img src="app-icon.svg" width="96" alt="Ripple logo" />
</p>

<h1 align="center">Ripple</h1>

<p align="center">A lightweight, fast, and very customizable Stremio-compatible client for Windows.</p>

<p align="center">
  <img src="docs/preview.gif" width="880" alt="Ripple in motion: the Home page building in, a title page opening, and the Customize panel switching the theme and background" />
  <br />
  <sub>Home, a title page, and the Customize panel. The titles and artwork are made-up samples.</sub>
</p>

Ripple keeps Stremio's addon ecosystem intact (any addon that works in Stremio works here) and wraps it in a small native app built with [Tauri](https://tauri.app) and [Svelte](https://svelte.dev). The whole UI is about 150 KB, and the installer is a few megabytes.

## Features

- **Every Stremio addon.** Install from any `manifest.json` or `stremio://` link, or import your entire addon collection from your Stremio account in one step.
- **Explore addons**: browse Stremio's official and community addon lists right in Ripple and install with one click.
- **Addon control.** Enable/disable, drag to reorder priority, open configure pages, update all manifests.
- **Customize studio** (brush icon or `Ctrl+Shift+C`): a live slide-in editor for everything below.
  - **14 contrast-checked theme presets** (12 dark, 2 light) with live mini previews, quick accent colors, a full 7-color editor, **8 font pairings** and custom font upload, UI scale, corner radius, button shape.
  - **5 navigation layouts**: sidebar, labeled rail, icon rail, top bar, floating dock. Hide or reorder nav items.
  - **5 card styles** (plain, outlined, raised, glass, title overlay), 4 hover effects, 4 sizes, 3 spacing densities.
  - **Rotating hero banner** (full, compact, or off) from any catalog, with adjustable rotation.
  - **Home rows you design**: drag to reorder, rename, and show each as posters, wide backdrops, or a Top 10 with rank numerals.
  - **Title pages**: full-bleed backdrop with logo, a big Play / Resume button, cast with photos, trailers, and details; cinematic or classic layout, backdrop strength, episodes as list or grid.
  - **Backgrounds**: your own image with dim and blur, or animated aurora / bokeh.
  - **Custom CSS** with a cheat sheet, and a **theme library**: save looks, share them as `.ripplestyle` files, import others'.
- **Seamless window**: Ripple draws its own themed title bar (or switch back to the Windows one in Settings).
- **Drag to scroll**: click and drag any row to pan through it, with momentum.
- **Discover** with type tabs, catalog picker, genre filter, and infinite scroll.
- **Search** across every searchable catalog at once, with results streaming in as each addon answers.
- **Smart stream list.** Streams appear as each addon responds, with quality, size, and HDR/DV/REMUX/cached tags. Sort by quality, size, or addon order; filter by quality, hide CAM releases, hide keywords, or show direct links only. Per-addon filter pills.
- **Built-in player.** Videos play inside Ripple (powered by mpv, so MKV, HEVC, HDR and surround audio all work) with Ripple's own controls: seek bar with buffer, one clean Audio & subtitles panel (real language names, addon names instead of file ids, SDH / Forced / Commentary tags, your languages first, a search box for long lists), subtitle size, speed with a fine slider, fullscreen, keyboard shortcuts, and resume where you left off. Subtitles from subtitle addons in your languages are added automatically.
- **Binge mode.** A "Next episode" card near the credits with a countdown, using the same release (bingeGroup), addon and quality you were watching. Skip intro / recap buttons from the file's chapters and AniSkip (anime), or auto-skip.
- **Remembers each show**: audio language, subtitle track and preferred source, so the next episode starts the way you like it.
- **Player extras**: chapter marks on the seek bar, Fit / Fill / Stretch picture (remembered), audio sync, screenshots to Pictures › Ripple, and a "stats for nerds" panel (resolution, HDR, codecs, bitrate, buffer, dropped frames).
- **Up next** on Home: the next unwatched episode of every show you follow, one click to play. **Because you watched…** rows recommend from what you actually finished (TMDB key).
- **Trailers** play in-app (Trailer button on title pages), and the Home banner can play them muted (Customize → Home).
- **More ratings**: IMDb, Rotten Tomatoes, Metacritic and TMDB on title pages (Rotten Tomatoes/Metacritic need a free OMDb key in Settings → Integrations).
- **Keep next episodes downloaded**: quietly downloads the next 1–3 episodes of shows you're watching.
- **Your stats**: watch time, top shows and movies, favorite genres, streaks, biggest binge and when you watch, by month, year or all time. **Import history** adds past watching from a list (marks it watched and feeds Up next).
- **Downloads**: save episodes and movies (direct, debrid or torrent) to watch offline. Resumable, with a Downloads page, "On this PC" at the top of the source list, a folder setting, and optional delete-after-watching.
- **Switches sources by itself**: if a source fails or stalls, Ripple tries the next best one (same release and quality first) and carries on from the same second.
- **Seek bar previews**: hover the seek bar to see that moment of the video.
- **Windows media controls**: what's playing shows in the Windows media overlay, and keyboard play/pause/next keys work even when Ripple isn't focused.
- **F11** toggles fullscreen anywhere.
- **Phone remote**: turn it on in Settings → Playback and scan the QR code with your phone (same Wi-Fi, nothing to install). Play, pause, seek, volume, subtitles and audio, next episode, skip intro, fullscreen and Surprise me, with the poster and a live clock.
- **Cast to TV**: the cast button at the top of the player sends what's playing to a Chromecast, a TV with Chromecast built in, or a DLNA smart TV (most Samsung, LG, Sony and Panasonic TVs), with play, pause, seek and volume from Ripple. Built-in torrents and streams that need headers are relayed through your PC, and the next episode follows to the TV.
- **OpenSubtitles**: with a free API key (Settings → Integrations), Ripple adds the best match by itself when no addon has subtitles in your languages, and the subtitle menu gets an OpenSubtitles search. Sign in for 20 downloads a day instead of 5.
- **Surprise me** (dice in the navigation, and on Discover and Library): picks something random from your library or any catalog, filtered by movies or shows, genre, years, IMDb rating, movie length and only what you haven't watched, with a random-episode option for shows and a Play right away switch.
- **Pause screen**: a beat after you pause, the picture dims and shows the show's logo, season and episode, title, rating, year, genres, time left, "Ends at" and the episode's description, plus an Up next card.
- **Next episode & Episodes panel**: a Next button (hover for a preview of the episode) and an Episodes panel (`E`) with seasons, thumbnails, your progress and watched marks; click any episode to play it.
- **Player customization** (Customize → Player, also from the player's ⋯ menu, live over the video): player accent color, thin or thick seek bar, regular or large buttons, see-through or solid menus, skip-button and arrow-key amounts, scroll wheel (volume / seek / nothing), double-click (fullscreen / seek sides / nothing), how fast controls hide, and an "Ends at" time.
- **More look options**: animation speed, thin or hidden scrollbars, and 12- or 24-hour clock.
- **AI subtitles from Caption.** If [Caption](https://github.com/larosa023/Caption) is running, Ripple hands it the stream and Caption makes subtitles from the video's own audio on your GPU, ahead of playback, so they're timed to the word even when no addon has subtitles. They appear as "AI subtitles" in the Audio & subtitles panel (turned on automatically unless you picked others) and keep filling in as you watch. Everything stays on your PC. Settings → Playback → AI subtitles from Caption.
- **Subtitle styling**: font, size, color, outline / shadow / box (with adjustable opacity), position, and a sync offset (`Z`/`X`) in the player.
- **Mini player** (optional): shrink the video to a corner and keep browsing.
- **Built-in torrent streaming.** P2P (torrent) streams play directly, with no Stremio Service needed: Ripple downloads only the file you're watching, prioritises what's about to play, shows peers and speed while it buffers, and deletes everything when you stop. (Prefer a Stremio streaming server? Switch in Settings → Playback.)
- **Opens instantly.** Home rows and title pages are kept on disk and shown immediately on launch while fresh copies load in the background.
- **People, collections and recommendations** (with a free TMDB key): click any cast member for their page and filmography, see the rest of a movie's franchise in order, and "More like this" on every title. Search finds people too, and remembers your recent searches.
- **New episode alerts**: a Windows notification when a show you follow gets a new episode, and a count on Calendar.
- **Live TV** from M3U / M3U8 playlists: add one by link, from a file, or with an Xtream Codes login. Channels are grouped like your provider groups them, with search, favorites, recently watched, and hideable groups. Add an XMLTV guide (`.xml` or `.xml.gz`, picked up automatically when the playlist names one) to see what's on now and next. Channel-specific user agents and referrers (`#EXTVLCOPT`, `#EXTHTTP`, `url|User-Agent=…`) are honored. In the player: `Page Up`/`Page Down` to flip channels, `G` for the channel list, and a Go live button after pausing. Link playlists refresh every 12 hours.
- **Calendar** of new and upcoming episodes for the shows in your library.
- **Integrations**: TMDB (cast photos, episode ratings), a Series Graph-style ratings heatmap on every show, Letterboxd (film links, diary import, CSV export), and an optional Discord "Watching" status.
- **Or an external player** (mpv, VLC, or any player you choose) if you prefer.
- **Library**: saved titles, watch history, watched episodes. Right-click any poster for quick actions (add to library, mark watched, remove from Continue watching, open on IMDb or Letterboxd); right-click an episode to mark everything up to it, or a whole season, as watched.
- **Feels like a desktop app**: reopens at the same size and position, opening it again focuses the running window, Back returns you to where you were scrolled, and mouse Back/Forward buttons work everywhere (Back also closes the player).
- **Built-in updates.** Ripple checks GitHub Releases on launch and offers a one-click upgrade when a newer version is published.
- **Backup & restore** all settings, addons, and library to a single file.
- **Keyboard:** `Ctrl+K` or `/` to search, `Alt+←` to go back. In the player: `Space` play/pause, `←/→` seek 5s (`Shift` for 3×, `J/L` 10s; both adjustable), `↑/↓` volume, `M` mute, `F` fullscreen, `C` subtitles, `[ ]` speed, `0–9` jump, `S` skip intro, `Shift+N` next episode, `Z/X` subtitle sync, `Shift+Z/X` audio sync, `A` fit/fill/stretch, `P` screenshot, `I` stats, `?` all shortcuts, scroll wheel for volume, click the clock for time remaining, `Esc` back.

## Install

Grab the latest installer from [Releases](../../releases) (the `.exe` is the one to grab).

You'll also want a player. Ripple's built-in player uses mpv behind the scenes, and installs it for you in one click the first time you play something. Or install it yourself:

```powershell
winget install mpv
```

For torrent (P2P) streams, run [Stremio Service](https://github.com/Stremio/stremio-service) so the streaming server is available at `http://127.0.0.1:11470`. Debrid and direct HTTP streams don't need it.

## Develop

Requirements: Node 20+, Rust (stable), and on Windows the WebView2 runtime (preinstalled on Windows 10/11).

```bash
npm install
npm run tauri dev     # run the app with hot reload
npm run tauri build   # produce the installer in src-tauri/target/release/bundle
npm run check         # type-check
```

`npm run dev` also runs the UI in a normal browser for quick styling work, though some addons block browser requests (CORS) and playback just opens the stream URL.

### Project layout

```
src/
  lib/stremio/    addon protocol client, account import, stream parsing/sorting
  lib/stores/     settings, addons, library, router (persisted, Svelte 5 runes)
  lib/theme/      look store, presets, fonts, theme files
  lib/iptv/       M3U and XMLTV parsing, Live TV playlists, channel playback
  lib/components/ nav, hero, posters, catalog rows, stream list, Customize studio
  routes/         Home, Discover, Search, Detail, Library, Live TV, Calendar, Addons, Settings
src-tauri/        Rust shell: HTTP (no CORS), embedded mpv (--wid + JSON IPC), external player launcher, updater
```

Releases: every push to `main` builds the Windows installers and publishes them to a GitHub Release named after the version in `src-tauri/tauri.conf.json`. Bump the version (also in `package.json` and `src-tauri/Cargo.toml`) to cut a new release; installed copies will then offer the update. Pushes without a version bump don't trigger updates.

## Disclaimer

Ripple is a client only. It does not host, index, or provide any content; what you can watch depends entirely on the addons you choose to install.
