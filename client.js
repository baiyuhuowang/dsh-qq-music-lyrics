window.__ModuleLoader__.load({
  id: '@local/qq-music-lyrics',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useMemo } = React;

    const NS = 'qqMusicLyrics';
    const ENDPOINT = '/qq-music-lyrics/state';
    const POLL_MS = 1000;
    const RETRY_POLL_MS = 2000;
    const TICK_MS = 250;
    const EMPTY_LINES = [];
    const PANEL_ID = 'qqml-lyrics-panel';

    const DICT = {
      zh: {
        region: 'QQ 音乐歌词',
        nowPlaying: '正在播放',
        paused: '已暂停',
        loading: '正在加载歌词…',
        noLyrics: '暂无歌词',
        lyricError: '歌词加载失败，将自动重试',
        expand: '展开歌词',
        collapse: '收起歌词',
        lyricsRegion: '歌词',
        progress: '播放进度',
        backToCurrent: '回到当前歌词',
        controls: '播放控制',
        previous: '上一首',
        next: '下一首',
        play: '播放',
        pause: '暂停',
      },
      en: {
        region: 'QQ Music lyrics',
        nowPlaying: 'Now playing',
        paused: 'Paused',
        loading: 'Loading lyrics…',
        noLyrics: 'No lyrics available',
        lyricError: 'Could not load lyrics — retrying automatically',
        expand: 'Expand lyrics',
        collapse: 'Collapse lyrics',
        lyricsRegion: 'Lyrics',
        progress: 'Playback progress',
        backToCurrent: 'Back to current line',
        controls: 'Playback controls',
        previous: 'Previous track',
        next: 'Next track',
        play: 'Play',
        pause: 'Pause',
      },
    };

    const CSS = [
      '.qqml-dock{--qqml-unlit:color-mix(in srgb, var(--dsw-alias-label-primary) 55%, transparent);box-sizing:border-box;flex:none;width:calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset));max-width:calc(var(--dsh-composer-card-max-width) - 4 * var(--dsh-composer-dock-inset));margin:0 auto;container-type:inline-size;}',
      '.qqml-card{position:relative;isolation:isolate;overflow:hidden;box-sizing:border-box;border:0;--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);box-shadow:var(--dsw-elevation-panel);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);}',
      '.qqml-card-clickable{cursor:pointer;}',
      '.qqml-card-clickable:hover .qqml-head{background:var(--dsw-alias-interactive-bg-hover);}',
      '.qqml-head{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:36px;padding:4px 5px 4px 12px;border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-primary);}',
      '.qqml-toggle{box-sizing:border-box;display:flex;flex:1 1 auto;align-items:center;gap:8px;min-width:0;min-height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;}',
      '.qqml-toggle:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px;}',
      '.qqml-controls{display:inline-flex;flex:none;align-items:center;}',
      '.qqml-ctrl{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;}',
      '.qqml-ctrl:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}',
      '.qqml-ctrl:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:1px;}',
      '.qqml-note{display:inline-flex;flex:none;align-items:center;justify-content:center;width:16px;height:16px;color:var(--dsw-alias-state-business-primary);}',
      '.qqml-meta{display:flex;align-items:baseline;gap:6px;flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;}',
      '.qqml-title{flex:0 1 auto;min-width:0;overflow:hidden;font-size:13px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;}',
      '.qqml-artist{flex:0 100 auto;min-width:0;overflow:hidden;font-size:13px;line-height:24px;font-weight:400;color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;}',
      '.qqml-artist::before{content:"·";margin-right:6px;color:var(--dsw-alias-label-caption);}',
      '.qqml-time{flex:none;font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);white-space:nowrap;}',
      '.qqml-status{display:inline-flex;flex:none;align-items:center;gap:5px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap;}',
      '.qqml-dot{flex:none;width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-label-caption);}',
      '.qqml-dot-playing{background:var(--dsw-alias-state-business-primary);animation:qqml-pulse 1.8s ease-in-out infinite;}',
      '@keyframes qqml-pulse{0%,100%{opacity:1;transform:scale(1);}50%{opacity:.45;transform:scale(.8);}}',
      '.qqml-chevron{display:grid;flex:none;place-items:center;width:28px;height:28px;color:var(--dsw-alias-label-tertiary);transition:transform .18s ease;}',
      '.qqml-chevron-open{transform:rotate(180deg);}',
      '.qqml-lyric{display:flex;flex-direction:column;gap:1px;min-width:0;padding:2px 12px 10px;}',
      '.qqml-cur{overflow:hidden;font-size:14px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;}',
      '.qqml-cur-idle{font-weight:400;color:var(--qqml-unlit);}',
      '.qqml-trans{overflow:hidden;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap;}',
      '.qqml-hint{padding:2px 12px 10px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);}',
      '.qqml-hint-error{color:var(--dsw-alias-state-error-primary);}',
      '.qqml-panel{position:relative;padding:0 12px 8px;}',
      '.qqml-resume{position:absolute;right:18px;bottom:14px;display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;line-height:18px;font-weight:500;cursor:pointer;box-shadow:var(--dsw-elevation-panel);}',
      '.qqml-resume:hover{background:var(--dsw-alias-bg-layer-3);}',
      '.qqml-resume:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px;}',
      '.qqml-list{position:relative;display:flex;flex-direction:column;gap:2px;max-height:208px;margin:0;padding:4px;overflow-y:auto;list-style:none;scroll-behavior:smooth;}',
      '.qqml-line{padding:4px 8px;border-radius:var(--dsw-radius-sm);font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);transition:color .2s ease;}',
      '.qqml-line-past{color:var(--qqml-unlit);}',
      '.qqml-line-current{font-weight:600;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 2px 0 0 var(--dsw-alias-state-business-primary);}',
      '.qqml-line-text{display:block;white-space:normal;word-break:break-word;}',
      '.qqml-line-trans{display:block;margin-top:1px;font-size:12px;line-height:18px;font-weight:400;color:var(--dsw-alias-label-secondary);}',
      '.qqml-line-current .qqml-line-trans{color:var(--dsw-alias-label-secondary);}',
      '.qqml-fill{--qqml-p:0;color:transparent;-webkit-text-fill-color:transparent;background-image:linear-gradient(90deg,var(--dsw-alias-state-business-primary) 0%,var(--dsw-alias-state-business-primary) calc(var(--qqml-p) * 100%),var(--qqml-unlit) calc(var(--qqml-p) * 100%),var(--qqml-unlit) 100%);-webkit-background-clip:text;background-clip:text;}',
      '.qqml-progress{position:relative;width:100%;height:2px;overflow:hidden;background:var(--dsw-alias-border-l1);}',
      '.qqml-progress-fill{position:absolute;top:0;bottom:0;left:0;height:100%;border-radius:999px;background:var(--dsw-alias-state-business-primary);transition:width .25s linear;}',
      '@container (max-width:720px){.qqml-time{display:none;}}',
      '@container (max-width:560px){.qqml-status-text{display:none;}}',
      '@media (prefers-reduced-motion:reduce){.qqml-dot-playing{animation:none;}.qqml-chevron,.qqml-line,.qqml-progress-fill{transition:none;}.qqml-list{scroll-behavior:auto;}}',
    ].join('');

    const STYLE_ELEMENT = h('style', { dangerouslySetInnerHTML: { __html: CSS } });

    function formatTime(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
      const total = Math.floor(seconds);
      const m = Math.floor(total / 60);
      const s = total % 60;
      return m + ':' + (s < 10 ? '0' + s : String(s));
    }

    function NoteIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M6.2 11.6V4.2l7-1.6v7.4',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        h('circle', { cx: 4.6, cy: 11.8, r: 1.8, fill: 'currentColor' }),
        h('circle', { cx: 11.6, cy: 10.2, r: 1.8, fill: 'currentColor' }),
      );
    }

    function ChevronIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M4 6l4 4 4-4',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      );
    }

    const ICON_PREV = 'M6 6h2v12H6zM9.5 12 18 6v12z';
    const ICON_NEXT = 'M16 6h2v12h-2zM6 6l8.5 6L6 18z';
    const ICON_PLAY = 'M8 5v14l11-7z';
    const ICON_PAUSE = 'M6 5h4v14H6zM14 5h4v14h-4z';

    function ControlIcon({ d }) {
      return h(
        'svg',
        { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'currentColor', 'aria-hidden': 'true' },
        h('path', { d }),
      );
    }

    function LyricsDock(props) {
      const tr =
        typeof props.t === 'function'
          ? props.t
          : (key) => (DICT.en && DICT.en[key]) || key;

      const [snapshot, setSnapshot] = useState(null);
      const [expanded, setExpanded] = useState(false);
      const [now, setNow] = useState(() => Date.now());
      const listRef = useRef(null);
      const dockRef = useRef(null);
      const [follow, setFollow] = useState(true);
      const scrollLockRef = useRef(0);
      const scrollTargetRef = useRef(-1);

      // Poll the host route while the view is mounted; hide after repeated failures.
      useEffect(() => {
        let cancelled = false;
        let timer = null;
        let failures = 0;
        let controller = null;

        const schedule = (ms) => {
          if (cancelled) return;
          timer = setTimeout(poll, ms);
        };

        const poll = async () => {
          controller = new AbortController();
          const timeout = setTimeout(() => {
            try {
              controller.abort();
            } catch {
              /* ignore */
            }
          }, 4000);
          try {
            const res = await fetch(ENDPOINT, {
              signal: controller.signal,
              cache: 'no-store',
              headers: { accept: 'application/json' },
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (cancelled) return;
            if (data && data.ok) {
              failures = 0;
              setSnapshot({ state: data, at: Date.now() });
              setNow(Date.now());
            } else {
              failures += 1;
              if (failures >= 3) setSnapshot(null);
            }
          } catch {
            if (cancelled) return;
            failures += 1;
            if (failures >= 3) setSnapshot(null);
          } finally {
            clearTimeout(timeout);
          }
          schedule(failures > 0 ? RETRY_POLL_MS : POLL_MS);
        };

        poll();
        return () => {
          cancelled = true;
          if (timer) clearTimeout(timer);
          if (controller) {
            try {
              controller.abort();
            } catch {
              /* ignore */
            }
          }
        };
      }, []);

      const state = snapshot ? snapshot.state : null;
      const track = state && state.available && state.track ? state.track : null;
      const lyrics = state && state.lyrics ? state.lyrics : null;
      const playing = Boolean(track && track.playing);
      const trackKey = track
        ? [track.title, track.artist, track.album, track.duration].join('\u0001')
        : '';

      // Local clock between polls so the active line and progress bar stay smooth.
      useEffect(() => {
        if (!playing) return undefined;
        const id = setInterval(() => setNow(Date.now()), TICK_MS);
        return () => clearInterval(id);
      }, [playing]);

      const positionAt = (time) => {
        if (!track) return 0;
        let pos = track.position;
        if (track.playing) pos += Math.max(0, (time - snapshot.at) / 1000);
        if (track.duration > 0) pos = Math.min(pos, track.duration);
        return Math.max(0, pos);
      };

      const position = useMemo(() => positionAt(now), [track, now, snapshot]);

      const lines = lyrics && lyrics.status === 'ok' ? lyrics.lines : EMPTY_LINES;

      const index = useMemo(() => {
        if (lines.length === 0) return -1;
        const threshold = position + 0.12;
        let lo = 0;
        let hi = lines.length - 1;
        let ans = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (lines[mid].t <= threshold) {
            ans = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        return ans;
      }, [lines, position]);

      // Word-by-word (or whole-line) fill is driven straight from a rAF loop so
      // the highlight advances smoothly instead of stepping with the 250ms clock.
      useEffect(() => {
        if (!track || !playing || lines.length === 0) return undefined;
        let raf = 0;
        let last = 0;
        const step = (time) => {
          raf = requestAnimationFrame(step);
          if (time - last < 33) return;
          last = time;
          const root = dockRef.current;
          if (!root) return;
          const fills = root.querySelectorAll('.qqml-fill');
          if (fills.length === 0) return;
          const pos = positionAt(Date.now());
          for (const el of fills) {
            const t = Number(el.dataset.t);
            const d = Number(el.dataset.d);
            const end = Number(el.dataset.end);
            let p;
            if (Number.isFinite(end)) p = (pos - t) / Math.max(0.05, end - t);
            else p = d > 0 ? (pos - t) / d : pos >= t ? 1 : 0;
            el.style.setProperty('--qqml-p', Math.min(1, Math.max(0, p)).toFixed(3));
          }
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
      }, [playing, trackKey, expanded, index, lines, snapshot]);

      // A new song or a fresh expand always resumes following the active line.
      useEffect(() => {
        setFollow(true);
      }, [expanded, trackKey]);

      // Keep the active line centred while following. Depends only on the line
      // index and song identity — never on the polled lyrics array — so manual
      // scrolling is not overridden every second.
      useEffect(() => {
        if (!expanded || !follow) return;
        const container = listRef.current;
        if (!container) return;
        const el = container.querySelector('.qqml-line-current');
        if (!el) return;
        const top = Math.max(0, el.offsetTop - (container.clientHeight - el.offsetHeight) / 2);
        const reduce =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        scrollTargetRef.current = top;
        scrollLockRef.current = Date.now() + (reduce ? 150 : 800);
        container.scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
      }, [expanded, follow, index, trackKey]);

      // The user scrolled the list by hand: stop auto-follow until they ask
      // for the current line again (or the song changes / the card re-expands).
      const handleScroll = () => {
        if (!expanded) return;
        const container = listRef.current;
        if (!container) return;
        if (Date.now() < scrollLockRef.current) return;
        if (scrollTargetRef.current >= 0 && Math.abs(container.scrollTop - scrollTargetRef.current) <= 2) return;
        if (follow) setFollow(false);
      };

      const sendControl = (command) => {
        fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command }),
        }).catch(() => {
          /* the next poll reflects the real player state */
        });
      };

      const handleCardClick = (event) => {
        const target = event.target;
        if (target && typeof target.closest === 'function') {
          if (target.closest('.qqml-controls')) return;
          if (expanded && !target.closest('.qqml-head')) return;
        }
        setExpanded((v) => !v);
      };

      // The current line renders as fill spans: one per QRC word when word
      // timings exist, otherwise a single span covering the whole line.
      const renderKaraoke = (line, i) => {
        if (Array.isArray(line.words) && line.words.length > 0) {
          return line.words.map((w, wi) =>
            h(
              'span',
              { key: wi, className: 'qqml-fill', 'data-t': w.t, 'data-d': w.d },
              w.w,
            ),
          );
        }
        const next = lines[i + 1];
        const dur = Number(line.dur);
        const end = dur > 0 ? line.t + dur : next ? next.t : line.t + 5;
        return h('span', { className: 'qqml-fill', 'data-t': line.t, 'data-end': end }, line.text);
      };

      if (!track) return null;

      const duration = Number(track.duration) || 0;
      const percent = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
      const statusLabel = playing ? tr('nowPlaying') : tr('paused');
      const toggleLabel = expanded ? tr('collapse') : tr('expand');
      const headerLabel =
        statusLabel +
        ' · ' +
        track.title +
        (track.artist ? ' — ' + track.artist : '') +
        ' — ' +
        toggleLabel;

      const header = h(
        'div',
        { className: 'qqml-head' },
        h(
          'button',
          {
            type: 'button',
            className: 'qqml-toggle',
            'aria-expanded': expanded,
            'aria-controls': expanded ? PANEL_ID : undefined,
            'aria-label': headerLabel,
          },
          h('span', { className: 'qqml-note' }, h(NoteIcon)),
          h(
            'span',
            { className: 'qqml-meta' },
            h('span', { className: 'qqml-title' }, track.title),
            track.artist ? h('span', { className: 'qqml-artist' }, track.artist) : null,
          ),
        ),
        h(
          'span',
          { className: 'qqml-controls', role: 'group', 'aria-label': tr('controls') },
          h(
            'button',
            {
              type: 'button',
              className: 'qqml-ctrl',
              'aria-label': tr('previous'),
              title: tr('previous'),
              onClick: () => sendControl('prev'),
            },
            h(ControlIcon, { d: ICON_PREV }),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'qqml-ctrl',
              'aria-label': playing ? tr('pause') : tr('play'),
              title: playing ? tr('pause') : tr('play'),
              onClick: () => sendControl('toggle'),
            },
            h(ControlIcon, { d: playing ? ICON_PAUSE : ICON_PLAY }),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'qqml-ctrl',
              'aria-label': tr('next'),
              title: tr('next'),
              onClick: () => sendControl('next'),
            },
            h(ControlIcon, { d: ICON_NEXT }),
          ),
        ),
        duration > 0
          ? h('span', { className: 'qqml-time' }, formatTime(position) + ' / ' + formatTime(duration))
          : null,
        h(
          'span',
          { className: 'qqml-status' },
          h('span', {
            className: 'qqml-dot' + (playing ? ' qqml-dot-playing' : ''),
            'aria-hidden': 'true',
          }),
          h('span', { className: 'qqml-status-text' }, statusLabel),
        ),
        h(
          'span',
          { className: 'qqml-chevron' + (expanded ? ' qqml-chevron-open' : ''), 'aria-hidden': 'true' },
          h(ChevronIcon),
        ),
      );

      let body;
      if (expanded) {
        if (lyrics && lyrics.status === 'ok' && lines.length > 0) {
          body = h(
            'div',
            { id: PANEL_ID, className: 'qqml-panel' },
            h(
              'ul',
              { className: 'qqml-list', ref: listRef, 'aria-label': tr('lyricsRegion'), onScroll: handleScroll },
              lines.map((line, i) =>
                h(
                  'li',
                  {
                    key: i,
                    className:
                      'qqml-line' +
                      (i === index ? ' qqml-line-current' : i < index ? ' qqml-line-past' : ''),
                    'aria-current': i === index ? 'true' : undefined,
                  },
                  h(
                    'span',
                    { className: 'qqml-line-text' },
                    i === index ? renderKaraoke(line, i) : line.text,
                  ),
                  line.trans ? h('span', { className: 'qqml-line-trans' }, line.trans) : null,
                ),
              ),
            ),
            !follow
              ? h(
                  'button',
                  { type: 'button', className: 'qqml-resume', onClick: () => setFollow(true) },
                  tr('backToCurrent'),
                )
              : null,
          );
        } else {
          body = h('div', { id: PANEL_ID, className: 'qqml-hint' + (lyrics && lyrics.status === 'error' ? ' qqml-hint-error' : '') }, statusHint(lyrics, lines, tr));
        }
      } else if (lyrics && lyrics.status === 'ok' && lines.length > 0) {
        const upcoming = index < 0;
        const current = upcoming ? lines[0] : lines[index];
        body = h(
          'div',
          { className: 'qqml-lyric', role: 'group', 'aria-label': tr('lyricsRegion') },
          h(
            'span',
            { className: 'qqml-cur' + (upcoming ? ' qqml-cur-idle' : '') },
            upcoming ? current.text : renderKaraoke(current, index),
          ),
          current.trans ? h('span', { className: 'qqml-trans' }, current.trans) : null,
        );
      } else {
        body = h('div', { className: 'qqml-hint' + (lyrics && lyrics.status === 'error' ? ' qqml-hint-error' : '') }, statusHint(lyrics, lines, tr));
      }

      const progress =
        duration > 0
          ? h(
              'div',
              {
                className: 'qqml-progress',
                role: 'progressbar',
                'aria-label': tr('progress'),
                'aria-valuemin': 0,
                'aria-valuemax': Math.round(duration),
                'aria-valuenow': Math.round(position),
                'aria-valuetext': formatTime(position) + ' / ' + formatTime(duration),
              },
              h('div', { className: 'qqml-progress-fill', style: { width: percent.toFixed(2) + '%' } }),
            )
          : null;

      return h(
        'div',
        { className: 'qqml-dock', ref: dockRef },
        STYLE_ELEMENT,
        h(
          'section',
          {
            className: 'qqml-card' + (expanded ? '' : ' qqml-card-clickable'),
            'aria-label': tr('region'),
            onClick: handleCardClick,
          },
          header,
          body,
          progress,
        ),
      );
    }

    function statusHint(lyrics, lines, tr) {
      if (!lyrics || lyrics.status === 'loading' || lyrics.status === 'idle') return tr('loading');
      if (lyrics.status === 'error') return tr('lyricError');
      if (lyrics.status === 'ok' && lines.length > 0) return '';
      return tr('noLyrics');
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'qq-music-lyrics: dictionaries');
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'qq-music-lyrics',
              order: 20,
              locale: NS,
            },
            LyricsDock,
          ),
        );
      },
    };
  },
});
