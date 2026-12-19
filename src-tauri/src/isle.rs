//! Ripple on Isle (github.com/larosa023/Isle), the Dynamic Island for Windows, while it's running:
//! the "Next episode" card shows on the island too, with its countdown (Isle ticks it by itself)
//! and Play now / Cancel. Everything stays on this PC (127.0.0.1); button presses come back
//! through a tiny listener on a random local port and go to the page as `isle://next` events.

use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};

static PORT: AtomicU16 = AtomicU16::new(0);
static SHOWN: AtomicBool = AtomicBool::new(false);
static SECRET: OnceLock<String> = OnceLock::new();
static EMIT: OnceLock<Box<dyn Fn(&str) + Send + Sync>> = OnceLock::new();

const ID: &str = "next-episode";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextCard {
    /// "S4E6 · The Get Back"
    pub label: String,
    /// The show's name.
    #[serde(default)]
    pub show: String,
    /// https image (the episode still or the show's backdrop).
    #[serde(default)]
    pub thumb: Option<String>,
    /// Seconds until it plays by itself; 0 = waits for a click.
    #[serde(default)]
    pub seconds: f64,
}

/// Starts the listener for Isle's buttons. Call once at startup.
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let _ = EMIT.set(Box::new(move |what: &str| {
        if what == "show" {
            // Clicking the card on the island brings Ripple forward.
            if let Some(w) = app.webview_windows().into_values().next() {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            return;
        }
        let _ = app.emit("isle://next", what.to_string());
    }));
    let _ = SECRET.set(secret());
    std::thread::spawn(listen);
}

fn secret() -> String {
    use std::hash::BuildHasher;
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let a = std::collections::hash_map::RandomState::new().hash_one(t);
    let b = std::collections::hash_map::RandomState::new().hash_one(std::process::id());
    format!("{a:016x}{b:016x}")
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_millis(800))
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap_or_default()
    })
}

/// Isle's API port, from Isle's own settings (47820 unless changed).
fn base() -> String {
    let mut port = 47820u16;
    if let Ok(appdata) = std::env::var("APPDATA") {
        let file = std::path::Path::new(&appdata).join("Isle").join("settings.json");
        if let Some(Value::Object(m)) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
            if let Some(p) = m.iter().find(|(k, _)| k.eq_ignore_ascii_case("ApiPort")).and_then(|(_, v)| v.as_u64()) {
                if (1025..65536).contains(&p) {
                    port = p as u16;
                }
            }
        }
    }
    format!("http://127.0.0.1:{port}")
}

fn callback(action: &str) -> Option<String> {
    let port = PORT.load(Ordering::Relaxed);
    let s = SECRET.get()?;
    (port != 0).then(|| format!("http://127.0.0.1:{port}/isle/{s}/{action}"))
}

/// Shows (or updates) the next-episode card on Isle, or takes it off with `None`.
/// Does nothing when Isle isn't running.
#[tauri::command]
pub fn isle_next(card: Option<NextCard>) {
    match card {
        Some(c) => {
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0);
            let mut body = json!({
                "app": "Ripple",
                "id": ID,
                "title": c.label,
                "subtitle": if c.show.is_empty() { "Next episode".to_string() } else { format!("Next episode \u{00B7} {}", c.show) },
                "glyph": "next",
                "accent": "#4F8CFF",
                "priority": 72,
                "ttl": 600,
                "peek": true,
                "openCallback": callback("show"),
                "actions": [
                    { "label": "Play now", "glyph": "play", "callback": callback("play"), "primary": true, "dismiss": true },
                    { "label": "Cancel", "glyph": "close", "callback": callback("cancel"), "dismiss": true },
                ],
            });
            if c.seconds > 0.0 {
                body["until"] = json!(now + c.seconds * 1000.0);
                body["live"] = json!(true);
            } else {
                body["trailing"] = json!("Next");
            }
            if let Some(t) = c.thumb.filter(|t| t.starts_with("https://") || t.starts_with("http://")) {
                body["image"] = json!(t);
            }
            tauri::async_runtime::spawn(async move {
                let ok = client()
                    .post(format!("{}/v1/activities", base()))
                    .header("content-type", "application/json")
                    .body(body.to_string())
                    .send()
                    .await
                    .map(|r| r.status().is_success())
                    .unwrap_or(false);
                SHOWN.store(ok, Ordering::Relaxed);
            });
        }
        None => {
            if SHOWN.swap(false, Ordering::Relaxed) {
                tauri::async_runtime::spawn(async move {
                    let _ = client().delete(format!("{}/v1/activities/Ripple/{ID}", base())).send().await;
                });
            }
        }
    }
}

fn listen() {
    let Ok(listener) = TcpListener::bind(("127.0.0.1", 0)) else { return };
    if let Ok(addr) = listener.local_addr() {
        PORT.store(addr.port(), Ordering::Relaxed);
    }
    for stream in listener.incoming().flatten() {
        std::thread::spawn(move || handle(stream));
    }
}

fn handle(mut stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf).unwrap_or(0);
    let head = String::from_utf8_lossy(&buf[..n]).to_string();
    let first = head.lines().next().unwrap_or("");
    let mut parts = first.split(' ');
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    // Only POSTs without a browser Origin, i.e. from Isle itself, with this run's secret.
    let from_page = head.lines().any(|l| l.to_ascii_lowercase().starts_with("origin:"));
    let prefix = format!("/isle/{}/", SECRET.get().map(String::as_str).unwrap_or("-"));
    let action = path.strip_prefix(&prefix).filter(|_| method == "POST" && !from_page);
    let ok = matches!(action, Some("play" | "cancel" | "show"));
    let status = if ok { "204 No Content" } else { "404 Not Found" };
    let _ = stream.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
    if let (true, Some(a)) = (ok, action) {
        if matches!(a, "play" | "cancel") {
            SHOWN.store(false, Ordering::Relaxed);
        }
        if let Some(emit) = EMIT.get() {
            emit(a);
        }
    }
}
