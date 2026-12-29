// What is new in a revised piece of writing, marked beside it: a bar in the margin along the changed lines, so the
// words themselves stay clean. A sentence changed inside a paragraph that otherwise stands is underlined as well
// (Review.tsx), as a bar alone would not say which of its sentences it is.

/** One changed sentence: where it is on the page, and in the work's text. */
export interface Fresh { range: Range; start: number; end: number }
interface Bar { x: number; top: number; bottom: number; kind: '' | 'lit' | 'about' }

const elementOf = (n: Node) => (n.nodeType === 1 ? n as Element : n.parentElement);
// A range's end is always in its own words; its start can still be at the foot of the block before.
const blockOf = (r: Range, blocks: string) => elementOf(r.endContainer)?.closest<HTMLElement>(blocks) ?? null;
const topicOf = (r: Range) => elementOf(r.endContainer)?.closest<HTMLElement>('.topic') ?? null;
const isTopicHead = (r: Range) => !!elementOf(r.endContainer)?.closest('.topic > h2');
const solid = (t: string) => t.replace(/\s/g, '').length;

/** A summary's topic that changed while none of its lines did. It stands beside the lines, where there is no bar. */
export const headAlone = (r: Range, fresh: Fresh[]) =>
  isTopicHead(r) && !fresh.some((f) => f.range !== r && topicOf(f.range) === topicOf(r));

/** The changed sentences to underline: those in a paragraph (a bullet, a heading) that did not change as a whole. */
export function underlined(fresh: Fresh[], text: string, blocks: string): Range[] {
  const whole = new Map<HTMLElement, boolean>();
  return fresh.filter((f) => {
    if (isTopicHead(f.range)) return headAlone(f.range, fresh);
    const block = blockOf(f.range, blocks);
    if (!block) return true;
    if (block.matches('.plain')) {
      // Plain text is one block on the page: its paragraphs are what blank lines set apart.
      const from = Math.max(0, ...[...text.slice(0, f.start).matchAll(/\n\s*\n/g)].map((m) => m.index + m[0].length));
      const rest = text.slice(f.end).search(/\n\s*\n/);
      const to = rest < 0 ? text.length : f.end + rest;
      const changed = fresh.reduce((n, x) => (x.start >= from && x.end <= to ? n + solid(text.slice(x.start, x.end)) : n), 0);
      return changed < solid(text.slice(from, to));
    }
    if (!whole.has(block)) {
      const changed = fresh.reduce((n, x) => (block.contains(x.range.endContainer) ? n + solid(text.slice(x.start, x.end)) : n), 0);
      whole.set(block, changed >= solid(block.textContent ?? ''));
    }
    return !whole.get(block);
  }).map((f) => f.range);
}

/** A passage as one range for each run of text in it, blank ones left out. */
function pieces(range: Range): Range[] {
  const out: Range[] = [];
  const root = range.commonAncestorContainer;
  if (root.nodeType === 3) return [range];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n)) continue;
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : n.textContent!.length;
    if (!n.textContent!.slice(from, to).trim()) continue;
    const r = document.createRange();
    r.setStart(n, from);
    r.setEnd(n, to);
    out.push(r);
  }
  return out;
}

/** Whether a passage runs over more than one paragraph. Filled, one that does is a stack of stripes. */
export const runsOver = (range: Range, blocks: string) => new Set(pieces(range).map((r) => blockOf(r, blocks))).size > 1;

/**
 * Draws the bars into `layer`, which lies over the page. Changed lines with nothing unchanged between them share one
 * bar, room made for a note included; each of a summary's topics has its own. `lit` are the changes of the reply that
 * is open or pointed at, `about` a passage of several paragraphs that a reply is about and that did not change.
 */
export function drawBars(layer: HTMLElement, body: HTMLElement, text: string, fresh: Fresh[], lit: Range[], about: Range[]) {
  const box = layer.getBoundingClientRect();
  const left = body.getBoundingClientRect().left;
  const bars: Bar[] = [];
  const add = (ranges: Range[], kind: Bar['kind']) => {
    const topic = topicOf(ranges[0]);
    const beside = !!topic && getComputedStyle(topic).display === 'grid';
    const rects = ranges.filter((r) => !(beside && isTopicHead(r))).flatMap((r) => [...r.getClientRects()]).filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) return;
    // Clear of the bullets and of the comment mark; on a narrow window a tinted topic runs only 10px past its words.
    const x = beside ? topic!.querySelector('.topic-lines')!.getBoundingClientRect().left - 18 : left - (topic ? 8 : 12);
    bars.push({ x: Math.round(x - box.left), top: Math.round(Math.min(...rects.map((r) => r.top)) - box.top), bottom: Math.round(Math.max(...rects.map((r) => r.bottom)) - box.top), kind });
  };
  const runs = (list: Fresh[], kind: Bar['kind']) => {
    let run: Fresh[] = [];
    for (const f of list) {
      const last = run[run.length - 1];
      if (last && (topicOf(last.range) !== topicOf(f.range) || /\S/.test(text.slice(last.end, f.start)))) { add(run.map((r) => r.range), kind); run = []; }
      run.push(f);
    }
    if (run.length) add(run.map((r) => r.range), kind);
  };
  runs(fresh, '');
  const on = new Set(lit);
  runs(fresh.filter((f) => on.has(f.range)), 'lit');
  const topics = new Map<HTMLElement | null, Range[]>();
  for (const r of about.flatMap(pieces)) topics.set(topicOf(r), [...(topics.get(topicOf(r)) ?? []), r]);
  for (const ranges of topics.values()) add(ranges, 'about');

  const now = JSON.stringify(bars);
  if (layer.dataset.bars === now) return;
  layer.dataset.bars = now;
  layer.replaceChildren(...bars.map((b) => {
    const el = document.createElement('i');
    el.className = b.kind;
    el.style.cssText = `left:${b.x}px;top:${b.top}px;height:${b.bottom - b.top}px`;
    return el;
  }));
}
