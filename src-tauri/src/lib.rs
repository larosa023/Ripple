mod cast;
mod discord;
mod downloads;
mod embed;
mod isle;
mod lan;
mod media;
mod player;
mod subsync;
mod thumbs;
mod torrent;
mod updater;

pub fn run() {
    use tauri::Manager;
    use tauri_plugin_window_state::StateFlags;

    tauri::Builder::default()
        // Opening Ripple again focuses the window that's already running instead of starting a second copy.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        // Reopen at the same size and place (and maximized if it was). Fullscreen and title-bar
        // style are left to Ripple so a video left fullscreen doesn't reopen fullscreen.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            if let Ok(dir) = app.path().app_cache_dir() {
                torrent::init(dir);
            }
            // The window is transparent so mpv's video can show through the page, but the
            // page itself only needs to be see-through while a video plays. Until then (and
            // during resizes, before the page has painted) WebView2 fills with a solid color,
            // so the desktop never shows through. The page switches this as playback starts
            // and stops, and keeps it in step with the theme.
            media::init(app.handle());
            isle::init(app.handle());
            lan::init(app.handle());
            if let Ok(dir) = app.path().app_data_dir() {
                downloads::init(dir);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_background_color(Some(tauri::window::Color(11, 13, 18, 255)));
                keep_on_screen(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            player::play_external,
            player::detect_players,
            player::install_mpv,
            embed::player_start,
            embed::player_command,
            embed::player_stop,
            updater::check_update,
            updater::install_update,
            discord::discord_set,
            torrent::torrent_stream,
            torrent::torrent_status,
            torrent::torrent_stop_all,
            thumbs::player_thumb,
            subsync::subsync_read,
            media::media_info,
            media::media_state,
            media::media_clear,
            isle::isle_next,
            downloads::download_add,
            downloads::download_list,
            downloads::download_pause,
            downloads::download_resume,
            downloads::download_remove,
            downloads::download_reveal,
            lan::remote_start,
            lan::remote_stop,
            lan::remote_state,
            cast::cast_discover,
            cast::cast_play,
            cast::cast_status,
            cast::cast_control,
            cast::cast_stop
        ])
        .build(tauri::generate_context!())
        .expect("error while building Ripple")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                embed::shutdown();
                discord::shutdown();
                torrent::shutdown();
                cast::shutdown();
            }
        });
}

/// If the saved window size and place would put Ripple bigger than the screen or hanging off
/// it (older versions could leave it that way after closing a video while maximized), bring it
/// back: at most the screen's work area, centered on it.
fn keep_on_screen(w: &tauri::WebviewWindow) {
    if w.is_maximized().unwrap_or(false) || w.is_fullscreen().unwrap_or(false) {
        return;
    }
    let (Ok(Some(mon)), Ok(pos), Ok(size)) = (w.current_monitor(), w.outer_position(), w.outer_size()) else {
        return;
    };
    let area = mon.work_area();
    let (ax, ay) = (area.position.x, area.position.y);
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let slack = 16; // window shadows sit a few pixels outside the frame
    let too_big = size.width as i32 > aw + slack || size.height as i32 > ah + slack;
    let off = pos.x < ax - slack
        || pos.y < ay - slack
        || pos.x + size.width as i32 > ax + aw + slack
        || pos.y + size.height as i32 > ay + ah + slack;
    if !too_big && !off {
        return;
    }
    let width = (size.width as i32).min(aw * 9 / 10).max(900) as u32;
    let height = (size.height as i32).min(ah * 9 / 10).max(560) as u32;
    let _ = w.set_size(tauri::PhysicalSize::new(width, height));
    let _ = w.set_position(tauri::PhysicalPosition::new(
        ax + (aw - width as i32).max(0) / 2,
        ay + (ah - height as i32).max(0) / 2,
    ));
}
