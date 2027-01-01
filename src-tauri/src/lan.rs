//! Ripple's small server on the home network, for two things that need to reach this PC from
//! another device:
//!
//! - **Phone remote**: a phone on the same Wi-Fi opens a page (from the QR code in Settings) and
//!   controls the player. The page gets live state over server-sent events and sends commands,
//!   which are handed to the app as `remote://cmd` events. Everything under `/api` and the page
//!   itself need the secret key that's in the QR code.
//! - **Casting**: a TV or Chromecast can't open `127.0.0.1` streams (built-in torrents) or add the
//!   headers some addons need, so Ripple relays the video under `/cast/<id>/…`. Each shared video
//!   gets a random id, and the list is cleared when casting stops.
//!
//! Only devices on the local network are answered. The server runs only while the phone remote
//! is on or something is being cast.

use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::tcp::OwnedWriteHalf;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

const REMOTE_PAGE: &str = include_str!("remote.html");
/// Port tried first, so a phone that saved the page keeps working after a restart.
pub const DEFAULT_PORT: u16 = 47810;

#[derive(Clone)]
pub(crate) struct Media {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub mime: String,
}

struct Server {
    port: u16,
    task: tauri::async_runtime::JoinHandle<()>,
}

struct State {
    server: Option<Server>,
    /// Secret in the QR code; None while the phone remote is off.
    key: Option<String>,
    media: Option<HashMap<String, Media>>,
}

static STATE: Mutex<State> = Mutex::new(State { server: None, key: None, media: None });
static APP: OnceLock<AppHandle> = OnceLock::new();
static PLAYER_STATE: OnceLock<watch::Sender<String>> = OnceLock::new();

fn player_state() -> &'static watch::Sender<String> {
    PLAYER_STATE.get_or_init(|| watch::channel(String::from("{\"active\":false}")).0)
}

pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

/// A random hex id (128 bits) from the OS-seeded hasher, with no extra crates.
pub(crate) fn random_id() -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let mut out = String::new();
    for _ in 0..2 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(N.fetch_add(1, Ordering::Relaxed));
        h.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// This PC's address on the home network (the one its default route uses). Nothing is sent:
/// connecting a UDP socket only picks the route.
pub(crate) fn lan_ip() -> Option<Ipv4Addr> {
    for probe in ["8.8.8.8:80", "192.168.1.1:80", "10.0.0.1:80"] {
        let Ok(sock) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) else { continue };
        if sock.connect(probe).is_err() {
            continue;
        }
        if let Ok(SocketAddr::V4(a)) = sock.local_addr() {
            if !a.ip().is_unspecified() && !a.ip().is_loopback() {
                return Some(*a.ip());
            }
        }
    }
    None
}

/// Loopback and private (home network) addresses only.
fn is_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_loopback() || v.is_private() || v.is_link_local(),
        IpAddr::V6(v) => {
            if let Some(v4) = v.to_ipv4_mapped() {
                return v4.is_loopback() || v4.is_private() || v4.is_link_local();
            }
            let s = v.segments()[0];
            v.is_loopback() || (s & 0xfe00) == 0xfc00 || (s & 0xffc0) == 0xfe80
        }
    }
}

/// Starts the server if it isn't running, preferring `port`. Returns the port it listens on.
async fn ensure_server(port: u16) -> Result<u16, String> {
    if let Some(s) = STATE.lock().unwrap().server.as_ref() {
        return Ok(s.port);
    }
    let listener = match TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).await.map_err(|e| format!("Couldn't open the network port: {e}"))?,
    };
    let bound = listener.local_addr().map_err(|e| e.to_string())?.port();
    let task = tauri::async_runtime::spawn(serve(listener));
    let mut st = STATE.lock().unwrap();
    if let Some(s) = st.server.as_ref() {
        // Started twice at once: keep the first.
        task.abort();
        return Ok(s.port);
    }
    st.server = Some(Server { port: bound, task });
    Ok(bound)
}

/// Stops the server once nothing needs it.
fn stop_if_idle() {
    let mut st = STATE.lock().unwrap();
    if st.key.is_none() && st.media.as_ref().map_or(true, |m| m.is_empty()) {
        if let Some(s) = st.server.take() {
            s.task.abort();
        }
    }
}

// ---------- phone remote ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    url: String,
    ip: String,
    port: u16,
}

#[tauri::command]
pub async fn remote_start(key: String, port: Option<u16>) -> Result<RemoteInfo, String> {
    let key = key.trim().to_string();
    if key.len() < 16 || !key.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Bad remote key".into());
    }
    STATE.lock().unwrap().key = Some(key.clone());
    let port = match ensure_server(port.unwrap_or(DEFAULT_PORT)).await {
        Ok(p) => p,
        Err(e) => {
            STATE.lock().unwrap().key = None;
            return Err(e);
        }
    };
    let ip = lan_ip().ok_or("This PC doesn't seem to be on a network. Connect to Wi-Fi or Ethernet and try again.")?;
    Ok(RemoteInfo { url: format!("http://{ip}:{port}/?k={key}"), ip: ip.to_string(), port })
}

#[tauri::command]
pub fn remote_stop() {
    STATE.lock().unwrap().key = None;
    stop_if_idle();
}

/// The player's state as JSON, sent by the app whenever it changes. Phones get it live.
#[tauri::command]
pub fn remote_state(state: String) {
    if state.len() <= 256 * 1024 {
        player_state().send_replace(state);
    }
}

// ---------- casting ----------

/// Makes a video reachable from the TV. Returns the address to hand to it.
pub(crate) async fn share_media(media: Media, file_name: &str) -> Result<String, String> {
    let ip = lan_ip().ok_or("This PC doesn't seem to be on a network.")?;
    let id = random_id();
    STATE.lock().unwrap().media.get_or_insert_with(HashMap::new).insert(id.clone(), media);
    let port = match ensure_server(DEFAULT_PORT).await {
        Ok(p) => p,
        Err(e) => {
            if let Some(m) = STATE.lock().unwrap().media.as_mut() {
                m.remove(&id);
            }
            return Err(e);
        }
    };
    let name: String = file_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .take(80)
        .collect();
    let name = if name.is_empty() { "video".to_string() } else { name };
    Ok(format!("http://{ip}:{port}/cast/{id}/{name}"))
}

pub(crate) fn unshare_all() {
    STATE.lock().unwrap().media = None;
    stop_if_idle();
}

// ---------- HTTP ----------

async fn serve(listener: TcpListener) {
    loop {
        let Ok((sock, addr)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        if !is_local(addr.ip()) {
            continue;
        }
        let _ = sock.set_nodelay(true);
        tauri::async_runtime::spawn(async move {
            let _ = handle(sock).await;
        });
    }
}

struct Head {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: Vec<(String, String)>,
}

impl Head {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                match hex {
                    Some(v) => {
                        out.push(v);
                        i += 3;
                    }
                    None => {
                        out.push(b'%');
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_target(target: &str) -> (String, HashMap<String, String>) {
    let (path, q) = target.split_once('?').unwrap_or((target, ""));
    let query = q
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (pct_decode(k), pct_decode(v))
        })
        .collect();
    (path.to_string(), query)
}

async fn read_head(rd: &mut BufReader<tokio::net::tcp::OwnedReadHalf>) -> std::io::Result<Option<Head>> {
    let mut line = String::new();
    if rd.read_line(&mut line).await? == 0 {
        return Ok(None);
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let (path, query) = parse_target(parts.next().unwrap_or("/"));
    let mut headers = Vec::new();
    let mut total = line.len();
    loop {
        let mut h = String::new();
        let n = rd.read_line(&mut h).await?;
        total += n;
        if n == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if total > 16_384 || headers.len() > 64 {
            return Ok(None);
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    Ok(Some(Head { method, path, query, headers }))
}

async fn respond(wr: &mut OwnedWriteHalf, status: &str, headers: &[(&str, &str)], body: &[u8]) -> std::io::Result<()> {
    let mut out = format!("HTTP/1.1 {status}\r\nConnection: close\r\nCache-Control: no-store\r\n");
    for (k, v) in headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str(&format!("Content-Length: {}\r\n\r\n", body.len()));
    wr.write_all(out.as_bytes()).await?;
    if !body.is_empty() {
        wr.write_all(body).await?;
    }
    wr.flush().await
}

/// Compares without stopping at the first difference.
fn same_key(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

async fn handle(sock: TcpStream) -> std::io::Result<()> {
    let (rd, mut wr) = sock.into_split();
    let mut rd = BufReader::new(rd);
    let Ok(Ok(Some(head))) = tokio::time::timeout(Duration::from_secs(10), read_head(&mut rd)).await else {
        return Ok(());
    };

    if let Some(rest) = head.path.strip_prefix("/cast/") {
        let id = rest.split('/').next().unwrap_or("");
        let media = STATE.lock().unwrap().media.as_ref().and_then(|m| m.get(id).cloned());
        let Some(media) = media else { return respond(&mut wr, "404 Not Found", &[], b"").await };
        let is_head = head.method == "HEAD";
        if head.method != "GET" && !is_head {
            return respond(&mut wr, "405 Method Not Allowed", &[], b"").await;
        }
        return relay(&mut wr, &media, head.header("range"), is_head).await;
    }

    let key = STATE.lock().unwrap().key.clone();
    let authorized = match (&key, head.query.get("k")) {
        (Some(k), Some(given)) => same_key(k, given),
        _ => false,
    };

    match (head.method.as_str(), head.path.as_str()) {
        ("GET", "/") | ("GET", "/remote") => {
            if !authorized {
                let msg = if key.is_none() {
                    "The phone remote is turned off. Turn it on in Ripple: Settings → Playback → Phone remote."
                } else {
                    "This link is out of date. Scan the QR code in Ripple again (Settings → Playback → Phone remote)."
                };
                let page = format!(
                    "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><title>Ripple</title><body style='font:16px system-ui;background:#0b0d12;color:#e8eaf0;display:grid;place-items:center;min-height:90vh;text-align:center;padding:24px'><p>{msg}</p>"
                );
                return respond(&mut wr, "403 Forbidden", &[("Content-Type", "text/html; charset=utf-8")], page.as_bytes()).await;
            }
            respond(
                &mut wr,
                "200 OK",
                &[("Content-Type", "text/html; charset=utf-8"), ("X-Frame-Options", "DENY"), ("Referrer-Policy", "no-referrer")],
                REMOTE_PAGE.as_bytes(),
            )
            .await
        }
        ("GET", "/api/state") if authorized => {
            let s = player_state().borrow().clone();
            respond(&mut wr, "200 OK", &[("Content-Type", "application/json")], s.as_bytes()).await
        }
        ("GET", "/api/events") if authorized => events(&mut wr).await,
        ("POST", "/api/cmd") if authorized => {
            let len: usize = head.header("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
            if len == 0 || len > 4096 {
                return respond(&mut wr, "400 Bad Request", &[], b"").await;
            }
            let mut body = vec![0u8; len];
            if tokio::time::timeout(Duration::from_secs(5), rd.read_exact(&mut body)).await.is_err() {
                return Ok(());
            }
            let Ok(cmd) = serde_json::from_slice::<serde_json::Value>(&body) else {
                return respond(&mut wr, "400 Bad Request", &[], b"").await;
            };
            if !cmd.get("action").is_some_and(|a| a.is_string()) {
                return respond(&mut wr, "400 Bad Request", &[], b"").await;
            }
            if let Some(app) = APP.get() {
                let _ = app.emit("remote://cmd", cmd);
            }
            respond(&mut wr, "204 No Content", &[], b"").await
        }
        (_, p) if p.starts_with("/api/") => respond(&mut wr, "403 Forbidden", &[], b"").await,
        _ => respond(&mut wr, "404 Not Found", &[], b"").await,
    }
}

/// Live player state for the phone: one event now, then one per change.
async fn events(wr: &mut OwnedWriteHalf) -> std::io::Result<()> {
    wr.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: keep-alive\r\nX-Accel-Buffering: no\r\n\r\nretry: 1500\n\n").await?;
    let mut rx = player_state().subscribe();
    loop {
        let s = rx.borrow_and_update().clone();
        wr.write_all(format!("data: {}\n\n", s.replace('\n', " ")).as_bytes()).await?;
        wr.flush().await?;
        loop {
            tokio::select! {
                r = rx.changed() => {
                    if r.is_err() { return Ok(()); }
                    break;
                }
                _ = tokio::time::sleep(Duration::from_secs(15)) => {
                    // Keeps phones and routers from dropping a quiet connection.
                    wr.write_all(b": ping\n\n").await?;
                    wr.flush().await?;
                }
            }
            // The phone remote was turned off: end the stream.
            if STATE.lock().unwrap().key.is_none() {
                return Ok(());
            }
        }
        if STATE.lock().unwrap().key.is_none() {
            return Ok(());
        }
    }
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .user_agent("Ripple")
            .build()
            .unwrap_or_default()
    })
}

/// DLNA renderers (TVs) look for these before they'll play, and seek with byte ranges.
const DLNA_HEADERS: [(&str, &str); 2] = [
    ("transferMode.dlna.org", "Streaming"),
    ("contentFeatures.dlna.org", "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"),
];

/// Passes the video through to the TV, range requests included, so seeking works.
async fn relay(wr: &mut OwnedWriteHalf, media: &Media, range: Option<&str>, head_only: bool) -> std::io::Result<()> {
    let build = |method: reqwest::Method| {
        let mut req = client().request(method, &media.url);
        for (k, v) in &media.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(r) = range {
            req = req.header(reqwest::header::RANGE, r);
        }
        req
    };
    let mut resp = match build(if head_only { reqwest::Method::HEAD } else { reqwest::Method::GET }).send().await {
        Ok(r) => r,
        Err(_) => return respond(wr, "502 Bad Gateway", &[], b"").await,
    };
    // Some hosts refuse HEAD: ask with GET instead and send only the headers.
    if head_only && !resp.status().is_success() {
        resp = match build(reqwest::Method::GET).send().await {
            Ok(r) => r,
            Err(_) => return respond(wr, "502 Bad Gateway", &[], b"").await,
        };
    }
    let status = resp.status();
    let line = match status.as_u16() {
        200 => "200 OK",
        206 => "206 Partial Content",
        416 => "416 Range Not Satisfiable",
        404 => return respond(wr, "404 Not Found", &[], b"").await,
        _ => return respond(wr, "502 Bad Gateway", &[], b"").await,
    };
    let h = resp.headers();
    let upstream_type = h.get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let ctype = if upstream_type.is_empty() || upstream_type.starts_with("application/octet-stream") || upstream_type.starts_with("binary/") {
        media.mime.clone()
    } else {
        upstream_type.to_string()
    };
    let mut out = format!("HTTP/1.1 {line}\r\nConnection: close\r\nAccept-Ranges: bytes\r\nContent-Type: {ctype}\r\n");
    if let Some(len) = h.get(reqwest::header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()) {
        out.push_str(&format!("Content-Length: {len}\r\n"));
    }
    if let Some(cr) = h.get(reqwest::header::CONTENT_RANGE).and_then(|v| v.to_str().ok()) {
        out.push_str(&format!("Content-Range: {cr}\r\n"));
    }
    for (k, v) in DLNA_HEADERS {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str("\r\n");
    wr.write_all(out.as_bytes()).await?;
    if head_only {
        return wr.flush().await;
    }
    let mut body = resp.bytes_stream();
    while let Some(chunk) = body.next().await {
        let Ok(chunk) = chunk else { break };
        // The TV hung up (a seek, or casting stopped): stop reading at once.
        if wr.write_all(&chunk).await.is_err() {
            break;
        }
    }
    let _ = wr.flush().await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_addresses_only() {
        assert!(is_local("192.168.1.20".parse().unwrap()));
        assert!(is_local("10.0.0.5".parse().unwrap()));
        assert!(is_local("172.20.1.1".parse().unwrap()));
        assert!(is_local("127.0.0.1".parse().unwrap()));
        assert!(is_local("fe80::1".parse().unwrap()));
        assert!(is_local("::ffff:192.168.0.2".parse().unwrap()));
        assert!(!is_local("8.8.8.8".parse().unwrap()));
        assert!(!is_local("2001:4860::8888".parse().unwrap()));
    }

    #[test]
    fn query_parsing() {
        let (p, q) = parse_target("/api/state?k=abc123&x=a%20b+c");
        assert_eq!(p, "/api/state");
        assert_eq!(q.get("k").map(String::as_str), Some("abc123"));
        assert_eq!(q.get("x").map(String::as_str), Some("a b c"));
        assert_eq!(pct_decode("100%"), "100%");
        assert_eq!(pct_decode("%zz"), "%zz");
    }

    /// End to end on this machine: a fake video host, the relay in front of it (with a range
    /// request and the stream's own header passed through), the phone's state and its key check.
    #[test]
    fn relay_and_remote_api() {
        tauri::async_runtime::block_on(async {
            let up = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let up_port = up.local_addr().unwrap().port();
            tauri::async_runtime::spawn(async move {
                while let Ok((sock, _)) = up.accept().await {
                    tauri::async_runtime::spawn(async move {
                        let (rd, mut wr) = sock.into_split();
                        let mut rd = BufReader::new(rd);
                        let head = read_head(&mut rd).await.unwrap().unwrap();
                        if head.header("x-test") != Some("yes") {
                            let _ = respond(&mut wr, "403 Forbidden", &[], b"").await;
                            return;
                        }
                        let body: Vec<u8> = (0..=255u8).collect();
                        match head.header("range").and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.split_once('-')) {
                            Some((a, b)) => {
                                let (a, b): (usize, usize) = (a.parse().unwrap(), b.parse().unwrap());
                                let cr = format!("bytes {a}-{b}/256");
                                let _ = respond(&mut wr, "206 Partial Content", &[("Content-Type", "application/octet-stream"), ("Content-Range", &cr)], &body[a..=b]).await;
                            }
                            None => {
                                let _ = respond(&mut wr, "200 OK", &[("Content-Type", "application/octet-stream")], &body).await;
                            }
                        }
                    });
                }
            });

            let key = "a".repeat(32);
            STATE.lock().unwrap().key = Some(key.clone());
            let port = ensure_server(0).await.unwrap();
            let shared = share_media(
                Media { url: format!("http://127.0.0.1:{up_port}/v.mp4"), headers: vec![("X-Test".into(), "yes".into())], mime: "video/mp4".into() },
                "My Show S01E02.mp4",
            )
            .await
            .unwrap();
            assert!(shared.ends_with("/My_Show_S01E02.mp4"), "{shared}");
            let path = &shared[shared.find("/cast/").unwrap()..];
            let c = reqwest::Client::builder().no_proxy().build().unwrap();
            let base = format!("http://127.0.0.1:{port}");

            let r = c.get(format!("{base}{path}")).header("Range", "bytes=10-19").send().await.unwrap();
            assert_eq!(r.status().as_u16(), 206);
            assert_eq!(r.headers()["content-range"], "bytes 10-19/256");
            assert_eq!(r.headers()["content-type"], "video/mp4");
            assert!(r.headers().contains_key("contentfeatures.dlna.org"));
            assert_eq!(r.bytes().await.unwrap().to_vec(), (10..=19u8).collect::<Vec<_>>());

            let r = c.get(format!("{base}{path}")).send().await.unwrap();
            assert_eq!(r.status().as_u16(), 200);
            assert_eq!(r.bytes().await.unwrap().len(), 256);
            assert_eq!(c.head(format!("{base}{path}")).send().await.unwrap().status().as_u16(), 200);
            assert_eq!(c.get(format!("{base}/cast/nope/x.mp4")).send().await.unwrap().status().as_u16(), 404);

            remote_state(r#"{"active":true,"title":"Test"}"#.into());
            let r = c.get(format!("{base}/api/state?k={key}")).send().await.unwrap();
            assert_eq!(r.status().as_u16(), 200);
            assert_eq!(r.text().await.unwrap(), r#"{"active":true,"title":"Test"}"#);
            assert_eq!(c.get(format!("{base}/api/state?k=wrong")).send().await.unwrap().status().as_u16(), 403);
            assert_eq!(c.get(format!("{base}/?k=wrong")).send().await.unwrap().status().as_u16(), 403);
            let page = c.get(format!("{base}/?k={key}")).send().await.unwrap().text().await.unwrap();
            assert!(page.contains("Ripple remote"));

            let mut ev = c.get(format!("{base}/api/events?k={key}")).send().await.unwrap();
            let mut got = String::new();
            for _ in 0..5 {
                if let Ok(Ok(Some(chunk))) = tokio::time::timeout(Duration::from_secs(3), ev.chunk()).await {
                    got.push_str(&String::from_utf8_lossy(&chunk));
                }
                if got.contains("data: ") {
                    break;
                }
            }
            assert!(got.contains(r#"data: {"active":true,"title":"Test"}"#), "{got}");
            drop(ev);

            unshare_all();
            remote_stop();
            assert!(STATE.lock().unwrap().server.is_none());
        });
    }

    #[test]
    fn ids_are_random_hex() {
        let a = random_id();
        let b = random_id();
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
        assert!(same_key(&a, &a.clone()));
        assert!(!same_key(&a, &b));
    }
}
