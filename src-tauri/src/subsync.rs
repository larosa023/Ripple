//! Loudness log for subtitle auto-sync.
//!
//! When auto-sync is on, mpv runs one extra audio filter that measures loudness every ~0.1 s
//! (per channel, so the centre/dialogue channel can be used in surround audio) and appends it,
//! with the media timestamp, to a small text file. The audio itself passes through unchanged.
//! The page reads the new part of that file every so often (`subsync_read`) and lines the
//! subtitles up with the speech in it.

use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::Mutex;

/// The lavfi filter mpv runs. `file` is relative: mpv is started inside the log folder, which
/// keeps Windows drive letters (and their colons) out of the filter string.
pub fn filter_arg(file_name: &str) -> String {
    format!(
        "--af-append=@rsync:lavfi=[asetnsamples=n=4800:p=0,astats=metadata=1:reset=1:measure_overall=RMS_level:measure_perchannel=RMS_level,ametadata=mode=print:file={file_name}]"
    )
}

#[derive(Default)]
struct State {
    path: Option<PathBuf>,
    pos: u64,
    partial: String,
    cur_t: f64,
    cur_mix: f32,
    cur_center: f32,
    channels: u32,
    frame_channels: u32,
    t: Vec<f32>,
    db: Vec<f32>,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);

pub fn dir() -> PathBuf {
    std::env::temp_dir().join("ripple-subsync")
}

/// Starts a fresh log for a new video. Returns the folder to start mpv in and the file name.
pub fn begin(session: u64) -> Option<(PathBuf, String)> {
    let dir = dir();
    fs::create_dir_all(&dir).ok()?;
    // Old logs from earlier videos (or a crash) go away.
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let _ = fs::remove_file(e.path());
        }
    }
    let name = format!("loud-{session}.log");
    let mut st = STATE.lock().ok()?;
    *st = Some(State { path: Some(dir.join(&name)), cur_t: f64::NAN, cur_mix: f32::NAN, cur_center: f32::NAN, ..Default::default() });
    Some((dir, name))
}

/// Forgets the log and deletes it (after mpv has stopped).
pub fn end() {
    let path = STATE.lock().ok().and_then(|mut s| s.take()).and_then(|s| s.path);
    if let Some(p) = path {
        let _ = fs::remove_file(p);
    }
}

impl State {
    fn push_frame(&mut self) {
        if self.frame_channels > self.channels {
            self.channels = self.frame_channels;
        }
        // 5.1 / 7.1 put dialogue in channel 3 (front centre).
        let v = if self.channels >= 6 && self.cur_center.is_finite() { self.cur_center } else { self.cur_mix };
        if self.cur_t.is_finite() && v.is_finite() {
            self.t.push(self.cur_t as f32);
            self.db.push(v.max(-120.0));
        }
        self.cur_t = f64::NAN;
        self.cur_mix = f32::NAN;
        self.cur_center = f32::NAN;
        self.frame_channels = 0;
    }

    fn take_line(&mut self, line: &str) {
        if let Some(rest) = line.strip_prefix("frame:") {
            self.push_frame();
            self.cur_t = rest.split("pts_time:").nth(1).and_then(|x| x.trim().parse().ok()).unwrap_or(f64::NAN);
        } else if let Some(v) = line.strip_prefix("lavfi.astats.Overall.RMS_level=") {
            self.cur_mix = v.trim().parse().unwrap_or(f32::NAN);
        } else if let Some(rest) = line.strip_prefix("lavfi.astats.") {
            if let Some((ch, v)) = rest.split_once(".RMS_level=") {
                if let Ok(n) = ch.parse::<u32>() {
                    self.frame_channels = self.frame_channels.max(n);
                    if n == 3 {
                        self.cur_center = v.trim().parse().unwrap_or(f32::NAN);
                    }
                }
            }
        }
    }

    /// Reads whatever mpv has added since last time.
    fn catch_up(&mut self) {
        let Some(path) = self.path.clone() else { return };
        let Ok(mut f) = File::open(&path) else { return };
        let Ok(len) = f.metadata().map(|m| m.len()) else { return };
        if len < self.pos {
            self.pos = 0; // file was recreated
        }
        if len == self.pos || f.seek(SeekFrom::Start(self.pos)).is_err() {
            return;
        }
        let mut buf = Vec::with_capacity((len - self.pos).min(8 << 20) as usize);
        if f.take(8 << 20).read_to_end(&mut buf).is_err() {
            return;
        }
        self.pos += buf.len() as u64;
        let text = std::mem::take(&mut self.partial) + &String::from_utf8_lossy(&buf);
        let (done, rest) = match text.rfind('\n') {
            Some(i) => (&text[..i], &text[i + 1..]),
            None => ("", text.as_str()),
        };
        let rest = rest.to_string();
        for line in done.lines() {
            self.take_line(line);
        }
        self.partial = rest;
    }
}

/// Loudness measured so far at media times ≥ `from` (seconds): `{ t: [...], db: [...], channels }`.
/// `listening` is false when auto-sync isn't running for this video.
#[tauri::command]
pub fn subsync_read(from: f64, to: Option<f64>) -> Value {
    let Ok(mut guard) = STATE.lock() else { return json!({ "listening": false }) };
    let Some(st) = guard.as_mut() else { return json!({ "listening": false }) };
    st.catch_up();
    let to = to.unwrap_or(f64::INFINITY);
    let mut t = Vec::new();
    let mut db = Vec::new();
    for (x, v) in st.t.iter().zip(&st.db) {
        let xf = *x as f64;
        if xf >= from && xf <= to {
            t.push(*x);
            db.push(*v);
        }
    }
    json!({ "listening": true, "t": t, "db": db, "channels": st.channels, "total": st.t.len() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frames_and_prefers_centre_in_surround() {
        let mut st = State { cur_t: f64::NAN, cur_mix: f32::NAN, cur_center: f32::NAN, ..Default::default() };
        let log = "frame:0    pts:0   pts_time:0\nlavfi.astats.1.RMS_level=-30\nlavfi.astats.2.RMS_level=-30\nlavfi.astats.3.RMS_level=-20\nlavfi.astats.4.RMS_level=-40\nlavfi.astats.5.RMS_level=-40\nlavfi.astats.6.RMS_level=-40\nlavfi.astats.Overall.RMS_level=-25\nframe:1    pts:4800   pts_time:0.1\nlavfi.astats.3.RMS_level=-inf\nlavfi.astats.Overall.RMS_level=-26\n";
        for l in log.lines() {
            st.take_line(l);
        }
        st.push_frame();
        assert_eq!(st.t, vec![0.0, 0.1]);
        assert_eq!(st.db[0], -20.0); // centre channel
        assert_eq!(st.db[1], -26.0); // centre was silent (-inf): mix
    }

    #[test]
    fn stereo_uses_the_mix() {
        let mut st = State { cur_t: f64::NAN, cur_mix: f32::NAN, cur_center: f32::NAN, ..Default::default() };
        for l in "frame:0 pts:0 pts_time:1.5\nlavfi.astats.1.RMS_level=-30\nlavfi.astats.2.RMS_level=-31\nlavfi.astats.Overall.RMS_level=-30.5\n".lines() {
            st.take_line(l);
        }
        st.push_frame();
        assert_eq!(st.db, vec![-30.5]);
    }
}
