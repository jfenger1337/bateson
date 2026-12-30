import { useCallback, useEffect, useRef, useState } from 'react';
import { PIXELS } from './pixels';
import { dur, reduced } from '@/lib/motion';

// The launch: bare ground, and bateson's mark where it lives on the empty page (Empty.tsx), its two rings open. They
// fill in, left then right, and the page comes in around the settled mark. Nothing travels. The frames are the mark's
// own in pixels.ts, and its place is measured on the page, so the page's mark takes over where this one stops.

const SEEN = 'bateson:splash';
const SHOW_AT = 60; // the open mark
const LEFT_AT = 300; // the left ring starts to fill
const RIGHT_AT = 570; // then the right
const ROW_MS = 80; // a ring fills a row at a time, three rows
const LIFT_AT = 860; // settled a beat, and the page comes in
const FADE_MS = 450; // --dur-arrive
export const DONE_AT = LIFT_AT + FADE_MS;
const LONGEST_MS = 4000; // never in the way for longer, whatever happens

// Not when something is waiting for you: on Windows a question opens the window, every time, and the splash stood
// in front of it. Then the page is simply there. With nothing waiting, it plays.
//
// Once per launch: the Mac app's web view keeps sessionStorage across reloads, so a new build does not replay it.
function shouldPlay() {
  if (reduced()) return false;
  try { return !sessionStorage.getItem(SEEN); } catch { return true; }
}

const GRID = 24;

/** The settle frames, open rings to all three dots, each as its cells. */
const FRAMES = PIXELS.settle.frames.slice(0, 7).map((frame) =>
  frame.trim().split('\n').flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [{ x, y }] : []))));

/** Where the mark's grid is in the window, and the size of a cell. */
type Place = { x: number; y: number; cell: number };

function home(): Place | null {
  const r = document.querySelector('.calm-mark svg')?.getBoundingClientRect();
  // On the screen's own pixels, where the browser draws that mark: its place on the page can fall between two.
  const snap = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
  return r ? { x: snap(r.left), y: snap(r.top), cell: r.width / GRID } : null;
}

/** The mark at `ms`, as one path. */
function frame(ms: number, to: Place) {
  if (ms < SHOW_AT) return '';
  const rows = (since: number) => Math.min(3, 1 + Math.floor((ms - since) / ROW_MS));
  const cells = FRAMES[ms < LEFT_AT ? 0 : ms < RIGHT_AT ? rows(LEFT_AT) : 3 + rows(RIGHT_AT)];
  const c = to.cell;
  return cells.map((p) => `M${to.x + p.x * c} ${to.y + p.y * c}h${c}v${c}h${-c}z`).join('');
}

/**
 * `waiting`: whether something is in front of you (an item, or the server not answering), once the page knows.
 * Until it does the splash is its bare ground; then it plays, or with something waiting gets out of the way at once.
 * Something arriving while it plays ends it early, as a click or a key does.
 */
export function Splash({ waiting }: { waiting?: boolean }) {
  const [phase, setPhase] = useState<'ground' | 'playing' | 'lifting' | 'leaving' | 'gone'>(() => (shouldPlay() ? 'ground' : 'gone'));
  const pixels = useRef<SVGPathElement>(null);
  const leave = useCallback(() => setPhase((p) => (p === 'gone' ? p : 'leaving')), []);
  const moving = phase === 'playing' || phase === 'lifting';
  const showing = phase !== 'gone';

  useEffect(() => {
    if (waiting === false) setPhase((p) => (p === 'ground' ? 'playing' : p));
    else if (waiting) setPhase((p) => (p === 'ground' || p === 'gone' ? 'gone' : 'leaving'));
  }, [waiting]);

  useEffect(() => {
    try { sessionStorage.setItem(SEEN, '1'); } catch { /* private window: it just plays again */ }
  }, []);

  useEffect(() => {
    if (!moving) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const ms = Math.max(0, now - t0), to = home();
      if (!to) { leave(); return; } // another page is open: there is no mark to become
      if (ms >= DONE_AT) { setPhase('gone'); return; }
      if (ms >= LIFT_AT) setPhase((p) => (p === 'playing' ? 'lifting' : p));
      pixels.current?.setAttribute('d', frame(ms, to));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [moving, leave]);

  useEffect(() => {
    if (!showing) return;
    const t = window.setTimeout(leave, LONGEST_MS);
    window.addEventListener('keydown', leave);
    return () => { clearTimeout(t); window.removeEventListener('keydown', leave); };
  }, [showing, leave]);

  useEffect(() => {
    if (phase !== 'leaving') return;
    const t = window.setTimeout(() => setPhase('gone'), dur('--dur-arrive', 450));
    return () => clearTimeout(t);
  }, [phase]);

  if (!showing) return null;
  return (
    <div className={`splash splash-${phase}`} onClick={leave} role="img" aria-label="bateson">
      <svg className="splash-pixels" shapeRendering="crispEdges" aria-hidden><path ref={pixels} /></svg>
    </div>
  );
}
