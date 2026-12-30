import { useLayoutEffect, type RefObject } from 'react';
import { loadHighlighter } from '../Code';
import type { Kind } from './highlight';
import type { File, Line } from '../Diff';

// A diff's code in colour, painted over its text (the CSS Custom Highlight API) rather than put in it as spans: the
// comments, a selection and the replies' passages all hold on to the text nodes they are in, which stay as they are.
// Where the browser has no such thing the code is plain. A few hundred lines at a time, as they come near the
// window: a diff can be 16,000 lines long, and most of it is never looked at.

/** About how many lines are read together. Cut at an empty line where there is one near, which a comment seldom holds. */
const SOME = 300;
const NEAR = 60;

function parts(lines: Line[]): [number, number][] {
  const out: [number, number][] = [];
  for (let from = 0; from < lines.length;) {
    let to = Math.min(lines.length, from + SOME);
    if (lines.length - to < NEAR) to = lines.length;
    else for (let k = to; k < to + NEAR; k++) if (!lines[k].text.trim()) { to = k; break; }
    out.push([from, to]);
    from = to;
  }
  return out;
}

const KINDS: Kind[] = ['comment', 'keyword', 'string', 'number', 'name'];
type Paint = { add: (r: Range) => void; priority: number };

export function usePaint(root: RefObject<HTMLElement | null>, files: File[]) {
  useLayoutEffect(() => {
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (window as unknown as { Highlight?: new () => Paint }).Highlight;
    if (!root.current || !reg || !H) return;
    const hunks = [...root.current.querySelectorAll('.diff-hunk')];
    let io: IntersectionObserver | null = null;
    let gone = false;
    // Named before the diff is first drawn, with nothing in them yet: a name that comes later has the browser work
    // out the style of every line again.
    const paint = {} as Record<Kind, Paint>;
    for (const kind of KINDS) {
      const h = new H();
      h.priority = -1; // under a comment's passage, a selection, a change: those set the ink they are read in
      paint[kind] = h;
      reg.set(`tok-${kind}`, h);
    }
    loadHighlighter().then((hl) => {
      if (gone) return;
      // Each part is known by its first line, seen from as far below it as the part is long.
      const waiting = new Map<Element, () => void>();
      files.flatMap((f) => f.hunks.map((hk) => ({ file: f.path, lines: hk.lines }))).forEach(({ file, lines }, i) => {
        const rows = hunks[i]?.querySelectorAll('.dl');
        for (const [from, to] of parts(lines)) {
          if (!rows?.[from]) continue;
          waiting.set(rows[from], () => {
            // The file as it is and as it was are each read whole: a removed line belongs to the old one.
            for (const was of [false, true]) {
              const at: number[] = [];
              for (let k = from; k < to; k++) if (lines[k].t === 'ctx' || lines[k].t === (was ? 'del' : 'add')) at.push(k);
              if (was && !at.some((k) => lines[k].t === 'del')) continue;
              hl.tokens(file, at.map((k) => lines[k].text))?.forEach((found, j) => {
                if (was && lines[at[j]].t !== 'del') return;
                const text = rows[at[j]].querySelector('code')?.firstChild;
                if (text?.nodeType !== 3) return;
                for (const t of found) {
                  const r = document.createRange();
                  r.setStart(text, t.start);
                  r.setEnd(text, t.end);
                  paint[t.kind].add(r);
                }
              });
            }
          });
        }
      });
      io = new IntersectionObserver((seen) => {
        for (const e of seen) {
          if (!e.isIntersecting) continue;
          io!.unobserve(e.target);
          waiting.get(e.target)?.();
          waiting.delete(e.target);
        }
      }, { rootMargin: `${(SOME + NEAR * 2) * 20 + 400}px 0px 1200px 0px` });
      for (const el of waiting.keys()) io.observe(el);
    }, () => { /* not there: the code stays plain */ });
    return () => { gone = true; io?.disconnect(); for (const kind of KINDS) if (reg.get(`tok-${kind}`) === paint[kind]) reg.delete(`tok-${kind}`); };
  }, [root, files]);
}
