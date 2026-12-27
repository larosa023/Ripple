// Subtitle auto-sync: lines subtitles up with the dialogue you're hearing.
//
// While a video plays, mpv measures how loud the audio is every ~0.1 s (the dialogue channel in
// surround audio, the whole mix otherwise). Speech makes that loudness jump around the times
// subtitle lines are shown. So we slide the subtitle timings back and forth and keep the shift
// where "subtitle on screen" best matches "someone is talking". Re-checked as you watch, so it
// also follows subtitles that slowly drift (made for a different cut or frame rate).

export interface Cue {
  start: number;
  end: number;
}

/** Start/end times of every line in an SRT, WebVTT or ASS/SSA subtitle file. */
export function parseCues(text: string): Cue[] {
  const out: Cue[] = [];
  const t = text.replace(/\r/g, '');
  if (/^\s*\[Script Info\]/i.test(t) || /^Dialogue:/m.test(t)) {
    // ASS/SSA: Dialogue: Layer,Start,End,... with h:mm:ss.cc times
    for (const m of t.matchAll(/^Dialogue:\s*[^,]*,\s*(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?),\s*(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?),/gm)) {
      const s = +m[1] * 3600 + +m[2] * 60 + +m[3];
      const e = +m[4] * 3600 + +m[5] * 60 + +m[6];
      if (e > s) out.push({ start: s, end: e });
    }
  } else {
    // SRT (00:01:02,345) and WebVTT (00:01:02.345 or 01:02.345)
    const time = String.raw`(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})`;
    const re = new RegExp(`${time}\\s*-->\\s*${time}`, 'g');
    const sec = (h: string | undefined, m: string, s: string, ms: string) => +(h ?? 0) * 3600 + +m * 60 + +s + +ms.padEnd(3, '0') / 1000;
    for (const m of t.matchAll(re)) {
      const s = sec(m[1], m[2], m[3], m[4]);
      const e = sec(m[5], m[6], m[7], m[8]);
      if (e > s) out.push({ start: s, end: e });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Loudness samples: media time (s) and level (dB), in time order. */
export interface Activity {
  t: Float64Array | number[];
  db: Float32Array | number[];
}

export interface SyncResult {
  /** Subtitle delay to use, in seconds (positive = show later). */
  delay: number;
  /** Subtitle speed (mpv's sub-speed): 1, or a frame-rate ratio like 23.976/25 for subtitles made for another release. */
  speed: number;
  /** How clearly that delay stands out from the others, 0–1. */
  confidence: number;
  /** Seconds of audio the estimate used. */
  seconds: number;
  /** Subtitle lines inside the measured stretch. */
  lines: number;
}

const STEP = 0.1; // grid resolution in seconds

/**
 * Finds the subtitle delay that best matches speech in the measured audio.
 * Returns null when there isn't enough to go on (too little audio or too few lines).
 */
export function findDelay(act: Activity, rawCues: Cue[], opts: { range?: number; around?: number; minSeconds?: number; speed?: number } = {}): SyncResult | null {
  const speed = opts.speed ?? 1;
  const cues = speed === 1 ? rawCues : rawCues.map((c) => ({ start: c.start * speed, end: c.end * speed }));
  const range = opts.range ?? 20; // search ±range seconds…
  const around = opts.around ?? 0; // …centred here (the current delay)
  const n = act.t.length;
  if (n < 50 || !cues.length) return null;

  // 1. Put the loudness on a regular 0.1 s grid (gaps from seeking stay empty).
  const t0 = act.t[0];
  const t1 = act.t[n - 1];
  const len = Math.ceil((t1 - t0) / STEP) + 1;
  if (len > 30 * 60 * 10) return null; // more than 30 min: caller should pass a window
  const lvl = new Float32Array(len).fill(NaN);
  for (let i = 0; i < n; i++) {
    const k = Math.round((act.t[i] - t0) / STEP);
    if (k >= 0 && k < len && Number.isFinite(act.db[i])) lvl[k] = Math.max(act.db[i], -90);
  }
  // Fill short holes (one sample often lands between grid points).
  for (let k = 1; k < len - 1; k++) if (Number.isNaN(lvl[k]) && !Number.isNaN(lvl[k - 1]) && !Number.isNaN(lvl[k + 1])) lvl[k] = (lvl[k - 1] + lvl[k + 1]) / 2;

  // 2. Speech score. Dialogue is louder than the background around it *and* flickers with
  //    syllables (several ups and downs a second); music and effects tend to be sustained.
  //    So: how far above the local background (quietest fifth of ±5 s), times how much the
  //    level is jumping right now compared with the surrounding stretch.
  const valid: number[] = [];
  for (let k = 0; k < len; k++) if (!Number.isNaN(lvl[k])) valid.push(k);
  const seconds = valid.length * STEP;
  if (seconds < (opts.minSeconds ?? 90)) return null;
  const flick = new Float32Array(len);
  for (let k = 1; k < len - 1; k++) {
    if (Number.isNaN(lvl[k])) continue;
    const a = Number.isNaN(lvl[k - 1]) ? lvl[k] : lvl[k - 1];
    const b = Number.isNaN(lvl[k + 1]) ? lvl[k] : lvl[k + 1];
    flick[k] = Math.abs(lvl[k] - a) + Math.abs(lvl[k] - b);
  }
  const score = new Float32Array(len);
  const W = 50; // ±5 s background window
  const lv: number[] = [];
  const fl: number[] = [];
  for (let k = 0; k < len; k++) {
    if (Number.isNaN(lvl[k])) continue;
    lv.length = 0;
    fl.length = 0;
    for (let j = Math.max(0, k - W); j <= Math.min(len - 1, k + W); j += 2) {
      if (Number.isNaN(lvl[j])) continue;
      lv.push(lvl[j]);
      fl.push(flick[j]);
    }
    lv.sort((x, y) => x - y);
    fl.sort((x, y) => x - y);
    const bg = lv[Math.floor(lv.length * 0.2)];
    const hi = lv[Math.floor(lv.length * 0.9)];
    const loud = Math.max(0, Math.min(1, (lvl[k] - bg) / Math.max(4, hi - bg)));
    // flicker over ±0.3 s, against this stretch's typical flicker
    let f = 0;
    let fc = 0;
    for (let j = Math.max(0, k - 3); j <= Math.min(len - 1, k + 3); j++) if (!Number.isNaN(lvl[j])) { f += flick[j]; fc++; }
    f /= fc || 1;
    const fMid = fl[Math.floor(fl.length * 0.5)] || 0.5;
    const fHi = fl[Math.floor(fl.length * 0.9)] || 1;
    const busy = Math.max(0, Math.min(1, (f - fMid * 0.6) / Math.max(0.5, fHi - fMid * 0.6)));
    score[k] = loud * (0.35 + 0.65 * busy);
  }

  // 3. Subtitle lines that fall in (or near) the measured stretch.
  const inWin = cues.filter((c) => c.end + around + range >= t0 && c.start + around - range <= t1);
  if (inWin.length < 12) return null;

  // 4. For each candidate delay: average speech while a line is up minus average while none is.
  //    Prefix sums make each candidate cheap.
  const pre = new Float64Array(len + 1);
  const cnt = new Float64Array(len + 1);
  for (let k = 0; k < len; k++) {
    const ok = !Number.isNaN(lvl[k]);
    pre[k + 1] = pre[k] + (ok ? score[k] : 0);
    cnt[k + 1] = cnt[k] + (ok ? 1 : 0);
  }
  const totalS = pre[len];
  const totalC = cnt[len];
  const evalDelay = (d: number) => {
    let s = 0;
    let c = 0;
    let lastEnd = -1;
    for (const cue of inWin) {
      let a = Math.round((cue.start + d - t0) / STEP);
      const b = Math.round((cue.end + d - t0) / STEP);
      if (a < lastEnd) a = lastEnd; // overlapping lines count once
      if (b <= a) continue;
      const lo = Math.max(0, a);
      const hi = Math.min(len, b);
      if (hi > lo) {
        s += pre[hi] - pre[lo];
        c += cnt[hi] - cnt[lo];
      }
      lastEnd = Math.max(lastEnd, b);
    }
    const off = totalC - c;
    if (c < 100 || off < 100) return -1;
    return s / c - (totalS - s) / off;
  };

  // Coarse pass every 0.2 s over the whole range, then 0.05 s around the best.
  const scores: number[] = [];
  let best = -Infinity;
  let bestD = around;
  for (let d = around - range; d <= around + range + 1e-9; d += 0.2) {
    const v = evalDelay(d);
    scores.push(v);
    if (v > best) {
      best = v;
      bestD = d;
    }
  }
  for (let d = bestD - 0.2; d <= bestD + 0.2 + 1e-9; d += 0.05) {
    const v = evalDelay(d);
    if (v > best) {
      best = v;
      bestD = d;
    }
  }
  if (best <= 0) return null;

  // 5. Confidence: how far the best stands above the typical candidate (away from its own peak).
  const far = scores.filter((_, i) => Math.abs(around - range + i * 0.2 - bestD) > 1.5).filter((v) => v > -1);
  if (far.length < 10) return null;
  const mean = far.reduce((a, b) => a + b, 0) / far.length;
  const sd = Math.sqrt(far.reduce((a, b) => a + (b - mean) ** 2, 0) / far.length) || 1e-6;
  const z = (best - mean) / sd;
  const confidence = Math.max(0, Math.min(1, (z - 3) / 5)); // z of 3 → 0, z of 8+ → 1

  return { delay: Math.round(bestD * 100) / 100, speed, confidence, seconds, lines: inWin.length };
}

// Speeds that come from frame-rate differences between releases (PAL 25 fps, film 24 / 23.976 fps).
const SPEEDS = [1, 23.976 / 25, 25 / 23.976, 24 / 25, 25 / 24, 23.976 / 24, 24 / 23.976];

/**
 * Best delay and speed together. A speed other than 1 is only chosen when it fits clearly
 * better, since most subtitles only need a delay.
 */
export function findSync(act: Activity, cues: Cue[], opts: { around?: number; aroundSpeed?: number } = {}): SyncResult | null {
  let best: SyncResult | null = null;
  for (const speed of SPEEDS) {
    // Searching near the current setting is enough once a speed is in use.
    if (opts.aroundSpeed && opts.aroundSpeed !== 1 && speed !== 1 && Math.abs(speed - opts.aroundSpeed) > 1e-6) continue;
    const r = findDelay(act, cues, { speed, around: speed === (opts.aroundSpeed ?? 1) ? (opts.around ?? 0) : 0 });
    if (!r) continue;
    const margin = speed === 1 ? 0 : 0.15;
    if (!best || r.confidence > best.confidence + margin) best = r;
  }
  return best;
}

/** Parses the lines mpv's loudness logger writes (frame/pts_time lines followed by key=value lines). */
export function parseLoudnessLog(text: string, channel: 'center' | 'mix'): Activity {
  const t: number[] = [];
  const db: number[] = [];
  let cur = NaN;
  let val = NaN;
  let center = NaN;
  const flush = () => {
    const v = channel === 'center' && Number.isFinite(center) ? center : val;
    if (Number.isFinite(cur) && Number.isFinite(v)) {
      t.push(cur);
      db.push(v);
    }
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('frame:')) {
      flush();
      const m = /pts_time:(-?[\d.]+)/.exec(line);
      cur = m ? +m[1] : NaN;
      val = NaN;
      center = NaN;
    } else if (line.startsWith('lavfi.astats.Overall.RMS_level=')) {
      val = parseFloat(line.slice(31));
    } else if (line.startsWith('lavfi.astats.3.RMS_level=')) {
      center = parseFloat(line.slice(25));
    }
  }
  flush();
  return { t, db };
}
