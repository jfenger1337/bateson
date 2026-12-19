import { useCallback, useEffect, useRef, useState } from 'react';
import { PIXELS } from './pixels';
import { reduced } from '@/lib/motion';

// The launch: the pixels of bateson's mark lie loose all over the window. They all jump sideways into columns, wait a
// beat, and the columns close up and down into the mark, large, in the middle. Then it jumps to its place on the empty
// page (Empty.tsx), through whole sizes, and the page comes in around it. Pixels only ever move in whole cells. The
// cells are the mark's own in pixels.ts, and where it lands is measured on the page, so the page's mark takes over
// where this one stops. The scatter comes from a fixed seed: the same launch every time.

const SEEN = 'bateson:splash';
const GATHER_MS = 1000; // until the last pixel is in the large mark
const JUMPS = 8; // that each of the two moves takes
const HOP_AT = GATHER_MS + 150; // the large mark stays a beat
const HOP_MS = 420;
const LIFT_AT = GATHER_MS + 260; // the page comes in while the mark is on its way
const DONE_AT = HOP_AT + 2 * 30 + HOP_MS; // the dots leave 30 ms after one another
const FADE_MS = 450; // --dur-arrive
const LONGEST_MS = 4000; // never in the way for longer, whatever happens

// Not when something is waiting for you: on Windows a question opens the window, every time, and the splash stood
// in front of it for three seconds. Then the page is simply there. With nothing waiting, it plays as before.
//
// Once per launch: the Mac app's web view keeps sessionStorage across reloads, so a new build does not replay it.
function shouldPlay() {
  if (reduced()) return false;
  try { return !sessionStorage.getItem(SEEN); } catch { return true; }
}

// mulberry32: small, seeded, good enough for a scatter.
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A pixel: its cell in the mark, which dot it is in, where in the window it starts (0 to 1), when it shows, and how far behind the first it moves (0 to 1). */
type Loose = { x: number; y: number; dot: number; u: number; v: number; shows: number; late: number };

const GRID = 24;
const MIDDLE = 12.5; // of the mark, in cells

const LOOSE: Loose[] = (() => {
  const rand = rng(41);
  const rows = (frame: string) => frame.trim().split('\n');
  const full = rows(PIXELS.settle.frames[PIXELS.settle.rest]), open = rows(PIXELS.settle.frames[0]);
  const cells = full.flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [{ x, y }] : [])));
  // One start in each square of a coarse grid, so the scatter has no clumps or holes, dealt out in any order.
  const cols = 11, lines = Math.ceil(cells.length / cols);
  const starts = Array.from({ length: cols * lines }, (_, i) => ({
    u: ((i % cols) + 0.1 + rand() * 0.8) / cols, v: (Math.floor(i / cols) + 0.1 + rand() * 0.8) / lines, deal: rand(),
  })).sort((a, b) => a.deal - b.deal);
  return cells.map(({ x, y }, i) => {
    const dot = x < 9 ? 0 : x < 15 ? 1 : 2;
    // The big dot a little ahead, then the rings, then what fills them.
    const turn = dot === 2 ? 0.17 : open[y][x] === '#' ? 0.5 : 0.9;
    const shows = rand();
    return { x, y, dot, u: starts[i].u, v: starts[i].v, shows, late: (shows + turn) / 2 };
  });
})();

const clamp = (t: number) => Math.min(Math.max(t, 0), 1);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const jumps = (t: number, n: number) => Math.floor(t * n + 0.001) / n;

/** Where the mark's grid is in the window, and the size of a cell. */
type Place = { x: number; y: number; cell: number };

function large(): Place {
  const cell = innerWidth < 600 ? 6 : 8;
  return { x: Math.round(innerWidth / 2 - MIDDLE * cell), y: Math.round(innerHeight * 0.48 - MIDDLE * cell), cell };
}

function home(): Place | null {
  const r = document.querySelector('.calm-mark svg')?.getBoundingClientRect();
  // On the screen's own pixels, where the browser draws that mark: its place on the page can fall between two.
  const snap = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
  return r ? { x: snap(r.left), y: snap(r.top), cell: r.width / GRID } : null;
}

/** The pixels at `ms`, as one path. */
function frame(ms: number, to: Place) {
  const mid = large(), g = mid.cell;
  const square = (x: number, y: number, c: number) => `M${x} ${y}h${c}v${c}h${-c}z`;
  return LOOSE.map((p) => {
    if (ms >= HOP_AT) {
      const t = easeInOut(jumps(clamp((ms - HOP_AT - p.dot * 30) / HOP_MS), 9));
      if (t === 1) return square(to.x + p.x * to.cell, to.y + p.y * to.cell, to.cell);
      const c = Math.round(mix(g, to.cell, t));
      return square(Math.round(mix(mid.x, to.x, t)) + p.x * c, Math.round(mix(mid.y, to.y, t)) + p.y * c, c);
    }
    if (ms < p.shows * 110) return '';
    const x = mid.x + p.x * g, y = mid.y + p.y * g;
    // How much of one move is left, the move starting at `from` (a share of the whole): in jumps, quick in the middle.
    const left = (from: number) => 1 - jumps(easeInOut(clamp((ms / GATHER_MS - from - p.late * 0.16) / 0.3)), JUMPS);
    const cells = (far: number) => Math.round(far / g) * g;
    return square(x + cells((p.u * innerWidth - x) * left(0.08)), y + cells((p.v * innerHeight - y) * left(0.54)), g);
  }).join('');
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
    const t = window.setTimeout(() => setPhase('gone'), FADE_MS);
    return () => clearTimeout(t);
  }, [phase]);

  if (!showing) return null;
  return (
    <div className={`splash splash-${phase}`} onClick={leave} role="img" aria-label="bateson">
      <svg className="splash-pixels" shapeRendering="crispEdges" aria-hidden><path ref={pixels} /></svg>
    </div>
  );
}
