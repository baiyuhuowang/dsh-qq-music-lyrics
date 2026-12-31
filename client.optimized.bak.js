window.__ModuleLoader__.load({
  id: '@local/qq-music-lyrics',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = React;
    const createPortal = ReactDOM.createPortal;

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const ENDPOINT = '/qq-music-lyrics/state';
const POLL_MS = 1000;
const ROW_H = 46;
const STORE_KEY = Symbol.for('qq-music-lyrics.store.v3');
const OFFSET_KEY = 'qq-music-lyrics.offset';
const SETTINGS_KEY = 'qq-music-lyrics.settings';
const DEFAULT_SETTINGS = { trans: true, fontSize: 1, showProgress: true, pollMs: POLL_MS, lyricOffset: 0 };
const POLL_CHOICES = [500, 1000, 2000];
const FONT_CHOICES = [
  { value: 0.85, label: '小' },
  { value: 1, label: '中' },
  { value: 1.18, label: '大' },
];
const OFFSET_MIN = -0.5;
const OFFSET_MAX = 0.5;
const OFFSET_STEP = 0.1;
const CONTROL_COMMANDS = new Set(['toggle', 'play', 'pause', 'next', 'prev']);
const EMPTY = {
  ok: false,
  available: false,
  pending: true,
  track: null,
  lyrics: { status: 'idle', lines: [] },
  error: null,
};

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function loadSaved(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function saveSaved(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: keep working without persistence */
  }
}

function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const pollMs = POLL_CHOICES.includes(Number(s.pollMs)) ? Number(s.pollMs) : DEFAULT_SETTINGS.pollMs;
  const fontSize = FONT_CHOICES.some((f) => f.value === Number(s.fontSize)) ? Number(s.fontSize) : DEFAULT_SETTINGS.fontSize;
  const rawOffset = Number(s.lyricOffset);
  const lyricOffset = Number.isFinite(rawOffset) ? clamp(Math.round(rawOffset * 10) / 10, OFFSET_MIN, OFFSET_MAX) : 0;
  return {
    trans: s.trans !== false,
    fontSize,
    showProgress: s.showProgress !== false,
    pollMs,
    lyricOffset,
  };
}

function formatOffset(sec) {
  const v = Math.round(sec * 10) / 10;
  if (v === 0) return '0.0s';
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}s ${v > 0 ? '提前' : '延后'}`;
}

/* ------------------------------------------------------------------ */
/* Shared store: survives HMR, owns polling and transport commands     */
/* ------------------------------------------------------------------ */

function createStore() {
  let snapshot = { ...EMPTY, receivedAt: 0, serverTime: 0 };
  const listeners = new Set();
  let timer = null;
  let pollMs = POLL_MS;
  let inFlight = false;
  let dirty = false;
  let seq = 0;

  const emit = () => {
    for (const fn of listeners) {
      try {
        fn();
      } catch {
        /* a broken listener must not break polling */
      }
    }
  };

  async function load() {
    if (inFlight) {
      dirty = true;
      return;
    }
    inFlight = true;
    const mySeq = ++seq;
    try {
      const res = await fetch(ENDPOINT, { cache: 'no-store' });
      if (!res.ok) throw new Error(`http ${res.status}`);
      const data = await res.json();
      if (mySeq === seq) {
        snapshot = {
          ...EMPTY,
          ...data,
          receivedAt: Date.now(),
          serverTime: Number(data?.serverTime) || Date.now(),
          error: null,
        };
      }
    } catch (error) {
      if (mySeq === seq) snapshot = { ...snapshot, error: String(error?.message ?? error) };
    } finally {
      inFlight = false;
      emit();
      if (dirty) {
        dirty = false;
        load();
      }
    }
  }

  return {
    subscribe(fn) {
      listeners.add(fn);
      if (!timer) {
        load();
        timer = setInterval(load, pollMs);
      }
      return () => {
        listeners.delete(fn);
        if (listeners.size === 0) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    setPollMs(next) {
      const value = POLL_CHOICES.includes(Number(next)) ? Number(next) : POLL_MS;
      if (value === pollMs) return;
      pollMs = value;
      if (timer) {
        clearInterval(timer);
        timer = setInterval(load, pollMs);
      }
    },
    getSnapshot() {
      return snapshot;
    },
    control(command, extra = {}) {
      if (!CONTROL_COMMANDS.has(command)) return Promise.resolve(false);
      return fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ command, ...extra }),
      })
        .then((res) => res.json().catch(() => null))
        .then((data) => {
          load();
          return Boolean(data?.ok);
        })
        .catch(() => false);
    },
  };
}

const store = (globalThis[STORE_KEY] ??= createStore());

/* ------------------------------------------------------------------ */
/* Icons                                                               */
/* ------------------------------------------------------------------ */

function Icon({ d, stroke = false }) {
  return h('svg', { viewBox: '0 0 24 24', className: stroke ? 'qqml-stroke' : undefined, 'aria-hidden': 'true' },
    h('path', { d }));
}

const ICON_PREV = 'M6 6h2v12H6zM9.5 12 18 6v12z';
const ICON_NEXT = 'M16 6h2v12h-2zM6 6l8.5 6L6 18z';
const ICON_PLAY = 'M8 5v14l11-7z';
const ICON_PAUSE = 'M6 5h4v14H6zM14 5h4v14h-4z';
const ICON_SETTINGS = 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1';
const ICON_CHEVRON_DOWN = 'M6 9l6 6 6-6';
const ICON_CHEVRON_UP = 'M6 15l6-6 6 6';

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const CSS = `
.qqml-root {
  position: fixed;
  inset: 0;
  z-index: 2147482000;
  pointer-events: none;
  font-family: "Microsoft YaHei UI", "PingFang SC", "Segoe UI", system-ui, sans-serif;
}
.qqml-panel {
  position: fixed;
  width: min(560px, calc(100vw - 24px));
  box-sizing: border-box;
  pointer-events: auto;
  color: #f3f4ff;
  background: linear-gradient(180deg, rgba(22, 24, 44, 0.88), rgba(10, 11, 22, 0.92));
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 18px;
  box-shadow: 0 14px 44px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(18px) saturate(1.2);
  overflow: hidden;
  user-select: none;
  transition: box-shadow 0.3s ease;
  --qqml-hot-a: #ffd166;
  --qqml-hot-b: #ff7ab6;
  --qqml-dim: rgba(255, 255, 255, 0.42);
}
.qqml-panel.is-drag { box-shadow: 0 20px 64px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 200, 140, 0.25); }
.qqml-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px 6px 14px;
  cursor: grab;
  touch-action: none;
}
.qqml-bar:active { cursor: grabbing; }
.qqml-meta { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 6px; white-space: nowrap; overflow: hidden; }
.qqml-title { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 13px; font-weight: 600; }
.qqml-artist { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 11px; color: rgba(255, 255, 255, 0.55); }
.qqml-actions { display: flex; align-items: center; gap: 2px; flex-shrink: 0; }
.qqml-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.75);
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  line-height: 1;
  font-size: 12px;
  transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease;
}
.qqml-btn:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
.qqml-btn:active { transform: scale(0.92); }
.qqml-btn.is-on { color: var(--qqml-hot-a); }
.qqml-btn svg { width: 15px; height: 15px; fill: currentColor; display: block; }
.qqml-btn svg.qqml-stroke { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.qqml-times { font-size: 11px; font-variant-numeric: tabular-nums; color: rgba(255, 255, 255, 0.6); white-space: nowrap; margin-left: 4px; }
.qqml-offline { font-size: 10px; color: #ff8a8a; white-space: nowrap; margin-right: 4px; }
.qqml-body { padding: 0 14px 9px; }
.qqml-compact { cursor: pointer; }
.qqml-hint { font-size: 12px; line-height: 24px; color: rgba(255, 255, 255, 0.45); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: default; }
.qqml-viewport {
  position: relative;
  height: 210px;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 18%, #000 82%, transparent 100%);
  mask-image: linear-gradient(180deg, transparent 0, #000 18%, #000 82%, transparent 100%);
}
.qqml-line {
  position: absolute;
  left: 0;
  right: 0;
  top: 82px;
  height: 46px;
  box-sizing: border-box;
  padding: 0 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  transition: translate 0.5s cubic-bezier(0.22, 0.9, 0.3, 1), opacity 0.4s ease;
  opacity: 0;
  pointer-events: none;
  will-change: translate;
}
.qqml-line[data-state="active"] { opacity: 1; }
.qqml-line[data-state="near"] { opacity: 0.55; }
.qqml-line[data-state="far"] { opacity: 0.2; }
.qqml-line[data-state="hidden"] { opacity: 0; }
.qqml-text {
  max-width: 100%;
  font-size: calc(17px * var(--qqml-fs, 1));
  font-weight: 500;
  line-height: calc(24px * var(--qqml-fs, 1));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  letter-spacing: 0.02em;
}
.qqml-line[data-state="active"] .qqml-text { font-size: calc(21px * var(--qqml-fs, 1)); font-weight: 700; text-shadow: 0 0 18px rgba(255, 170, 110, 0.25); }
.qqml-trans {
  margin-top: 2px;
  max-width: 100%;
  font-size: calc(12px * var(--qqml-fs, 1));
  line-height: calc(16px * var(--qqml-fs, 1));
  color: rgba(255, 255, 255, 0.5);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.qqml-fill {
  color: var(--qqml-dim);
  -webkit-text-fill-color: var(--qqml-dim);
  background-image: none;
}
.qqml-line[data-state="active"] .qqml-fill {
  --p: 0;
  color: transparent;
  -webkit-text-fill-color: transparent;
  background-image: linear-gradient(
    90deg,
    var(--qqml-hot-a) 0%,
    var(--qqml-hot-b) calc(var(--p) * 100%),
    var(--qqml-dim) calc(var(--p) * 100%),
    var(--qqml-dim) 100%
  );
  -webkit-background-clip: text;
  background-clip: text;
}
.qqml-line-compact {
  position: static;
  height: auto;
  padding: 0;
  display: block;
  text-align: left;
  opacity: 1;
  pointer-events: auto;
  translate: none;
  transition: none;
  will-change: auto;
}
.qqml-line-compact .qqml-text,
.qqml-line-compact[data-state="active"] .qqml-text {
  font-size: calc(15px * var(--qqml-fs, 1));
  line-height: calc(24px * var(--qqml-fs, 1));
  font-weight: 600;
  text-shadow: none;
}
.qqml-line.qqml-bump { animation: qqml-bump 0.7s cubic-bezier(0.2, 0.8, 0.2, 1); }
@keyframes qqml-bump {
  0% { transform: scale(1.07); }
  55% { transform: scale(0.985); }
  100% { transform: scale(1); }
}
.qqml-foot { padding: 0 14px 10px; }
.qqml-progress { position: relative; height: 16px; }
.qqml-progress::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 6px;
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.16);
}
.qqml-progress-fill {
  position: absolute;
  left: 0;
  top: 6px;
  height: 4px;
  width: 0%;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--qqml-hot-a), var(--qqml-hot-b));
}
.qqml-progress-thumb {
  position: absolute;
  top: 8px;
  left: 0%;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 0 10px rgba(255, 180, 120, 0.7);
  opacity: 0;
  transition: opacity 0.15s ease;
}
.qqml-progress:hover .qqml-progress-thumb { opacity: 1; }
.qqml-mask {
  position: fixed;
  inset: 0;
  z-index: 2147482001;
  background: rgba(4, 6, 14, 0.5);
  display: grid;
  place-items: center;
  pointer-events: auto;
}
.qqml-modal {
  width: min(400px, calc(100vw - 32px));
  box-sizing: border-box;
  color: #f3f4ff;
  background: linear-gradient(180deg, rgba(26, 28, 52, 0.98), rgba(12, 13, 26, 0.98));
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 16px;
  box-shadow: 0 28px 90px rgba(0, 0, 0, 0.65);
  padding: 14px 18px 14px;
  user-select: none;
  font-family: "Microsoft YaHei UI", "PingFang SC", "Segoe UI", system-ui, sans-serif;
}
.qqml-modal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
.qqml-modal-title { font-size: 14px; font-weight: 700; }
.qqml-set-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 0; font-size: 12px; border-top: 1px solid rgba(255, 255, 255, 0.07); }
.qqml-set-label { color: rgba(255, 255, 255, 0.72); white-space: nowrap; }
.qqml-set-ctl { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.qqml-set-val { min-width: 84px; text-align: center; font-variant-numeric: tabular-nums; color: rgba(255, 255, 255, 0.8); font-size: 12px; }
.qqml-set-btn { appearance: none; border: 1px solid rgba(255, 255, 255, 0.14); background: rgba(255, 255, 255, 0.06); color: rgba(255, 255, 255, 0.75); border-radius: 8px; padding: 3px 9px; font-size: 11px; line-height: 1.3; cursor: pointer; font-family: inherit; transition: background 0.15s ease, color 0.15s ease; }
.qqml-set-btn:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
.qqml-set-btn.is-on { color: #ffd166; border-color: rgba(255, 209, 102, 0.5); }
.qqml-set-btn:disabled { opacity: 0.35; cursor: default; }
.qqml-modal-foot { display: flex; justify-content: flex-end; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255, 255, 255, 0.07); }
`;

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

function Stage() {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const track = snap.available && snap.track ? snap.track : null;
  const lines = Array.isArray(snap.lyrics?.lines) ? snap.lyrics.lines : [];
  const status = snap.lyrics?.status ?? 'idle';

  const [activeIdx, setActiveIdx] = useState(0);
  const [replayKey, setReplayKey] = useState(0);
  const [pos, setPos] = useState({ x: 0, y: 0, ready: false });
  const [hot, setHot] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState(() => normalizeSettings(loadSaved(SETTINGS_KEY, null)));
  const [dragging, setDragging] = useState(false);

  const anchorRef = useRef({ pos: 0, at: 0, playing: false, key: '' });
  const linesRef = useRef(lines);
  const durationRef = useRef(0);
  const stageRef = useRef(null);
  const panelRef = useRef(null);
  const fillRef = useRef(null);
  const thumbRef = useRef(null);
  const curTimeRef = useRef(null);
  const dragRef = useRef(null);
  const posRef = useRef(pos);
  const activeRef = useRef(0);
  const trackRef = useRef(track);
  const offsetRef = useRef(settings.lyricOffset);

  linesRef.current = lines;
  durationRef.current = track ? Number(track.duration) || 0 : 0;
  posRef.current = pos;
  trackRef.current = track;
  offsetRef.current = settings.lyricOffset;

  const updateSettings = (patch) => {
    setSettings((prev) => {
      const next = normalizeSettings({ ...prev, ...patch });
      saveSaved(SETTINGS_KEY, next);
      return next;
    });
  };

  useEffect(() => {
    if (typeof store.setPollMs === 'function') store.setPollMs(settings.pollMs);
  }, [settings.pollMs]);

  /* ---- Re-anchor the clock on every poll; replay on pause / jump / song change ---- */
  useEffect(() => {
    const now = Date.now();
    const prev = anchorRef.current;
    if (!track) {
      anchorRef.current = { pos: 0, at: now, playing: false, key: '' };
      return;
    }
    const key = `${track.title}|${track.artist}`;
    const predicted = prev.playing ? prev.pos + (now - prev.at) / 1000 : prev.pos;
    const sinceServer = Math.max(0, (now - snap.serverTime) / 1000);
    const target = (Number(track.position) || 0) + (track.playing ? sinceServer : 0);
    const error = target - predicted;
    let replay = false;
    let nextPos = target;
    if (!prev.key) replay = true;
    else if (prev.key !== key) replay = true;
    else if (prev.playing && !track.playing) replay = true;
    else if (Math.abs(error) > 2.5) replay = true;
    else if (!prev.playing && track.playing) nextPos = target;
    else nextPos = predicted + error * 0.4;
    const dur = Number(track.duration) || 0;
    if (dur > 0) nextPos = clamp(nextPos, 0, dur);
    anchorRef.current = {
      pos: nextPos,
      at: now,
      playing: Boolean(track.playing),
      key,
    };
    if (replay) setReplayKey((k) => k + 1);
  }, [snap, track]);

  /* ---- 60fps DOM updates: karaoke fills, progress, time, active line ---- */
  useEffect(() => {
    let raf = 0;
    const step = () => {
      const a = anchorRef.current;
      const now = Date.now();
      const dur = durationRef.current;
      let cur = a.pos + (a.playing ? (now - a.at) / 1000 : 0);
      if (cur < 0) cur = 0;
      if (dur > 0) cur = Math.min(cur, dur);
      const lyricCur = cur + offsetRef.current;

      const ls = linesRef.current;
      let idx = 0;
      if (ls.length > 0 && lyricCur >= ls[0].t) {
        let lo = 0;
        let hi = ls.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (ls[mid].t <= lyricCur) lo = mid;
          else hi = mid - 1;
        }
        idx = lo;
      }
      if (idx !== activeRef.current) {
        activeRef.current = idx;
        setActiveIdx(idx);
      }

      const root = stageRef.current;
      if (root) {
        const activeEl = root.querySelector('.qqml-line[data-state="active"]');
        if (activeEl) {
          const line = ls[idx];
          if (line && Array.isArray(line.words) && line.words.length > 0) {
            const spans = activeEl.querySelectorAll('.qqml-fill');
            const n = Math.min(spans.length, line.words.length);
            for (let i = 0; i < n; i++) {
              const w = line.words[i];
              const p = w.d > 0 ? (lyricCur - w.t) / w.d : lyricCur >= w.t ? 1 : 0;
              spans[i].style.setProperty('--p', clamp(p, 0, 1).toFixed(3));
            }
          } else if (line) {
            const el = activeEl.querySelector('.qqml-fill');
            if (el) {
              const end = idx + 1 < ls.length ? ls[idx + 1].t : line.t + (line.dur || 5);
              const p = (lyricCur - line.t) / Math.max(0.05, end - line.t);
              el.style.setProperty('--p', clamp(p, 0, 1).toFixed(3));
            }
          }
        }
      }

      const ratio = dur > 0 ? clamp(cur / dur, 0, 1) : 0;
      if (fillRef.current) fillRef.current.style.width = `${(ratio * 100).toFixed(2)}%`;
      if (thumbRef.current) thumbRef.current.style.left = `${(ratio * 100).toFixed(2)}%`;
      if (curTimeRef.current) {
        const text = formatTime(cur);
        if (curTimeRef.current.textContent !== text) curTimeRef.current.textContent = text;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  /* ---- Replay the bump animation on the active line ---- */
  useEffect(() => {
    if (!replayKey) return;
    const root = stageRef.current;
    if (!root) return;
    const el = root.querySelector('.qqml-line[data-state="active"]');
    if (!el) return;
    el.classList.remove('qqml-bump');
    void el.offsetWidth;
    el.classList.add('qqml-bump');
  }, [replayKey]);

  /* ---- Panel position: restore, default, clamp, keep on screen ---- */
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const clampPos = () => {
      const cur = posRef.current;
      if (!cur.ready) return;
      const r = el.getBoundingClientRect();
      const x = clamp(cur.x, 8, Math.max(8, window.innerWidth - r.width - 8));
      const y = clamp(cur.y, 8, Math.max(8, window.innerHeight - r.height - 8));
      if (x !== cur.x || y !== cur.y) {
        const next = { x, y, ready: true };
        posRef.current = next;
        setPos(next);
      }
    };
    if (!posRef.current.ready) {
      const r = el.getBoundingClientRect();
      const saved = loadSaved(OFFSET_KEY, null);
      const w = r.width;
      const h = r.height;
      const defX = (window.innerWidth - w) / 2;
      const defY = window.innerHeight - h - 96;
      const x = clamp(
        saved && Number.isFinite(saved.x) ? saved.x : defX,
        8,
        Math.max(8, window.innerWidth - w - 8),
      );
      const y = clamp(
        saved && Number.isFinite(saved.y) ? saved.y : defY,
        8,
        Math.max(8, window.innerHeight - h - 8),
      );
      const next = { x, y, ready: true };
      posRef.current = next;
      setPos(next);
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(clampPos) : null;
    ro?.observe(el);
    window.addEventListener('resize', clampPos);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', clampPos);
    };
  }, [Boolean(track)]);

  /* ---- Keyboard shortcuts while hovered or focused ---- */
  useEffect(() => {
    if (!hot || settingsOpen) return;
    const onKey = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const tr = trackRef.current;
      if (!tr) return;
      if (e.code === 'Space') {
        e.preventDefault();
        store.control(tr.playing ? 'pause' : 'play');
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        store.control('next');
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        store.control('prev');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hot, settingsOpen]);

  /* ---- Close the settings dialog with Escape ---- */
  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

  /* ---- Drag handlers (panel move) ---- */
  const onDragStart = (e) => {
    if (e.button !== 0) return;
    if (e.target && e.target.closest && e.target.closest('button, input')) return;
    const el = panelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    dragRef.current = { sx: e.clientX, sy: e.clientY, x: r.left, y: r.top, last: null };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onDragMove = (e) => {
    const d = dragRef.current;
    const el = panelRef.current;
    if (!d || !el) return;
    const r = el.getBoundingClientRect();
    const x = clamp(d.x + (e.clientX - d.sx), 8, Math.max(8, window.innerWidth - r.width - 8));
    const y = clamp(d.y + (e.clientY - d.sy), 8, Math.max(8, window.innerHeight - r.height - 8));
    d.last = { x, y };
    const next = { x, y, ready: true };
    posRef.current = next;
    setPos(next);
  };
  const onDragEnd = (e) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (d.last) saveSaved(OFFSET_KEY, d.last);
  };

  if (!track) return null;

  const hasLyrics = lines.length > 0;
  const artistLine = [track.artist, track.album].filter(Boolean).join(' · ') || '未知歌手';
  const titleLine = track.title || '未知歌曲';
  const curLine = hasLyrics ? lines[Math.min(activeIdx, lines.length - 1)] : null;
  const hint = status === 'loading' ? '正在匹配歌词…' : status === 'error' ? '歌词获取失败' : '暂无歌词 · 欣赏舞台吧';

  const lyricLine = (line) => h('div', { className: 'qqml-text' },
    Array.isArray(line.words) && line.words.length > 0
      ? line.words.map((w, wi) => h('span', { key: wi, className: 'qqml-fill' }, w.w))
      : h('span', { className: 'qqml-fill' }, line.text));

  const settingsModal = settingsOpen ? h('div', {
    className: 'qqml-mask',
    onMouseDown: (e) => { if (e.target === e.currentTarget) setSettingsOpen(false); },
  },
    h('div', { className: 'qqml-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '歌词设置' },
      h('div', { className: 'qqml-modal-head' },
        h('div', { className: 'qqml-modal-title' }, '歌词设置'),
        h('button', {
          type: 'button',
          className: 'qqml-btn',
          title: '关闭设置',
          'aria-label': '关闭设置',
          onClick: () => setSettingsOpen(false),
        }, '✕')),
      h('div', { className: 'qqml-set-row' },
        h('span', { className: 'qqml-set-label' }, '歌词偏移'),
        h('div', { className: 'qqml-set-ctl' },
          h('button', {
            type: 'button',
            className: 'qqml-set-btn',
            title: '歌词延后 0.1 秒',
            'aria-label': '歌词延后 0.1 秒',
            disabled: settings.lyricOffset <= OFFSET_MIN,
            onClick: () => updateSettings({ lyricOffset: settings.lyricOffset - OFFSET_STEP }),
          }, '−'),
          h('span', { className: 'qqml-set-val' }, formatOffset(settings.lyricOffset)),
          h('button', {
            type: 'button',
            className: 'qqml-set-btn',
            title: '歌词提前 0.1 秒',
            'aria-label': '歌词提前 0.1 秒',
            disabled: settings.lyricOffset >= OFFSET_MAX,
            onClick: () => updateSettings({ lyricOffset: settings.lyricOffset + OFFSET_STEP }),
          }, '+'))),
      h('div', { className: 'qqml-set-row' },
        h('span', { className: 'qqml-set-label' }, '翻译'),
        h('div', { className: 'qqml-set-ctl' },
          h('button', {
            type: 'button',
            className: `qqml-set-btn${settings.trans ? ' is-on' : ''}`,
            title: '显示或隐藏翻译',
            'aria-label': '切换翻译显示',
            onClick: () => updateSettings({ trans: !settings.trans }),
          }, settings.trans ? '开' : '关'))),
      h('div', { className: 'qqml-set-row' },
        h('span', { className: 'qqml-set-label' }, '字号'),
        h('div', { className: 'qqml-set-ctl' },
          FONT_CHOICES.map((f) => h('button', {
            key: f.value,
            type: 'button',
            className: `qqml-set-btn${settings.fontSize === f.value ? ' is-on' : ''}`,
            title: `字号 ${f.label}`,
            'aria-label': `字号 ${f.label}`,
            onClick: () => updateSettings({ fontSize: f.value }),
          }, f.label)))),
      h('div', { className: 'qqml-set-row' },
        h('span', { className: 'qqml-set-label' }, '进度条'),
        h('div', { className: 'qqml-set-ctl' },
          h('button', {
            type: 'button',
            className: `qqml-set-btn${settings.showProgress ? ' is-on' : ''}`,
            title: '显示或隐藏进度条',
            'aria-label': '切换进度条显示',
            onClick: () => updateSettings({ showProgress: !settings.showProgress }),
          }, settings.showProgress ? '开' : '关'))),
      h('div', { className: 'qqml-set-row' },
        h('span', { className: 'qqml-set-label' }, '轮询'),
        h('div', { className: 'qqml-set-ctl' },
          POLL_CHOICES.map((ms) => h('button', {
            key: ms,
            type: 'button',
            className: `qqml-set-btn${settings.pollMs === ms ? ' is-on' : ''}`,
            title: `每 ${ms / 1000} 秒刷新`,
            'aria-label': `轮询间隔 ${ms / 1000} 秒`,
            onClick: () => updateSettings({ pollMs: ms }),
          }, `${ms / 1000}s`)))),
      h('div', { className: 'qqml-modal-foot' },
        h('button', {
          type: 'button',
          className: 'qqml-set-btn',
          title: '恢复默认设置',
          'aria-label': '恢复默认设置',
          onClick: () => updateSettings({ ...DEFAULT_SETTINGS }),
        }, '恢复默认设置')))) : null;

  return createPortal(
    h('div', { className: 'qqml-root' },
      h('style', null, CSS),
      h('section', {
        ref: panelRef,
        className: `qqml-panel${track.playing ? '' : ' is-paused'}${dragging ? ' is-drag' : ''}`,
        style: {
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          visibility: pos.ready ? 'visible' : 'hidden',
          '--qqml-fs': String(settings.fontSize),
        },
        onMouseEnter: () => setHot(true),
        onMouseLeave: () => setHot(false),
        onFocus: () => setHot(true),
        onBlur: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHot(false); },
      },
        h('header', {
          className: 'qqml-bar',
          onPointerDown: onDragStart,
          onPointerMove: onDragMove,
          onPointerUp: onDragEnd,
          onPointerCancel: onDragEnd,
        },
          h('div', { className: 'qqml-meta' },
            h('div', { className: 'qqml-title' }, titleLine),
            h('div', { className: 'qqml-artist' }, artistLine)),
          h('div', { className: 'qqml-actions' },
            h('button', {
              type: 'button',
              className: `qqml-btn${settingsOpen ? ' is-on' : ''}`,
              title: '歌词设置',
              'aria-label': '歌词设置',
              onClick: () => setSettingsOpen((v) => !v),
            }, h(Icon, { stroke: true, d: ICON_SETTINGS })),
            h('button', {
              type: 'button',
              className: `qqml-btn${expanded ? ' is-on' : ''}`,
              title: expanded ? '收起歌词' : '展开歌词',
              'aria-label': expanded ? '收起歌词' : '展开歌词',
              onClick: () => setExpanded((v) => !v),
            }, h(Icon, { stroke: true, d: expanded ? ICON_CHEVRON_UP : ICON_CHEVRON_DOWN })),
            h('button', {
              type: 'button',
              className: 'qqml-btn',
              title: '上一首 (←)',
              'aria-label': '上一首',
              onClick: () => store.control('prev'),
            }, h(Icon, { d: ICON_PREV })),
            h('button', {
              type: 'button',
              className: 'qqml-btn',
              title: track.playing ? '暂停 (空格)' : '播放 (空格)',
              'aria-label': track.playing ? '暂停' : '播放',
              onClick: () => store.control('toggle'),
            }, h(Icon, { d: track.playing ? ICON_PAUSE : ICON_PLAY })),
            h('button', {
              type: 'button',
              className: 'qqml-btn',
              title: '下一首 (→)',
              'aria-label': '下一首',
              onClick: () => store.control('next'),
            }, h(Icon, { d: ICON_NEXT })),
            snap.error ? h('span', { className: 'qqml-offline', title: snap.error }, '离线') : null,
            h('div', { className: 'qqml-times' },
              h('span', { ref: curTimeRef }, '0:00'), ' / ', formatTime(Number(track.duration) || 0)))),
        h('div', { className: 'qqml-body' },
          hasLyrics
            ? (expanded
                ? h('div', { className: 'qqml-viewport', ref: stageRef },
                    lines.map((line, i) => {
                      const dist = Math.abs(i - activeIdx);
                      const state = dist === 0 ? 'active' : dist === 1 ? 'near' : dist === 2 ? 'far' : 'hidden';
                      return h('div', {
                        key: i,
                        className: 'qqml-line',
                        'data-state': state,
                        style: { translate: `0 ${(i - activeIdx) * ROW_H}px` },
                      },
                        lyricLine(line),
                        line.trans && settings.trans ? h('div', { className: 'qqml-trans' }, line.trans) : null);
                    }))
                : h('div', {
                    className: 'qqml-compact',
                    ref: stageRef,
                    title: '点击展开歌词',
                    onClick: () => setExpanded(true),
                  }, h('div', { className: 'qqml-line qqml-line-compact', 'data-state': 'active' }, lyricLine(curLine))))
            : h('div', { className: 'qqml-line qqml-line-compact qqml-hint', ref: stageRef }, hint)),
        expanded && settings.showProgress ? h('footer', { className: 'qqml-foot' },
          h('div', { className: 'qqml-progress', role: 'progressbar', 'aria-label': '播放进度', 'aria-valuemin': 0, 'aria-valuemax': 100 },
            h('div', { className: 'qqml-progress-fill', ref: fillRef }),
            h('div', { className: 'qqml-progress-thumb', ref: thumbRef }))) : null,
      ),
      settingsModal),
    document.body,
  );
}

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'qq-music-lyrics',
          order: 5,
        }, Stage));
      },
    };
  },
});
