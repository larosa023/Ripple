//! Cast to TV: finds Chromecasts (and TVs with Chromecast built in) and DLNA TVs on the home
//! network, and plays what's on screen there.
//!
//! - Chromecast: found with mDNS (`_googlecast._tcp`), driven over the Cast v2 protocol (TLS on
//!   port 8009, length-prefixed protobuf frames carrying JSON) with Google's Default Media
//!   Receiver. No Google library is needed.
//! - DLNA / UPnP TVs (Samsung, LG, Sony, Panasonic and many others): found with SSDP, driven with
//!   AVTransport SOAP calls.
//!
//! The video goes through Ripple's home-network relay (see `lan.rs`) whenever the TV couldn't open
//! it directly: built-in torrents, streams that need headers, and everything sent to DLNA TVs.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UdpSocket};
use tokio::sync::mpsc;

use crate::lan::{self, Media};

#[derive(Serialize, Clone, Debug)]
pub struct CastDevice {
    id: String,
    name: String,
    /// "chromecast" or "dlna"
    kind: &'static str,
    model: String,
}

#[derive(Clone, Debug)]
enum Target {
    Chromecast { addr: SocketAddr },
    Dlna { control: String, rendering: Option<String> },
}

static FOUND: Mutex<Option<HashMap<String, (CastDevice, Target)>>> = Mutex::new(None);
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct CastStatus {
    device: String,
    /// loading, playing, paused, buffering, ended, stopped, error
    state: String,
    time: f64,
    duration: f64,
    volume: f64,
    error: String,
}

struct Shared {
    status: CastStatus,
    /// When `status.time` was read, so the clock keeps moving between updates.
    at: Instant,
}

struct Session {
    shared: Arc<Mutex<Shared>>,
    tx: mpsc::UnboundedSender<Cmd>,
}

#[derive(Debug, Clone)]
enum Cmd {
    Play,
    Pause,
    Seek(f64),
    Volume(f64),
    Stop,
}

fn set(shared: &Arc<Mutex<Shared>>, f: impl FnOnce(&mut CastStatus)) {
    let mut s = shared.lock().unwrap();
    f(&mut s.status);
    s.at = Instant::now();
}

// ---------- commands ----------

#[tauri::command]
pub async fn cast_discover() -> Result<Vec<CastDevice>, String> {
    let (cc, dlna) = tokio::join!(discover_chromecasts(), discover_dlna());
    let mut map = HashMap::new();
    for (d, t) in cc.into_iter().chain(dlna) {
        map.insert(d.id.clone(), (d, t));
    }
    let mut list: Vec<CastDevice> = map.values().map(|(d, _)| d.clone()).collect();
    list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.kind.cmp(b.kind)));
    *FOUND.lock().unwrap() = Some(map);
    Ok(list)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastRequest {
    device: String,
    url: String,
    #[serde(default)]
    headers: Vec<(String, String)>,
    title: String,
    #[serde(default)]
    subtitle: String,
    #[serde(default)]
    poster: String,
    #[serde(default)]
    start: f64,
    #[serde(default)]
    file_name: String,
}

#[tauri::command]
pub async fn cast_play(req: CastRequest) -> Result<(), String> {
    cast_stop().await;
    let (dev, target) = FOUND
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|m| m.get(&req.device).cloned())
        .ok_or("That TV isn't on the list any more. Look for TVs again.")?;
    let name_hint = if req.file_name.is_empty() { req.url.split(['?', '#']).next().unwrap_or("").rsplit('/').next().unwrap_or("").to_string() } else { req.file_name.clone() };
    let mime = guess_mime(&name_hint);
    let hls = mime == "application/x-mpegURL";
    let local = is_loopback_url(&req.url);
    let dlna = matches!(target, Target::Dlna { .. });
    // A TV can't open 127.0.0.1 or add headers, and DLNA TVs often can't do https.
    let relay = !hls && (local || !req.headers.is_empty() || dlna);
    let url = if relay {
        lan::share_media(Media { url: req.url.clone(), headers: req.headers.clone(), mime: mime.to_string() }, &name_hint).await?
    } else {
        req.url.clone()
    };
    let shared = Arc::new(Mutex::new(Shared {
        status: CastStatus { device: dev.name.clone(), state: "loading".into(), volume: 1.0, ..Default::default() },
        at: Instant::now(),
    }));
    let (tx, rx) = mpsc::unbounded_channel();
    let media = LoadInfo { url, mime: mime.to_string(), title: req.title, subtitle: req.subtitle, poster: req.poster, start: req.start.max(0.0) };
    match target {
        Target::Chromecast { addr } => {
            let conn = connect_tls(addr).await.map_err(|e| format!("Couldn't connect to {}: {e}", dev.name))?;
            let sh = shared.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = chromecast_session(conn, media, sh.clone(), rx).await {
                    set(&sh, |s| {
                        s.state = "error".into();
                        s.error = e;
                    });
                }
            });
        }
        Target::Dlna { control, rendering } => {
            let sh = shared.clone();
            dlna_load(&control, &media).await.map_err(|e| format!("{} didn't accept the video: {e}", dev.name))?;
            tauri::async_runtime::spawn(async move {
                if let Err(e) = dlna_session(control, rendering, media.start, sh.clone(), rx).await {
                    set(&sh, |s| {
                        s.state = "error".into();
                        s.error = e;
                    });
                }
            });
        }
    }
    *SESSION.lock().unwrap() = Some(Session { shared, tx });
    Ok(())
}

#[tauri::command]
pub fn cast_status() -> Option<CastStatus> {
    let guard = SESSION.lock().unwrap();
    let s = guard.as_ref()?;
    let sh = s.shared.lock().unwrap();
    let mut st = sh.status.clone();
    if st.state == "playing" {
        st.time += sh.at.elapsed().as_secs_f64();
        if st.duration > 0.0 {
            st.time = st.time.min(st.duration);
        }
    }
    Some(st)
}

#[tauri::command]
pub fn cast_control(action: String, value: Option<f64>) -> Result<(), String> {
    let cmd = match action.as_str() {
        "play" => Cmd::Play,
        "pause" => Cmd::Pause,
        "seek" => Cmd::Seek(value.unwrap_or(0.0).max(0.0)),
        "volume" => Cmd::Volume(value.unwrap_or(1.0).clamp(0.0, 1.0)),
        "stop" => Cmd::Stop,
        _ => return Err("Unknown cast action".into()),
    };
    let guard = SESSION.lock().unwrap();
    let s = guard.as_ref().ok_or("Nothing is being cast.")?;
    s.tx.send(cmd).map_err(|_| "The TV isn't connected any more.".to_string())
}

/// Stops playback on the TV and forgets the session.
#[tauri::command]
pub async fn cast_stop() {
    let old = SESSION.lock().unwrap().take();
    if let Some(s) = old {
        let _ = s.tx.send(Cmd::Stop);
        // Let the session send its stop before the relay goes away.
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
    lan::unshare_all();
}

pub fn shutdown() {
    if let Some(s) = SESSION.lock().unwrap().take() {
        let _ = s.tx.send(Cmd::Stop);
    }
}

// ---------- helpers ----------

struct LoadInfo {
    url: String,
    mime: String,
    title: String,
    subtitle: String,
    poster: String,
    start: f64,
}

fn guess_mime(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    let ext = lower.rsplit('.').next().unwrap_or("");
    match ext {
        "m3u8" => "application/x-mpegURL",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "avi" => "video/x-msvideo",
        "ts" | "m2ts" => "video/mp2t",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        _ => "video/mp4",
    }
}

fn is_loopback_url(url: &str) -> bool {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
    let name = if host.starts_with('[') { host.split(']').next().unwrap_or("").trim_start_matches('[') } else { host.split(':').next().unwrap_or("") };
    name.eq_ignore_ascii_case("localhost") || name.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

fn local_v4() -> Ipv4Addr {
    lan::lan_ip().unwrap_or(Ipv4Addr::UNSPECIFIED)
}

fn http() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(6)).user_agent("Ripple/1.0 UPnP/1.0 DLNADOC/1.50").build().unwrap_or_default())
}

// ---------- mDNS (Chromecast discovery) ----------

fn dns_query(name: &str) -> Vec<u8> {
    let mut q = vec![0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for label in name.split('.') {
        q.push(label.len() as u8);
        q.extend_from_slice(label.as_bytes());
    }
    q.push(0);
    q.extend_from_slice(&12u16.to_be_bytes()); // PTR
    q.extend_from_slice(&0x8001u16.to_be_bytes()); // IN, unicast response please
    q
}

fn read_name(buf: &[u8], mut pos: usize) -> Option<(String, usize)> {
    let mut labels: Vec<String> = Vec::new();
    let mut end = None;
    let mut hops = 0;
    loop {
        let len = *buf.get(pos)?;
        if len == 0 {
            return Some((labels.join("."), end.unwrap_or(pos + 1)));
        }
        if len & 0xC0 == 0xC0 {
            let lo = *buf.get(pos + 1)? as usize;
            end.get_or_insert(pos + 2);
            pos = ((len as usize & 0x3F) << 8) | lo;
            hops += 1;
            if hops > 32 {
                return None;
            }
            continue;
        }
        let l = len as usize;
        let s = buf.get(pos + 1..pos + 1 + l)?;
        labels.push(String::from_utf8_lossy(s).into_owned());
        pos += 1 + l;
    }
}

#[derive(Default, Debug)]
struct MdnsFound {
    ptr: Vec<String>,
    srv: HashMap<String, (String, u16)>,
    txt: HashMap<String, HashMap<String, String>>,
    a: HashMap<String, Ipv4Addr>,
    /// Instance name → the address the answer came from, in case no A record was included.
    from: HashMap<String, Ipv4Addr>,
}

fn parse_mdns(buf: &[u8], src: Option<Ipv4Addr>, out: &mut MdnsFound) -> Option<()> {
    if buf.len() < 12 {
        return None;
    }
    let count = |i: usize| u16::from_be_bytes([buf[i], buf[i + 1]]) as usize;
    let (qd, an, ns, ar) = (count(4), count(6), count(8), count(10));
    let mut pos = 12;
    for _ in 0..qd {
        let (_, p) = read_name(buf, pos)?;
        pos = p + 4;
    }
    for _ in 0..(an + ns + ar) {
        let (name, p) = read_name(buf, pos)?;
        let rtype = u16::from_be_bytes([*buf.get(p)?, *buf.get(p + 1)?]);
        let rdlen = u16::from_be_bytes([*buf.get(p + 8)?, *buf.get(p + 9)?]) as usize;
        let rd = p + 10;
        let data = buf.get(rd..rd + rdlen)?;
        match rtype {
            12 => {
                let (target, _) = read_name(buf, rd)?;
                if name.eq_ignore_ascii_case("_googlecast._tcp.local") {
                    if let Some(ip) = src {
                        out.from.insert(target.clone(), ip);
                    }
                    if !out.ptr.contains(&target) {
                        out.ptr.push(target);
                    }
                }
            }
            33 if data.len() >= 6 => {
                let port = u16::from_be_bytes([data[4], data[5]]);
                let (target, _) = read_name(buf, rd + 6)?;
                if let Some(ip) = src {
                    out.from.entry(name.clone()).or_insert(ip);
                }
                out.srv.insert(name, (target, port));
            }
            16 => {
                let mut map = HashMap::new();
                let mut i = 0;
                while i < data.len() {
                    let l = data[i] as usize;
                    if let Some(s) = data.get(i + 1..i + 1 + l) {
                        let s = String::from_utf8_lossy(s);
                        if let Some((k, v)) = s.split_once('=') {
                            map.insert(k.to_ascii_lowercase(), v.to_string());
                        }
                    }
                    i += 1 + l;
                }
                out.txt.insert(name, map);
            }
            1 if data.len() == 4 => {
                out.a.insert(name.to_ascii_lowercase(), Ipv4Addr::new(data[0], data[1], data[2], data[3]));
            }
            _ => {}
        }
        pos = rd + rdlen;
    }
    Some(())
}

async fn discover_chromecasts() -> Vec<(CastDevice, Target)> {
    let mut found = MdnsFound::default();
    let Ok(sock) = UdpSocket::bind((local_v4(), 0)).await else { return vec![] };
    let query = dns_query("_googlecast._tcp.local");
    let group = SocketAddr::from((Ipv4Addr::new(224, 0, 0, 251), 5353));
    let _ = sock.set_multicast_ttl_v4(4);
    let deadline = Instant::now() + Duration::from_millis(2600);
    let mut next_send = Instant::now();
    let mut buf = vec![0u8; 9000];
    while Instant::now() < deadline {
        if Instant::now() >= next_send {
            let _ = sock.send_to(&query, group).await;
            next_send = Instant::now() + Duration::from_millis(900);
        }
        let wait = deadline.min(next_send).saturating_duration_since(Instant::now()).max(Duration::from_millis(10));
        if let Ok(Ok((n, src))) = tokio::time::timeout(wait, sock.recv_from(&mut buf)).await {
            let ip = match src.ip() {
                IpAddr::V4(v) => Some(v),
                _ => None,
            };
            let _ = parse_mdns(&buf[..n], ip, &mut found);
        }
    }
    let mut out = Vec::new();
    for inst in &found.ptr {
        let txt = found.txt.get(inst);
        let (host, port) = found.srv.get(inst).cloned().unwrap_or_default();
        let port = if port == 0 { 8009 } else { port };
        let Some(ip) = found.a.get(&host.to_ascii_lowercase()).copied().or_else(|| found.from.get(inst).copied()) else { continue };
        let name = txt.and_then(|t| t.get("fn")).cloned().unwrap_or_else(|| inst.split("._googlecast").next().unwrap_or("Chromecast").to_string());
        // Cast groups and speakers without a screen can't show video.
        let caps: u32 = txt.and_then(|t| t.get("ca")).and_then(|v| v.parse().ok()).unwrap_or(5);
        if caps & 1 == 0 {
            continue;
        }
        let model = txt.and_then(|t| t.get("md")).cloned().unwrap_or_else(|| "Chromecast".into());
        let id = format!("cc:{}", txt.and_then(|t| t.get("id")).cloned().unwrap_or_else(|| ip.to_string()));
        out.push((CastDevice { id, name, kind: "chromecast", model }, Target::Chromecast { addr: SocketAddr::from((ip, port)) }));
    }
    out
}

// ---------- Cast v2 ----------

mod tls {
    use std::sync::Arc;
    use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
    use rustls::crypto::CryptoProvider;
    use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
    use rustls::{DigitallySignedStruct, SignatureScheme};

    /// Chromecasts use a certificate signed by Google's device CA, not a web CA, so the usual
    /// check can't pass. Only the signature is checked; the device was picked from the home
    /// network by the user.
    #[derive(Debug)]
    pub struct AnyCert(pub Arc<CryptoProvider>);

    impl ServerCertVerifier for AnyCert {
        fn verify_server_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
            Ok(ServerCertVerified::assertion())
        }
        fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
            rustls::crypto::verify_tls12_signature(message, cert, dss, &self.0.signature_verification_algorithms)
        }
        fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
            rustls::crypto::verify_tls13_signature(message, cert, dss, &self.0.signature_verification_algorithms)
        }
        fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
            self.0.signature_verification_algorithms.supported_schemes()
        }
    }

    pub fn config() -> Result<rustls::ClientConfig, String> {
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        Ok(rustls::ClientConfig::builder_with_provider(provider.clone())
            .with_safe_default_protocol_versions()
            .map_err(|e| e.to_string())?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(AnyCert(provider)))
            .with_no_client_auth())
    }
}

type Tls = tokio_rustls::client::TlsStream<TcpStream>;

async fn connect_tls(addr: SocketAddr) -> Result<Tls, String> {
    let tcp = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(addr)).await.map_err(|_| "timed out".to_string())?.map_err(|e| e.to_string())?;
    let _ = tcp.set_nodelay(true);
    let connector = tokio_rustls::TlsConnector::from(Arc::new(tls::config()?));
    let name = tokio_rustls::rustls::pki_types::ServerName::try_from(addr.ip().to_string()).map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(5), connector.connect(name, tcp)).await.map_err(|_| "timed out".to_string())?.map_err(|e| e.to_string())
}

const NS_CONN: &str = "urn:x-cast:com.google.cast.tp.connection";
const NS_HEARTBEAT: &str = "urn:x-cast:com.google.cast.tp.heartbeat";
const NS_RECEIVER: &str = "urn:x-cast:com.google.cast.receiver";
const NS_MEDIA: &str = "urn:x-cast:com.google.cast.media";
const DEFAULT_RECEIVER: &str = "CC1AD845";
const SENDER: &str = "sender-ripple";

fn put_varint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
}

fn put_str(out: &mut Vec<u8>, field: u8, s: &str) {
    out.push((field << 3) | 2);
    put_varint(out, s.len() as u64);
    out.extend_from_slice(s.as_bytes());
}

/// One CastMessage (protobuf), with its 4-byte length prefix.
fn encode_message(src: &str, dst: &str, ns: &str, payload: &str) -> Vec<u8> {
    let mut m = Vec::with_capacity(64 + payload.len());
    m.extend_from_slice(&[0x08, 0x00]); // protocol_version = CASTV2_1_0
    put_str(&mut m, 2, src);
    put_str(&mut m, 3, dst);
    put_str(&mut m, 4, ns);
    m.extend_from_slice(&[0x28, 0x00]); // payload_type = STRING
    put_str(&mut m, 6, payload);
    let mut out = (m.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(&m);
    out
}

fn get_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut v = 0u64;
    for shift in (0..64).step_by(7) {
        let b = *buf.get(*pos)?;
        *pos += 1;
        v |= ((b & 0x7f) as u64) << shift;
        if b & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

#[derive(Debug, Default, PartialEq)]
struct CastMessage {
    source: String,
    destination: String,
    namespace: String,
    payload: String,
}

fn decode_message(buf: &[u8]) -> Option<CastMessage> {
    let mut m = CastMessage::default();
    let mut pos = 0;
    while pos < buf.len() {
        let key = get_varint(buf, &mut pos)?;
        let (field, wire) = (key >> 3, key & 7);
        match wire {
            0 => {
                get_varint(buf, &mut pos)?;
            }
            2 => {
                let len = get_varint(buf, &mut pos)? as usize;
                let bytes = buf.get(pos..pos + len)?;
                pos += len;
                let s = || String::from_utf8_lossy(bytes).into_owned();
                match field {
                    2 => m.source = s(),
                    3 => m.destination = s(),
                    4 => m.namespace = s(),
                    6 => m.payload = s(),
                    _ => {}
                }
            }
            5 => pos += 4,
            1 => pos += 8,
            _ => return None,
        }
    }
    Some(m)
}

async fn chromecast_session(conn: Tls, media: LoadInfo, shared: Arc<Mutex<Shared>>, mut rx: mpsc::UnboundedReceiver<Cmd>) -> Result<(), String> {
    let (mut rd, mut wr) = tokio::io::split(conn);
    let (in_tx, mut incoming) = mpsc::unbounded_channel::<CastMessage>();
    let reader = tauri::async_runtime::spawn(async move {
        let mut len = [0u8; 4];
        loop {
            if rd.read_exact(&mut len).await.is_err() {
                break;
            }
            let n = u32::from_be_bytes(len) as usize;
            if n > 1 << 20 {
                break;
            }
            let mut body = vec![0u8; n];
            if rd.read_exact(&mut body).await.is_err() {
                break;
            }
            if let Some(m) = decode_message(&body) {
                if in_tx.send(m).is_err() {
                    break;
                }
            }
        }
    });

    let mut req_id: u64 = 1;
    let mut next_id = || {
        req_id += 1;
        req_id
    };
    macro_rules! send {
        ($dst:expr, $ns:expr, $payload:expr) => {
            wr.write_all(&encode_message(SENDER, $dst, $ns, &$payload.to_string())).await.map_err(|e| e.to_string())?
        };
    }

    send!("receiver-0", NS_CONN, json!({ "type": "CONNECT", "origin": {} }));
    send!("receiver-0", NS_RECEIVER, json!({ "type": "LAUNCH", "appId": DEFAULT_RECEIVER, "requestId": next_id() }));

    let mut transport: Option<String> = None;
    let mut app_session: Option<String> = None;
    let mut media_session: Option<i64> = None;
    let mut loaded = false;
    let mut heartbeat = tokio::time::interval(Duration::from_secs(5));
    let mut poll = tokio::time::interval(Duration::from_secs(4));
    let started = Instant::now();
    let mut last_heard = Instant::now();

    loop {
        tokio::select! {
            msg = incoming.recv() => {
                let Some(msg) = msg else {
                    set(&shared, |s| if s.state != "stopped" && s.state != "ended" { s.state = "error".into(); s.error = "The TV closed the connection.".into(); });
                    break;
                };
                last_heard = Instant::now();
                let v: Value = serde_json::from_str(&msg.payload).unwrap_or(Value::Null);
                let kind = v["type"].as_str().unwrap_or("");
                match (msg.namespace.as_str(), kind) {
                    (NS_HEARTBEAT, "PING") => send!(&msg.source, NS_HEARTBEAT, json!({ "type": "PONG" })),
                    (NS_CONN, "CLOSE") => {
                        if Some(&msg.source) == transport.as_ref() {
                            set(&shared, |s| if s.state != "ended" { s.state = "stopped".into() });
                            break;
                        }
                    }
                    (NS_RECEIVER, "RECEIVER_STATUS") => {
                        if let Some(level) = v["status"]["volume"]["level"].as_f64() {
                            set(&shared, |s| s.volume = level);
                        }
                        let app = v["status"]["applications"].as_array().and_then(|apps| apps.iter().find(|a| a["appId"] == DEFAULT_RECEIVER)).cloned();
                        match app {
                            Some(app) => {
                                let t = app["transportId"].as_str().unwrap_or("").to_string();
                                app_session = app["sessionId"].as_str().map(String::from);
                                if !t.is_empty() && transport.as_deref() != Some(t.as_str()) {
                                    transport = Some(t.clone());
                                    send!(&t, NS_CONN, json!({ "type": "CONNECT", "origin": {} }));
                                }
                                if !loaded {
                                    if let Some(t) = transport.clone() {
                                        loaded = true;
                                        let mut metadata = json!({ "metadataType": 0, "title": media.title });
                                        if !media.subtitle.is_empty() { metadata["subtitle"] = json!(media.subtitle); }
                                        if !media.poster.is_empty() { metadata["images"] = json!([{ "url": media.poster }]); }
                                        let mut load = json!({
                                            "type": "LOAD",
                                            "requestId": next_id(),
                                            "autoplay": true,
                                            "media": {
                                                "contentId": media.url,
                                                "contentUrl": media.url,
                                                "contentType": media.mime,
                                                "streamType": "BUFFERED",
                                                "metadata": metadata,
                                            },
                                        });
                                        if media.start > 1.0 { load["currentTime"] = json!(media.start); }
                                        send!(&t, NS_MEDIA, load);
                                    }
                                }
                            }
                            None if loaded && transport.is_some() => {
                                // Someone else took over the TV (or it went back to its home screen).
                                set(&shared, |s| if s.state != "ended" { s.state = "stopped".into() });
                                break;
                            }
                            None => {}
                        }
                    }
                    (NS_RECEIVER, "LAUNCH_ERROR") => {
                        set(&shared, |s| { s.state = "error".into(); s.error = "The TV couldn't open its video player.".into(); });
                        break;
                    }
                    (NS_MEDIA, "MEDIA_STATUS") => {
                        if let Some(st) = v["status"].as_array().and_then(|a| a.first()) {
                            if let Some(id) = st["mediaSessionId"].as_i64() { media_session = Some(id); }
                            let player = st["playerState"].as_str().unwrap_or("");
                            let idle = st["idleReason"].as_str().unwrap_or("");
                            let time = st["currentTime"].as_f64();
                            let dur = st["media"]["duration"].as_f64();
                            let vol = st["volume"]["level"].as_f64();
                            set(&shared, |s| {
                                if let Some(t) = time { s.time = t; }
                                if let Some(d) = dur { if d > 0.0 { s.duration = d; } }
                                if let Some(v) = vol { s.volume = v; }
                                s.state = match (player, idle) {
                                    ("PLAYING", _) => "playing",
                                    ("PAUSED", _) => "paused",
                                    ("BUFFERING", _) | ("LOADING", _) => "buffering",
                                    ("IDLE", "FINISHED") => "ended",
                                    ("IDLE", "ERROR") => { s.error = "The TV couldn't play this video. It may not support its format.".into(); "error" }
                                    ("IDLE", "CANCELLED") | ("IDLE", "INTERRUPTED") => "stopped",
                                    _ => s.state.as_str(),
                                }.to_string();
                            });
                        }
                    }
                    (NS_MEDIA, "LOAD_FAILED") | (NS_MEDIA, "LOAD_CANCELLED") | (NS_MEDIA, "INVALID_REQUEST") => {
                        set(&shared, |s| { s.state = "error".into(); s.error = "The TV couldn't play this video. It may not support its format (most Chromecasts play MP4 and WebM best).".into(); });
                    }
                    _ => {}
                }
            }
            cmd = rx.recv() => {
                let cmd = cmd.unwrap_or(Cmd::Stop);
                let (Some(t), Some(ms)) = (transport.clone(), media_session) else {
                    if matches!(cmd, Cmd::Stop) {
                        if let Some(sid) = &app_session { send!("receiver-0", NS_RECEIVER, json!({ "type": "STOP", "sessionId": sid, "requestId": next_id() })); }
                        break;
                    }
                    continue;
                };
                match cmd {
                    Cmd::Play => send!(&t, NS_MEDIA, json!({ "type": "PLAY", "mediaSessionId": ms, "requestId": next_id() })),
                    Cmd::Pause => send!(&t, NS_MEDIA, json!({ "type": "PAUSE", "mediaSessionId": ms, "requestId": next_id() })),
                    Cmd::Seek(to) => {
                        set(&shared, |s| s.time = to);
                        send!(&t, NS_MEDIA, json!({ "type": "SEEK", "mediaSessionId": ms, "currentTime": to, "requestId": next_id() }));
                    }
                    Cmd::Volume(level) => send!("receiver-0", NS_RECEIVER, json!({ "type": "SET_VOLUME", "volume": { "level": level }, "requestId": next_id() })),
                    Cmd::Stop => {
                        send!(&t, NS_MEDIA, json!({ "type": "STOP", "mediaSessionId": ms, "requestId": next_id() }));
                        if let Some(sid) = &app_session { send!("receiver-0", NS_RECEIVER, json!({ "type": "STOP", "sessionId": sid, "requestId": next_id() })); }
                        set(&shared, |s| if s.state != "ended" { s.state = "stopped".into() });
                        break;
                    }
                }
            }
            _ = heartbeat.tick() => {
                send!("receiver-0", NS_HEARTBEAT, json!({ "type": "PING" }));
                if last_heard.elapsed() > Duration::from_secs(20) {
                    set(&shared, |s| { s.state = "error".into(); s.error = "Lost touch with the TV.".into(); });
                    break;
                }
                if !loaded && started.elapsed() > Duration::from_secs(25) {
                    set(&shared, |s| { s.state = "error".into(); s.error = "The TV didn't open its video player.".into(); });
                    break;
                }
            }
            _ = poll.tick() => {
                if let (Some(t), Some(ms)) = (&transport, media_session) {
                    let id = next_id();
                    send!(t, NS_MEDIA, json!({ "type": "GET_STATUS", "mediaSessionId": ms, "requestId": id }));
                }
            }
        }
    }
    reader.abort();
    let _ = wr.shutdown().await;
    Ok(())
}

// ---------- DLNA / UPnP ----------

async fn discover_dlna() -> Vec<(CastDevice, Target)> {
    let Ok(sock) = UdpSocket::bind((local_v4(), 0)).await else { return vec![] };
    let _ = sock.set_multicast_ttl_v4(4);
    let group = SocketAddr::from((Ipv4Addr::new(239, 255, 255, 250), 1900));
    let search = |st: &str| format!("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {st}\r\nUSER-AGENT: Windows/10 UPnP/1.1 Ripple/1.0\r\n\r\n");
    let queries = [search("urn:schemas-upnp-org:service:AVTransport:1"), search("urn:schemas-upnp-org:device:MediaRenderer:1")];
    let mut locations: Vec<String> = Vec::new();
    let deadline = Instant::now() + Duration::from_millis(2600);
    let mut next_send = Instant::now();
    let mut sends = 0;
    let mut buf = vec![0u8; 4096];
    while Instant::now() < deadline {
        if Instant::now() >= next_send && sends < 3 {
            for q in &queries {
                let _ = sock.send_to(q.as_bytes(), group).await;
            }
            sends += 1;
            next_send = Instant::now() + Duration::from_millis(800);
        }
        let wait = deadline.min(next_send).saturating_duration_since(Instant::now()).max(Duration::from_millis(10));
        if let Ok(Ok((n, _))) = tokio::time::timeout(wait, sock.recv_from(&mut buf)).await {
            let text = String::from_utf8_lossy(&buf[..n]);
            for line in text.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("location") {
                        let loc = v.trim().to_string();
                        if loc.starts_with("http://") && !locations.contains(&loc) && locations.len() < 24 {
                            locations.push(loc);
                        }
                    }
                }
            }
        }
    }
    let lookups = locations.into_iter().map(|loc| async move { describe_dlna(&loc).await });
    futures_util::future::join_all(lookups).await.into_iter().flatten().collect()
}

/// The text of the first `<name>` or `<x:name>` element.
fn xml_tag<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    let mut from = 0;
    while let Some(i) = xml[from..].find('<').map(|i| i + from) {
        let rest = &xml[i + 1..];
        let end_name = rest.find(|c: char| c == '>' || c.is_whitespace() || c == '/')?;
        let tag = &rest[..end_name];
        let local = tag.rsplit(':').next().unwrap_or(tag);
        if local == name && !tag.starts_with('/') {
            let open_end = i + 1 + rest.find('>')?;
            if xml.as_bytes()[open_end - 1] == b'/' {
                return Some("");
            }
            let body = &xml[open_end + 1..];
            let close = format!("</{tag}>");
            let stop = body.find(&close)?;
            return Some(body[..stop].trim());
        }
        from = i + 1;
    }
    None
}

fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

fn join_url(base: &str, path: &str) -> String {
    if path.starts_with("http://") || path.starts_with("https://") {
        return path.to_string();
    }
    let origin = match base.find("://").map(|i| i + 3) {
        Some(s) => match base[s..].find('/') {
            Some(p) => &base[..s + p],
            None => base,
        },
        None => base,
    };
    if path.starts_with('/') {
        format!("{origin}{path}")
    } else {
        let dir = base.rsplit_once('/').map_or(origin, |(d, _)| if d.len() < origin.len() { origin } else { d });
        format!("{dir}/{path}")
    }
}

fn services(xml: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<service>").or_else(|| rest.find("<service ")) {
        let after = &rest[i..];
        let Some(end) = after.find("</service>") else { break };
        let block = &after[..end];
        if let (Some(t), Some(c)) = (xml_tag(block, "serviceType"), xml_tag(block, "controlURL")) {
            out.push((t.to_string(), c.to_string()));
        }
        rest = &after[end + 10..];
    }
    out
}

async fn describe_dlna(location: &str) -> Option<(CastDevice, Target)> {
    let xml = http().get(location).send().await.ok()?.text().await.ok()?;
    let base = xml_tag(&xml, "URLBase").filter(|b| !b.is_empty()).map(String::from).unwrap_or_else(|| location.to_string());
    let svcs = services(&xml);
    let control = svcs.iter().find(|(t, _)| t.contains(":AVTransport:")).map(|(_, c)| join_url(&base, c))?;
    let rendering = svcs.iter().find(|(t, _)| t.contains(":RenderingControl:")).map(|(_, c)| join_url(&base, c));
    let name = xml_unescape(xml_tag(&xml, "friendlyName").unwrap_or("TV"));
    let model = xml_unescape(xml_tag(&xml, "modelName").unwrap_or(""));
    let udn = xml_tag(&xml, "UDN").unwrap_or(location).to_string();
    Some((CastDevice { id: format!("dlna:{udn}"), name, kind: "dlna", model }, Target::Dlna { control, rendering }))
}

async fn soap(control: &str, service: &str, action: &str, args: &str) -> Result<String, String> {
    let body = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:{action} xmlns:u=\"urn:schemas-upnp-org:service:{service}:1\">{args}</u:{action}></s:Body></s:Envelope>"
    );
    let resp = http()
        .post(control)
        .header("Content-Type", "text/xml; charset=\"utf-8\"")
        .header("SOAPAction", format!("\"urn:schemas-upnp-org:service:{service}:1#{action}\""))
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let ok = resp.status().is_success();
    let text = resp.text().await.unwrap_or_default();
    if !ok {
        let why = xml_tag(&text, "errorDescription").unwrap_or("error");
        return Err(format!("{action} failed ({why})"));
    }
    Ok(text)
}

fn hms(secs: f64) -> String {
    let s = secs.max(0.0) as u64;
    format!("{}:{:02}:{:02}", s / 3600, (s / 60) % 60, s % 60)
}

fn parse_hms(s: &str) -> Option<f64> {
    let mut total = 0.0;
    for part in s.trim().split(':') {
        total = total * 60.0 + part.parse::<f64>().ok()?;
    }
    Some(total)
}

fn didl(media: &LoadInfo) -> String {
    let proto = format!("http-get:*:{}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000", media.mime);
    let title = if media.subtitle.is_empty() { media.title.clone() } else { format!("{} · {}", media.title, media.subtitle) };
    let art = if media.poster.is_empty() { String::new() } else { format!("<upnp:albumArtURI>{}</upnp:albumArtURI>", xml_escape(&media.poster)) };
    format!(
        "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\"><item id=\"0\" parentID=\"-1\" restricted=\"1\"><dc:title>{}</dc:title><upnp:class>object.item.videoItem</upnp:class>{art}<res protocolInfo=\"{proto}\">{}</res></item></DIDL-Lite>",
        xml_escape(&title),
        xml_escape(&media.url)
    )
}

async fn dlna_load(control: &str, media: &LoadInfo) -> Result<(), String> {
    let _ = soap(control, "AVTransport", "Stop", "<InstanceID>0</InstanceID>").await;
    let args = format!(
        "<InstanceID>0</InstanceID><CurrentURI>{}</CurrentURI><CurrentURIMetaData>{}</CurrentURIMetaData>",
        xml_escape(&media.url),
        xml_escape(&didl(media))
    );
    soap(control, "AVTransport", "SetAVTransportURI", &args).await?;
    soap(control, "AVTransport", "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>").await?;
    Ok(())
}

async fn dlna_session(control: String, rendering: Option<String>, start: f64, shared: Arc<Mutex<Shared>>, mut rx: mpsc::UnboundedReceiver<Cmd>) -> Result<(), String> {
    let mut tick = tokio::time::interval(Duration::from_millis(1500));
    let mut seeked = start <= 1.0;
    let mut was_playing = false;
    let mut failures = 0;
    let began = Instant::now();
    let seek = |to: f64| {
        let control = control.clone();
        async move { soap(&control, "AVTransport", "Seek", &format!("<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>{}</Target>", hms(to))).await }
    };
    loop {
        tokio::select! {
            cmd = rx.recv() => {
                match cmd.unwrap_or(Cmd::Stop) {
                    Cmd::Play => { let _ = soap(&control, "AVTransport", "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>").await; }
                    Cmd::Pause => { let _ = soap(&control, "AVTransport", "Pause", "<InstanceID>0</InstanceID>").await; }
                    Cmd::Seek(to) => {
                        set(&shared, |s| s.time = to);
                        let _ = seek(to).await;
                    }
                    Cmd::Volume(level) => {
                        if let Some(r) = &rendering {
                            let v = (level * 100.0).round() as u32;
                            let _ = soap(r, "RenderingControl", "SetVolume", &format!("<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>{v}</DesiredVolume>")).await;
                            set(&shared, |s| s.volume = level);
                        }
                    }
                    Cmd::Stop => {
                        let _ = soap(&control, "AVTransport", "Stop", "<InstanceID>0</InstanceID>").await;
                        set(&shared, |s| if s.state != "ended" { s.state = "stopped".into() });
                        return Ok(());
                    }
                }
            }
            _ = tick.tick() => {
                let info = soap(&control, "AVTransport", "GetTransportInfo", "<InstanceID>0</InstanceID>").await;
                let pos = soap(&control, "AVTransport", "GetPositionInfo", "<InstanceID>0</InstanceID>").await;
                let (Ok(info), Ok(pos)) = (info, pos) else {
                    failures += 1;
                    if failures >= 8 {
                        set(&shared, |s| { s.state = "error".into(); s.error = "Lost touch with the TV.".into(); });
                        return Ok(());
                    }
                    continue;
                };
                failures = 0;
                let state = xml_tag(&info, "CurrentTransportState").unwrap_or("").to_string();
                let time = xml_tag(&pos, "RelTime").and_then(parse_hms);
                let dur = xml_tag(&pos, "TrackDuration").and_then(parse_hms);
                if state == "PLAYING" && !seeked {
                    seeked = true;
                    let _ = seek(start).await;
                }
                let mut done = false;
                set(&shared, |s| {
                    if let Some(t) = time { s.time = t; }
                    if let Some(d) = dur { if d > 0.0 { s.duration = d; } }
                    s.state = match state.as_str() {
                        "PLAYING" => { was_playing = true; "playing".into() }
                        "PAUSED_PLAYBACK" | "PAUSED_RECORDING" => "paused".into(),
                        "TRANSITIONING" => "buffering".into(),
                        "STOPPED" | "NO_MEDIA_PRESENT" if was_playing => {
                            done = true;
                            if s.duration > 0.0 && s.time > s.duration - 30.0 { "ended".into() } else { "stopped".into() }
                        }
                        "STOPPED" | "NO_MEDIA_PRESENT" if began.elapsed() > Duration::from_secs(40) => {
                            done = true;
                            s.error = "The TV didn't start the video. It may not support its format.".into();
                            "error".into()
                        }
                        _ => s.state.clone(),
                    };
                });
                if done {
                    return Ok(());
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cast_message_round_trip() {
        let framed = encode_message("sender-0", "receiver-0", NS_RECEIVER, "{\"type\":\"LAUNCH\"}");
        let len = u32::from_be_bytes([framed[0], framed[1], framed[2], framed[3]]) as usize;
        assert_eq!(len, framed.len() - 4);
        let m = decode_message(&framed[4..]).unwrap();
        assert_eq!(m.source, "sender-0");
        assert_eq!(m.destination, "receiver-0");
        assert_eq!(m.namespace, NS_RECEIVER);
        assert_eq!(m.payload, "{\"type\":\"LAUNCH\"}");
        // A long payload needs a multi-byte length.
        let big = "x".repeat(300);
        let m = decode_message(&encode_message("a", "b", "c", &big)[4..]).unwrap();
        assert_eq!(m.payload.len(), 300);
    }

    #[test]
    fn mdns_answer_parses() {
        // PTR + SRV + TXT + A, with name compression, as a Chromecast answers.
        let mut p: Vec<u8> = vec![0, 0, 0x84, 0, 0, 0, 0, 4, 0, 0, 0, 0];
        let service_at = p.len();
        for l in ["_googlecast", "_tcp", "local"] {
            p.push(l.len() as u8);
            p.extend_from_slice(l.as_bytes());
        }
        p.push(0);
        // PTR
        p.extend_from_slice(&[0, 12, 0, 1, 0, 0, 0, 120]);
        let inst_label = b"Chromecast-abc";
        p.extend_from_slice(&((inst_label.len() + 1 + 2) as u16).to_be_bytes());
        let inst_at = p.len();
        p.push(inst_label.len() as u8);
        p.extend_from_slice(inst_label);
        p.extend_from_slice(&[0xC0, service_at as u8]);
        // SRV
        p.extend_from_slice(&[0xC0, inst_at as u8, 0, 33, 0x80, 1, 0, 0, 0, 120]);
        let host = b"abc";
        p.extend_from_slice(&((6 + 1 + host.len() + 1 + 5 + 1) as u16).to_be_bytes());
        p.extend_from_slice(&[0, 0, 0, 0, 0x1f, 0x49]); // port 8009
        let host_at = p.len();
        p.push(host.len() as u8);
        p.extend_from_slice(host);
        p.push(5);
        p.extend_from_slice(b"local");
        p.push(0);
        // TXT
        p.extend_from_slice(&[0xC0, inst_at as u8, 0, 16, 0x80, 1, 0, 0, 0, 120]);
        let kv = [&b"fn=Living Room TV"[..], &b"md=Chromecast"[..], &b"ca=4101"[..], &b"id=xyz"[..]];
        let txt_len: usize = kv.iter().map(|s| s.len() + 1).sum();
        p.extend_from_slice(&(txt_len as u16).to_be_bytes());
        for s in kv {
            p.push(s.len() as u8);
            p.extend_from_slice(s);
        }
        // A
        p.extend_from_slice(&[0xC0, host_at as u8, 0, 1, 0x80, 1, 0, 0, 0, 120, 0, 4, 192, 168, 1, 42]);

        let mut f = MdnsFound::default();
        parse_mdns(&p, None, &mut f).unwrap();
        assert_eq!(f.ptr, vec!["Chromecast-abc._googlecast._tcp.local".to_string()]);
        let (target, port) = f.srv.get("Chromecast-abc._googlecast._tcp.local").unwrap();
        assert_eq!((target.as_str(), *port), ("abc.local", 8009));
        assert_eq!(f.txt["Chromecast-abc._googlecast._tcp.local"]["fn"], "Living Room TV");
        assert_eq!(f.a["abc.local"], Ipv4Addr::new(192, 168, 1, 42));
    }

    #[test]
    fn upnp_description_parses() {
        let xml = r#"<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device>
            <friendlyName>[TV] Samsung Q80 &amp; Co</friendlyName><modelName>QN65</modelName><UDN>uuid:1234</UDN>
            <serviceList>
              <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/upnp/control/RenderingControl1</controlURL></service>
              <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>upnp/control/AVTransport1</controlURL></service>
            </serviceList></device></root>"#;
        let s = services(xml);
        assert_eq!(s.len(), 2);
        assert_eq!(xml_unescape(xml_tag(xml, "friendlyName").unwrap()), "[TV] Samsung Q80 & Co");
        assert_eq!(join_url("http://192.168.1.5:9197/dmr", "/upnp/control/AVTransport1"), "http://192.168.1.5:9197/upnp/control/AVTransport1");
        assert_eq!(join_url("http://192.168.1.5:9197/dmr/desc.xml", "upnp/ctl"), "http://192.168.1.5:9197/dmr/upnp/ctl");
        assert_eq!(join_url("http://192.168.1.5:9197", "ctl"), "http://192.168.1.5:9197/ctl");
        let soap = r#"<s:Envelope><s:Body><u:GetPositionInfoResponse><Track>1</Track><TrackDuration>0:42:10</TrackDuration><RelTime>0:01:05.500</RelTime></u:GetPositionInfoResponse></s:Body></s:Envelope>"#;
        assert_eq!(xml_tag(soap, "RelTime").and_then(parse_hms), Some(65.5));
        assert_eq!(xml_tag(soap, "TrackDuration").and_then(parse_hms), Some(2530.0));
        assert_eq!(hms(3725.0), "1:02:05");
    }

    #[test]
    fn urls_and_types() {
        assert!(is_loopback_url("http://127.0.0.1:5000/abc/0/file.mkv"));
        assert!(is_loopback_url("http://localhost:11470/x"));
        assert!(is_loopback_url("http://[::1]:80/x"));
        assert!(!is_loopback_url("https://cdn.example.com/a.mp4"));
        assert_eq!(guess_mime("Movie.2020.1080p.MKV"), "video/x-matroska");
        assert_eq!(guess_mime("index.m3u8"), "application/x-mpegURL");
        assert_eq!(guess_mime(""), "video/mp4");
    }
}
