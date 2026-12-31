/**
 * qq-music-lyrics — host half.
 *
 * Watches the Windows System Media Transport Controls (SMTC) for the QQ Music
 * desktop player, looks up the song on QQ Music's public search endpoint and
 * returns the LRC lyrics for it. Everything is exposed on one small anonymous
 * JSON route that the client half polls while a chat view is open.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decryptQrc } from './qrc.js';

const ROUTE = '/qq-music-lyrics/state';
const SCRIPT_PATH = fileURLToPath(new URL('./smtc.ps1', import.meta.url));

const POLL_INTERVAL_MS = 1000;
const IDLE_STOP_MS = 15000;
const WATCHDOG_MS = 5000;
const RESTART_DELAY_MS = 3000;
const FETCH_TIMEOUT_MS = 8000;
const ERROR_RETRY_MS = 15000;
const NONE_RETRY_MS = 60000;
const CACHE_LIMIT = 100;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const QQ_HEADERS = {
  'user-agent': UA,
  referer: 'https://y.qq.com/',
  accept: 'application/json, text/plain, */*',
};

/* ------------------------------------------------------------------ */
/* Song matching                                                       */
/* ------------------------------------------------------------------ */

/** Lowercase, drop bracketed suffixes, and keep only letters and digits. */
export function normalize(value) {
  let s = String(value ?? '');
  try {
    s = s.normalize('NFKC');
  } catch {
    /* ignore */
  }
  s = s.toLowerCase();
  let previous;
  do {
    previous = s;
    s = s.replace(/\([^()]*\)|\[[^[\]\]]*\]|\{[^{}]*\}/g, ' ');
  } while (s !== previous);
  return s.replace(/[^\p{L}\p{N}]+/gu, '');
}

function toCandidate(item) {
  const singers = Array.isArray(item?.singer)
    ? item.singer.map((s) => String(s?.name ?? '')).filter(Boolean)
    : [];
  return {
    mid: String(item?.mid ?? item?.songmid ?? ''),
    name: String(item?.name ?? item?.songname ?? ''),
    title: String(item?.title ?? item?.name ?? ''),
    singers,
    album: String(item?.album?.name ?? item?.albumname ?? ''),
    interval: Number(item?.interval ?? 0) || 0,
  };
}

/** Higher is better; a candidate needs a title hit to be considered at all. */
export function scoreCandidate(candidate, track) {
  const qTitle = normalize(track.title);
  if (!qTitle) return -Infinity;
  const cName = normalize(candidate.name);
  const cTitle = normalize(candidate.title);
  let titleScore = 0;
  if (cName && cName === qTitle) titleScore = 8;
  else if (cTitle && cTitle === qTitle) titleScore = 6;
  else if (cTitle && (cTitle.startsWith(qTitle) || cTitle.includes(qTitle))) titleScore = 3;
  else if (cName.length >= 2 && qTitle.includes(cName)) titleScore = 2;
  if (titleScore === 0) return -Infinity;

  const qArtist = normalize(track.artist);
  let artistScore = 0;
  if (qArtist) {
    for (const singer of candidate.singers) {
      const n = normalize(singer);
      if (!n) continue;
      if (n === qArtist) artistScore = Math.max(artistScore, 5);
      else if (qArtist.includes(n) || n.includes(qArtist)) artistScore = Math.max(artistScore, 3);
    }
  }

  let durationScore = 0;
  const duration = Number(track.duration) || 0;
  if (duration > 5 && candidate.interval > 0) {
    const diff = Math.abs(duration - candidate.interval);
    if (diff <= 2) durationScore = 4;
    else if (diff <= 5) durationScore = 2;
    else if (diff > 15) durationScore = -2;
  }

  const albumScore =
    track.album && normalize(track.album) === normalize(candidate.album) ? 1 : 0;

  return titleScore + artistScore + durationScore + albumScore;
}

export function pickBest(candidates, track) {
  let best = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const score = scoreCandidate(candidate, track);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return bestScore >= 8 ? best : null;
}

/**
 * Picks a candidate when the user typed the search terms by hand. The track
 * title may not match at all (that is the point of the override), so the
 * candidate is scored against the override string instead.
 */
export function pickBestOverride(candidates, query, track) {
  const q = normalize(query);
  if (!q) return null;
  const duration = Number(track?.duration) || 0;
  let best = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const names = [normalize(candidate.name), normalize(candidate.title)].filter(Boolean);
    let score = 0;
    if (names.some((n) => n === q)) score = 12;
    else if (names.some((n) => n.length >= 2 && (q.includes(n) || n.includes(q)))) score = 8;
    if (score === 0) continue;
    for (const singer of candidate.singers) {
      const n = normalize(singer);
      if (n && n.length >= 2 && (q === n || q.includes(n))) score += 4;
    }
    if (duration > 5 && candidate.interval > 0 && Math.abs(duration - candidate.interval) <= 3) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return bestScore >= 8 ? best : null;
}

/* ------------------------------------------------------------------ */
/* LRC parsing                                                         */
/* ------------------------------------------------------------------ */

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const ENHANCED_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

function decodeEntities(text) {
  return text.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(apos|quot|amp|lt|gt));/g, (match, dec, hex, named) => {
    try {
      if (dec !== undefined) return String.fromCodePoint(Number(dec));
      if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
      switch (named) {
        case 'apos':
          return "'";
        case 'quot':
          return '"';
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
      }
    } catch {
      /* invalid code point: keep the original text */
    }
    return match;
  });
}

/** Parses one LRC document into sorted, de-duplicated `{ t, text }` lines. */
export function parseLrc(text) {
  const out = [];
  if (typeof text !== 'string' || text.length === 0) return out;

  let offsetMs = 0;
  const offsetMatch = /\[offset\s*:\s*([+-]?\d+)\s*\]/i.exec(text);
  if (offsetMatch) offsetMs = Number(offsetMatch[1]) || 0;

  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(TIME_TAG)];
    if (tags.length === 0) continue;
    let body = raw.replace(TIME_TAG, '').replace(ENHANCED_TAG, '');
    body = decodeEntities(body).trim();
    if (!body) continue;
    for (const tag of tags) {
      const minutes = Number(tag[1]);
      const seconds = Number(tag[2]);
      const fraction = tag[3] ?? '';
      let ms = 0;
      if (fraction.length === 1) ms = Number(fraction) * 100;
      else if (fraction.length === 2) ms = Number(fraction) * 10;
      else if (fraction.length === 3) ms = Number(fraction);
      let t = minutes * 60 + seconds + ms / 1000 - offsetMs / 1000;
      if (!Number.isFinite(t)) continue;
      if (t < 0) t = 0;
      out.push({ t: Math.round(t * 1000) / 1000, text: body });
    }
  }

  out.sort((a, b) => a.t - b.t);
  const seen = new Set();
  const result = [];
  for (const line of out) {
    const key = `${line.t}\u0000${line.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(line);
  }
  return result;
}

/** Attaches translations whose timestamps match an original line. */
export function mergeTranslation(lines, transText) {
  if (lines.length === 0) return lines;
  const trans = parseLrc(transText);
  if (trans.length === 0) return lines;
  const byTime = new Map();
  for (const line of trans) {
    const key = Math.round(line.t * 100);
    if (!byTime.has(key)) byTime.set(key, line.text);
  }
  for (const line of lines) {
    let match = byTime.get(Math.round(line.t * 100));
    if (match === undefined) {
      let bestDiff = 0.15;
      for (const t of trans) {
        const diff = Math.abs(t.t - line.t);
        if (diff <= bestDiff) {
          bestDiff = diff;
          match = t.text;
        }
      }
    }
    if (match !== undefined) line.trans = match;
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/* QRC (word-by-word) parsing                                          */
/* ------------------------------------------------------------------ */

const QRC_LINE = /^\[(\d+),(\d+)\](.*)$/;
const QRC_WORD = /\((\d+),(\d+)\)/g;

/** Parses decrypted QQ Music QRC content into lines with absolute word timings. */
export function parseQrc(text) {
  const out = [];
  if (typeof text !== 'string' || text.length === 0) return out;
  const attr = /LyricContent="([\s\S]*?)"/.exec(text);
  const content = decodeEntities(attr ? attr[1] : text);
  for (const raw of content.split(/\r?\n/)) {
    const lineMatch = QRC_LINE.exec(raw.trim());
    if (!lineMatch) continue;
    const body = lineMatch[3];
    const tags = [...body.matchAll(QRC_WORD)];
    if (tags.length === 0) continue;
    const words = [];
    // QRC writes each word's text BEFORE its timing tag:
    //   [lineStart,lineDur]first(start,dur)second(start,dur)...
    // so a word spans from the end of the previous tag to the start of its own.
    for (let i = 0; i < tags.length; i += 1) {
      const tag = tags[i];
      const prevEnd = i === 0 ? 0 : tags[i - 1].index + tags[i - 1][0].length;
      const w = body.slice(prevEnd, tag.index);
      if (!w) continue;
      words.push({
        t: Math.round(Number(tag[1])) / 1000,
        d: Math.round(Number(tag[2])) / 1000,
        w,
      });
    }
    // Any text left after the last timing tag is kept so the line stays complete.
    const lastTag = tags[tags.length - 1];
    const tail = body.slice(lastTag.index + lastTag[0].length);
    if (tail.trim()) {
      words.push({
        t: (Number(lastTag[1]) + Number(lastTag[2])) / 1000,
        d: 0,
        w: tail,
      });
    }
    if (words.length === 0) continue;
    const lineText = words.map((w) => w.w).join('').trim();
    if (!lineText) continue;
    const t = Math.round(Number(lineMatch[1])) / 1000;
    if (!Number.isFinite(t)) continue;
    out.push({ t, dur: Math.round(Number(lineMatch[2])) / 1000, text: lineText, words });
  }
  out.sort((a, b) => a.t - b.t);
  const seen = new Set();
  const result = [];
  for (const line of out) {
    const key = `${line.t}\u0000${line.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(line);
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* QQ Music endpoints                                                  */
/* ------------------------------------------------------------------ */

async function searchSong(query) {
  const url =
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
    encodeURIComponent(query) +
    '&format=json&p=1&n=8&cr=1&new_json=1&t=0';
  const res = await fetch(url, { headers: QQ_HEADERS, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`search HTTP ${res.status}`);
  const data = await res.json();
  const list = data?.data?.song?.list;
  return Array.isArray(list) ? list : [];
}

function decodeMaybeBase64(value) {
  const text = typeof value === 'string' ? value : '';
  if (text.includes('[')) return text;
  if (text.trim().length === 0) return text;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(text)) return text;
  try {
    const decoded = Buffer.from(text, 'base64').toString('utf8');
    if (decoded.includes('[')) return decoded;
  } catch {
    /* not base64 */
  }
  return text;
}

async function fetchLyric(mid) {
  const url =
    'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' +
    encodeURIComponent(mid) +
    '&format=json&nobase64=1';
  const res = await fetch(url, { headers: QQ_HEADERS, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`lyric HTTP ${res.status}`);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('lyric response is not JSON');
  }
  if (!data || typeof data.lyric !== 'string') return { lyric: '', trans: '' };
  return {
    lyric: decodeMaybeBase64(data.lyric),
    trans: decodeMaybeBase64(data.trans),
  };
}

/** Fetches and decrypts the word-by-word QRC lyric; resolves to null when unavailable. */
async function fetchQrc(mid) {
  const payload = JSON.stringify({
    comm: { ct: 24, cv: 0 },
    req: {
      module: 'music.musichallSong.PlayLyricInfo',
      method: 'GetPlayLyricInfo',
      param: { songMID: mid, songID: 0, qrc: 1, trans: 1 },
    },
  });
  const url = 'https://u.y.qq.com/cgi-bin/musicu.fcg?data=' + encodeURIComponent(payload);
  const res = await fetch(url, { headers: QQ_HEADERS, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`qrc HTTP ${res.status}`);
  const data = await res.json();
  const hex = data?.req?.data?.lyric;
  if (typeof hex !== 'string' || hex.length < 16) return null;
  try {
    const lines = parseQrc(decryptQrc(hex));
    return lines.length > 0 ? lines : null;
  } catch {
    return null;
  }
}

/** Resolves the lyric lines for one track (network). Prefers word-level QRC, falls back to LRC. */
export async function resolveLyrics(track, searchOverride) {
  const override = typeof searchOverride === 'string' ? searchOverride.trim() : '';
  const query = override || `${track.title} ${track.artist}`.trim();
  if (!query) return [];
  const list = await searchSong(query);
  const candidates = list.map(toCandidate);
  const best = override ? pickBestOverride(candidates, override, track) : pickBest(candidates, track);
  if (!best || !best.mid) return [];
  const [lrcResult, qrcResult] = await Promise.allSettled([fetchLyric(best.mid), fetchQrc(best.mid)]);
  const lrc = lrcResult.status === 'fulfilled' ? lrcResult.value : { lyric: '', trans: '' };
  const qrcLines = qrcResult.status === 'fulfilled' ? qrcResult.value : null;
  if (qrcLines && qrcLines.length > 0) return mergeTranslation(qrcLines, lrc.trans);
  const lines = parseLrc(lrc.lyric);
  if (lines.length > 0) return mergeTranslation(lines, lrc.trans);
  if (lrcResult.status === 'rejected' && qrcResult.status === 'rejected') throw lrcResult.reason;
  return [];
}

/* ------------------------------------------------------------------ */
/* SMTC session selection                                              */
/* ------------------------------------------------------------------ */

export function selectTrack(raw) {
  const sessions = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const candidates = sessions.filter(
    (session) =>
      session && typeof session === 'object' && /qqmusic/i.test(String(session.Source ?? '')),
  );
  if (candidates.length === 0) return null;
  const session =
    candidates.find((s) => s.Status === 'Playing') ?? candidates.find((s) => s.Status === 'Paused');
  if (!session) return null;
  const title = String(session.Title ?? '').trim();
  if (!title) return null;

  const start = Number(session.Start) || 0;
  const end = Number(session.End) || 0;
  const duration = end - start;
  let position = Number(session.Position) || 0;
  if (session.Status === 'Playing') {
    const updated = Date.parse(session.LastUpdated);
    if (Number.isFinite(updated)) {
      const delta = (Date.now() - updated) / 1000;
      if (delta > 0 && delta <= 2.5) position += delta;
    }
  }
  if (duration > 0) position = Math.min(Math.max(position - start, 0), duration);
  else position = Math.max(position - start, 0);

  return {
    title,
    artist: String(session.Artist ?? '').trim(),
    album: String(session.Album ?? '').trim(),
    playing: session.Status === 'Playing',
    position: Math.round(position * 1000) / 1000,
    duration: duration > 0 ? Math.round(duration * 1000) / 1000 : 0,
  };
}

function lyricKey(track) {
  return [
    normalize(track.title),
    normalize(track.artist),
    normalize(track.album),
    Math.round(track.duration),
  ].join('|');
}

/* ------------------------------------------------------------------ */
/* Service                                                             */
/* ------------------------------------------------------------------ */

class MediaService {
  constructor() {
    this.child = null;
    this.rawState = null;
    this.lastAccess = 0;
    this.lyrics = { key: null, status: 'idle', lines: [], message: '' };
    this.lyricCache = new Map();
    this.lyricRequest = null;
    this.restartTimer = null;
    this.disposed = false;
    this.watchdog = setInterval(() => this.tick(), WATCHDOG_MS);
  }

  tick() {
    if (this.disposed) return;
    if (this.child && Date.now() - this.lastAccess > IDLE_STOP_MS) this.stopChild();
  }

  start() {
    if (this.child || this.disposed) return;
    let child;
    try {
      child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-STA',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-File',
          SCRIPT_PATH,
          '-Loop',
          '-IntervalMs',
          String(POLL_INTERVAL_MS),
          '-ParentPid',
          String(process.pid),
        ],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
      );
    } catch {
      this.scheduleRestart();
      return;
    }
    this.child = child;
    this.rawState = null;

    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) this.ingest(line);
      }
      if (buffer.length > 1024 * 1024) buffer = '';
    });
    // Drain stderr so the pipe never blocks; keep the tail only for debugging.
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      this.stderrTail = ((this.stderrTail ?? '') + chunk).slice(-2000);
    });
    child.on('error', () => this.handleExit(child));
    child.on('exit', () => this.handleExit(child));
  }

  ingest(line) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof parsed.command === 'string'
    ) {
      this.lastCommand = parsed;
      return;
    }
    if (Array.isArray(parsed)) this.rawState = parsed;
    else if (parsed && typeof parsed === 'object') this.rawState = parsed;
  }

  handleExit(child) {
    if (this.child !== child) return;
    this.child = null;
    this.rawState = null;
    if (this.disposed) return;
    if (Date.now() - this.lastAccess <= IDLE_STOP_MS) this.scheduleRestart();
  }

  scheduleRestart() {
    if (this.disposed || this.restartTimer) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.disposed) return;
      if (!this.child && Date.now() - this.lastAccess <= IDLE_STOP_MS) this.start();
    }, RESTART_DELAY_MS);
  }

  stopChild() {
    const child = this.child;
    this.child = null;
    this.rawState = null;
    if (!child) return;
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }

  /** Queues a transport command for the PowerShell loop; returns false when it is not running. */
  control(command) {
    this.lastAccess = Date.now();
    if (!this.child) this.start();
    const child = this.child;
    if (!child || !child.stdin || child.stdin.destroyed || !child.stdin.writable) return false;
    try {
      child.stdin.write(command + '\n');
      return true;
    } catch {
      return false;
    }
  }

  dispose() {
    this.disposed = true;
    clearInterval(this.watchdog);
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.stopChild();
  }

  cachePut(key, entry) {
    if (this.lyricCache.has(key)) this.lyricCache.delete(key);
    this.lyricCache.set(key, entry);
    while (this.lyricCache.size > CACHE_LIMIT) {
      const oldest = this.lyricCache.keys().next().value;
      this.lyricCache.delete(oldest);
    }
  }

  async loadLyrics(track, key, query) {
    let entry;
    try {
      const lines = await resolveLyrics(track, query);
      entry =
        lines.length > 0
          ? { status: 'ok', lines, message: '' }
          : { status: 'none', lines: [], message: '' };
    } catch (error) {
      entry = { status: 'error', lines: [], message: String(error?.message ?? error) };
    }
    entry.at = Date.now();
    if (this.disposed) return;
    this.cachePut(key, entry);
    if (this.lyrics.key === key) {
      this.lyrics = { key, status: entry.status, lines: entry.lines, message: entry.message };
    }
  }

  ensureLyrics(track, key, query) {
    const cached = this.lyricCache.get(key);
    if (cached) {
      const age = Date.now() - cached.at;
      const stale =
        (cached.status === 'error' && age > ERROR_RETRY_MS) ||
        (cached.status === 'none' && age > NONE_RETRY_MS);
      if (!stale) {
        if (cached.status !== 'error') this.cachePut(key, cached); // refresh LRU order
        if (this.lyrics.key !== key) {
          this.lyrics = { key, status: cached.status, lines: cached.lines, message: cached.message };
        }
        return;
      }
    }
    if (this.lyricRequest && this.lyricRequest.key === key) return;
    const request = { key, at: Date.now() };
    this.lyricRequest = request;
    this.lyrics = { key, status: 'loading', lines: [], message: '' };
    this.loadLyrics(track, key, query).finally(() => {
      if (this.lyricRequest === request) this.lyricRequest = null;
    });
  }

  getState(options) {
    this.lastAccess = Date.now();
    if (!this.child) this.start();
    const rawQuery = typeof options === 'string' ? options : options?.q;
    const override = typeof rawQuery === 'string' ? rawQuery.trim().slice(0, 120) : '';

    const track = selectTrack(this.rawState);
    if (!track) {
      if (this.lyrics.status !== 'idle') {
        this.lyrics = { key: null, status: 'idle', lines: [], message: '' };
      }
      return {
        ok: true,
        serverTime: Date.now(),
        available: false,
        pending: this.rawState === null,
        lyrics: { status: 'idle', lines: [] },
      };
    }

    const key = lyricKey(track) + (override ? '|q:' + normalize(override) : '');
    this.ensureLyrics(track, key, override);
    const lyrics = this.lyrics.key === key ? this.lyrics : { status: 'loading', lines: [] };

    return {
      ok: true,
      serverTime: Date.now(),
      available: true,
      track: {
        title: track.title,
        artist: track.artist,
        album: track.album,
        playing: track.playing,
        position: track.position,
        duration: track.duration,
      },
      lyrics: {
        status: lyrics.status,
        lines: lyrics.lines.map((line) => {
          const out = { t: line.t, text: line.text };
          if (line.trans) out.trans = line.trans;
          if (Array.isArray(line.words) && line.words.length > 0) out.words = line.words;
          return out;
        }),
      },
    };
  }
}

/* ------------------------------------------------------------------ */
/* Cordis entry                                                        */
/* ------------------------------------------------------------------ */

const CONTROL_COMMANDS = new Set(['toggle', 'play', 'pause', 'next', 'prev']);

function readJsonBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    request.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        reject(new Error('body too large'));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

export function apply(ctx) {
  const service = new MediaService();

  ctx.inject(['webServer'], (webCtx) => {
    const sendJson = (response, status, payload) => {
      const body = JSON.stringify(payload);
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-length': String(Buffer.byteLength(body)),
      });
      response.end(body);
    };

    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: ROUTE,
          auth: 'anonymous',
          async handler(request, response) {
            const method = String(request.method ?? 'GET').toUpperCase();
            if (method === 'POST') {
              let payload;
              try {
                payload = await readJsonBody(request, 1024);
              } catch {
                sendJson(response, 400, { ok: false, error: 'invalid body' });
                return;
              }
              const command = typeof payload?.command === 'string' ? payload.command : '';
              if (!CONTROL_COMMANDS.has(command)) {
                sendJson(response, 400, { ok: false, error: 'unknown command' });
                return;
              }
              if (service.control(command)) {
                sendJson(response, 200, { ok: true, queued: true, command });
              } else {
                sendJson(response, 503, { ok: false, queued: false, error: 'player not ready' });
              }
              return;
            }
            if (method !== 'GET' && method !== 'HEAD') {
              response.writeHead(405, { allow: 'GET, HEAD, POST', 'cache-control': 'no-store' });
              response.end();
              return;
            }
            let state;
            try {
              const url = new URL(request.url ?? ROUTE, 'http://localhost');
              state = service.getState({ q: url.searchParams.get('q') ?? '' });
            } catch (error) {
              state = { ok: false, available: false, error: String(error?.message ?? error) };
            }
            const body = JSON.stringify(state);
            response.writeHead(200, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
              'content-length': String(Buffer.byteLength(body)),
            });
            response.end(method === 'HEAD' ? undefined : body);
          },
        }),
      'qq-music-lyrics: state route',
    );

    webCtx.effect(
      () => () => service.dispose(),
      'qq-music-lyrics: media poller',
    );
  });
}
