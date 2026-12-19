import { useEffect, useRef, useState, type ReactNode } from 'react';
import { preload } from 'react-dom';
import { phoneCropAt } from './filmCrop';

/**
 * Film A behind the V3 first screen. Same loading rules as the live home's SkyLayer:
 *   - the poster is the CSS background, so it shows before, instead of and after the video;
 *     a high-priority preload makes it the fast largest paint;
 *   - the video is added only after the page `load` event, and never for reduced motion,
 *     Save-Data or 3G and slower;
 *   - video and button carry `data-prerender-strip`, so the static HTML never holds a video;
 *   - the button's state comes from media events, not from what was asked for.
 * On top of that the film pauses while it is scrolled away, and comes back unless the
 * visitor paused it.
 */
const FILM = '/home-v3/CocoTrip-A.mp4';
const POSTER = '/home-v3/CocoTrip-A-poster.jpg';
const SLOW_CONNECTIONS = new Set(['slow-2g', '2g', '3g']);

function wantsStill(): boolean {
  if (typeof window === 'undefined') return true;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
    || conn?.saveData === true
    || SLOW_CONNECTIONS.has(conn?.effectiveType || '');
}

function pageLoaded(): boolean {
  return typeof document !== 'undefined' && document.readyState === 'complete';
}

interface Props {
  playLabel: string;
  pauseLabel: string;
  /** Sits left of the play / pause button (the film credits link). */
  children?: ReactNode;
}

export function FilmLayer({ playLabel, pauseLabel, children }: Props) {
  preload(POSTER, { as: 'image', fetchPriority: 'high' });
  const [video, setVideo] = useState(() => !wantsStill());
  const [loaded, setLoaded] = useState(pageLoaded);
  const [playing, setPlaying] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const userPaused = useRef(false);
  const showVideo = video && loaded;

  const play = () => {
    const el = ref.current;
    if (!el) return;
    el.muted = true;
    // A refusal leaves the element paused; `playing` is only ever set by the media events.
    el.play()?.catch(() => setPlaying(false));
  };

  const dropVideo = () => {
    setPlaying(false);
    setVideo(false);
  };

  useEffect(() => {
    if (!video || loaded) return;
    const onLoad = () => setLoaded(true);
    window.addEventListener('load', onLoad, { once: true });
    if (pageLoaded()) onLoad(); // `load` may have fired between render and this effect
    return () => window.removeEventListener('load', onLoad);
  }, [video, loaded]);

  useEffect(() => {
    const el = ref.current;
    if (!showVideo || !el) return;
    // A fast failure can fire `error` before React attaches `onError`.
    if (el.error) {
      dropVideo();
      return;
    }
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) el.pause();
      else if (!userPaused.current) play();
    }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [showVideo]);

  // Phone crop: one style write per film frame actually shown. The frame's own time drives it,
  // so pause, seek and loop need no extra code. Browsers without the callback keep the still crop.
  useEffect(() => {
    const el = ref.current;
    if (!showVideo || !el || !('requestVideoFrameCallback' in el)) return;
    const phone = window.matchMedia('(max-width: 767px)');
    let id = 0;
    const follow = (second: number) => {
      el.style.setProperty('--film-x', phoneCropAt(second).toFixed(4));
      id = el.requestVideoFrameCallback((_, frame) => follow(frame.mediaTime));
    };
    const sync = () => {
      el.cancelVideoFrameCallback(id);
      if (phone.matches) follow(el.currentTime);
    };
    sync();
    phone.addEventListener('change', sync);
    return () => {
      phone.removeEventListener('change', sync);
      el.cancelVideoFrameCallback(id);
    };
  }, [showVideo]);

  const toggle = () => {
    userPaused.current = playing;
    if (playing) ref.current?.pause();
    else play();
  };

  return (
    <>
      <div className="v3-film" aria-hidden="true">
        {showVideo && (
          <video
            ref={ref}
            data-prerender-strip=""
            // No `poster`: the layer's background already shows it, and on phones the first film
            // frame has another crop, so a second copy would jump sideways.
            src={FILM}
            muted
            loop
            playsInline
            disablePictureInPicture
            preload="auto"
            onPlaying={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={dropVideo}
          />
        )}
        <div className="v3-film__scrim" />
      </div>
      <div className="v3-film__controls">
        {children}
        {showVideo && (
          <button
            type="button"
            className="v3-film__toggle"
            data-prerender-strip=""
            data-state={playing ? 'playing' : 'paused'}
            aria-label={playing ? pauseLabel : playLabel}
            onClick={toggle}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              {playing
                ? <path d="M7 5h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm8 0h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
                : <path d="M8 5.5v13l11-6.5z" />}
            </svg>
          </button>
        )}
      </div>
    </>
  );
}
