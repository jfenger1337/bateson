import { useLayoutEffect } from 'react';
import { flushSync } from 'react-dom';
import { reduced } from './motion';

// Two fingers sideways on a trackpad: on to the next question or finding, or back out of what is open. The page
// follows the fingers with the next one right beside it, and the swipe counts when they lift. Nothing moves where
// there is nowhere to go. A swipe only ever moves you: none decides anything.
//
// A browser says how far the fingers went and not when they lift. The Mac app does (mac/Sources/PageView.swift, the
// `qr-fingers` event); anywhere else a short pause in the scrolling stands in for it.

/** Where a swipe can take you. `turn` goes there at once, as a key does, for when nothing is to follow the fingers. */
export type Way = { turn: () => void } & (
  /** To another page: `show` puts it on screen while the fingers are down, `back` takes it off again, and `done` is
   *  for what only a swipe that counted may do (an answer passed on, a note settled). */
  | { kind: 'page'; part: 'question' | 'work'; show: () => void; back: () => void; done: () => void }
  /** Out of something lying over the work: its first child slides away as its ground fades (--shut, 0 to 1). */
  | { kind: 'over'; el: () => HTMLElement | null; done: () => void }
);
export interface Ways { next?: Way; prev?: Way }

/** What lies over what. A swipe belongs to the topmost thing open, also where that has nowhere to go. */
const LAYERS = ['page', 'settings', 'picture', 'keys'] as const;
export type Layer = typeof LAYERS[number];
const open = new Map<Layer, Ways>();

/** The ways out of this layer, for as long as it is open (null while it is not). */
export function useSwipe(layer: Layer, ways: Ways | null) {
  useLayoutEffect(() => {
    if (!ways) return;
    open.set(layer, ways);
    return () => { if (open.get(layer) === ways) open.delete(layer); };
  });
}
const top = () => open.get([...LAYERS].reverse().find((l) => open.has(l))!);

const START = 8;      // px before a gesture is taken for a swipe or for a scroll
const FAR = 240;      // px that count as far enough, or a quarter of the way where that is less
const AHEAD = 180;    // ms of the fingers' last speed added to where they are: a quick flick counts though it is short
const PAUSE = 100;    // ms without scrolling that stand in for the fingers lifting

/** What follows the fingers: `span` is the whole way, `place` puts it that many px along. */
interface Moving { span: number; ready: Promise<unknown>; place: (x: number) => void; leave: () => void; end: (turned: boolean) => void }

type Gesture =
  | { at: 'rest' }
  | { at: 'starting'; x: number; y: number }
  | { at: 'moving'; way: Way; sign: 1 | -1; x: number; span: number; trail: { t: number; x: number }[]; with: Moving | null }
  | { at: 'gliding'; land: () => void }
  | { at: 'spent' };  // a scroll, a swipe with nowhere to go, or the rest of one that is over

let g: Gesture = { at: 'rest' };
let touching = false;
let quiet: number | undefined;

type ViewTransition = { ready: Promise<void>; finished: Promise<void>; skipTransition: () => void };
type Doc = Document & { startViewTransition?: (update: () => void) => ViewTransition };

/** A page and the one beside it, as the two pictures of a view transition held open (app.css, "Swipes"). */
function pages(way: Extract<Way, { kind: 'page' }>, sign: 1 | -1): Moving {
  const root = document.documentElement;
  const y = window.scrollY;
  const pane = way.part === 'question' ? document.querySelector<HTMLElement>('.with-preview .iv-main') : null;
  const span = pane ? pane.offsetWidth : window.innerWidth;
  let shown = false;
  let ended: boolean | undefined;
  let strip: Animation[] = [];
  let bars: Animation[] = [];
  const finish = () => {
    flushSync(ended ? way.done : way.back);
    if (!ended) window.scrollTo(0, y);
    for (const a of strip) a.cancel(); // or they would move the next swipe's pictures too
    if (root.dataset.swap === 'swipe') delete root.dataset.swap;
    delete root.dataset.swipe;
  };
  root.dataset.swap = 'swipe';
  root.dataset.swipe = `${way.part}-from`;
  const vt = (document as Doc).startViewTransition!(() => {
    flushSync(way.show);
    shown = true;
    root.dataset.swipe = `${way.part}-to`;
    if (ended !== undefined) finish();
  });
  const ready = vt.ready.then(() => {
    // The bars' own change waits at its start, so they read as they did until the swipe counts.
    bars = document.getAnimations().filter((a) => (a.effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition'));
    for (const a of bars) { a.pause(); a.currentTime = 0; }
    strip = ([['::view-transition-old(swipe-from)', 0], ['::view-transition-new(swipe-to)', -sign * span]] as const).map(([pseudoElement, from]) => {
      const a = root.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${from + sign * span}px)` }], { pseudoElement, duration: 1000, fill: 'both' });
      a.pause();
      return a;
    });
  }).catch(() => {});
  // The browser ends it by itself when the window is resized or the next item arrives.
  const gone = () => { if (ended === undefined) stop(); };
  vt.finished.then(gone, gone);
  return {
    span, ready,
    place: (x) => { for (const a of strip) a.currentTime = Math.abs(x) / span * 1000; },
    leave: () => { for (const a of bars) a.play(); },
    end: (turned) => {
      if (ended !== undefined) return;
      ended = turned;
      if (shown) finish();
      vt.skipTransition();
    },
  };
}

function over(way: Extract<Way, { kind: 'over' }>): Moving | null {
  const el = way.el();
  const inner = el?.firstElementChild as HTMLElement | null | undefined;
  if (!el || !inner) return null;
  const span = window.innerWidth;
  return {
    span, ready: Promise.resolve(), leave: () => {},
    place: (x) => { inner.style.transform = `translateX(${x}px)`; el.style.setProperty('--shut', String(Math.abs(x) / span)); },
    end: (turned) => { if (turned) flushSync(way.done); else { inner.style.transform = ''; el.style.removeProperty('--shut'); } },
  };
}

function follow(way: Way, sign: 1 | -1): Moving | null {
  if (reduced() || document.hidden) return null;
  if (way.kind === 'over') return over(way);
  if (!(document as Doc).startViewTransition || document.querySelector('.splash')) return null;
  return pages(way, sign);
}

/** The fingers lifted: on to the page beside, or back to where this one was, in one move that stops where it ends. */
function lift() {
  if (g.at !== 'moving') { if (g.at === 'starting') g = { at: 'spent' }; return; }
  const { way, sign, x, span, trail, with: moving } = g;
  const last = trail[trail.length - 1];
  const first = trail.find((p) => last.t - p.t <= 80)!;
  const speed = last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
  const turned = sign * (x + speed * AHEAD) > Math.min(FAR, span / 4);
  if (!moving) { g = { at: 'spent' }; if (turned) way.turn(); return; }

  const to = turned ? sign * span : 0;
  // An ease-out cubic starts at three times its average speed: timed so that it leaves at the speed of the fingers.
  const time = Math.min(340, Math.max(180, 3 * Math.abs(to - x) / Math.max(Math.abs(speed), 0.1)));
  let frame = 0;
  let landed = false;
  const land = () => {
    if (landed) return;
    landed = true;
    cancelAnimationFrame(frame);
    moving.end(turned);
    if (g === mine) g = { at: 'spent' };
    wait();
  };
  const mine: Gesture = g = { at: 'gliding', land };
  moving.ready.then(() => {
    if (landed) return;
    if (turned) moving.leave();
    let began: number | undefined;
    const tick = (now: number) => {
      began ??= now;
      const t = Math.min(1, (now - began) / time);
      moving.place(x + (to - x) * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(tick); else land();
    };
    frame = requestAnimationFrame(tick);
  });
}

/** Ends what is under way at once: a swipe that counted has arrived, one still under the fingers never was. */
function stop() {
  if (g.at === 'gliding') g.land();
  else if (g.at === 'moving') { const m = g.with; g = { at: 'spent' }; m?.end(false); }
}

/** Where nothing says the fingers are down, a pause ends the gesture. */
function wait() {
  clearTimeout(quiet);
  if (!touching) quiet = window.setTimeout(() => { lift(); if (g.at === 'spent') g = { at: 'rest' }; }, PAUSE);
}

// A sideways scroll over something that scrolls sideways itself (a long line of code, an answer being typed) is
// that thing's, not a swipe.
function scrollsSideways(t: EventTarget | null) {
  for (let el = t instanceof Element ? t : null; el && el !== document.body; el = el.parentElement) {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return true;
    const o = getComputedStyle(el).overflowX;
    if ((o === 'auto' || o === 'scroll') && el.scrollWidth > el.clientWidth) return true;
  }
  return false;
}

function onWheel(e: WheelEvent) {
  wait();
  if (e.ctrlKey) return; // a pinch, in a browser
  if (g.at === 'rest') g = { at: 'starting', x: 0, y: 0 };
  if (g.at === 'starting') {
    g.x -= e.deltaX; g.y -= e.deltaY;
    if (Math.hypot(g.x, g.y) < START) return;
    const x = g.x;
    const sign = x > 0 ? 1 : -1;
    const way = Math.abs(x) > Math.abs(g.y) && !scrollsSideways(e.target) ? top()?.[sign > 0 ? 'prev' : 'next'] : undefined;
    if (!way) { g = { at: 'spent' }; return; }
    const moving = follow(way, sign);
    g = { at: 'moving', way, sign, x, span: moving?.span ?? window.innerWidth, trail: [{ t: e.timeStamp, x }], with: moving };
    const mine = g;
    moving?.ready.then(() => { if (g === mine) moving.place(mine.x); });
    return;
  }
  if (g.at !== 'moving') return;
  // Back past where it started is where it started: the page on the other side takes a swipe of its own.
  const x = g.x - e.deltaX;
  g.x = g.sign > 0 ? Math.min(g.span, Math.max(0, x)) : Math.max(-g.span, Math.min(0, x));
  g.trail.push({ t: e.timeStamp, x: g.x });
  g.with?.place(g.x);
  // With no word of the fingers lifting, half way is far enough to go on by itself.
  if (!touching && Math.abs(g.x) > g.span / 2) lift();
}

function onFingers(e: Event) {
  touching = (e as CustomEvent<'down' | 'up'>).detail === 'down';
  clearTimeout(quiet);
  if (touching) { stop(); g = { at: 'rest' }; } else { lift(); wait(); }
}

// Passive: WebKit does not scroll a page that may not bounce (base.css) while a listener could cancel the scroll.
window.addEventListener('wheel', onWheel, { passive: true });
window.addEventListener('qr-fingers', onFingers);
// A key or a click is for the page you were reading, not for the one a swipe has half shown.
window.addEventListener('keydown', (e) => { if (!['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) stop(); }, true);
window.addEventListener('pointerdown', stop, true);
