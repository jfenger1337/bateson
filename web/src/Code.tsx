import { useEffect, useMemo, useState } from 'react';

// Lines of a file in colour: what a question shows, and the code around a finding. A diff is coloured another way
// (Diff.tsx), as its text is what comments are anchored to.

// highlight.js is a third of the app's library code, and only code on screen uses it: it is fetched the first time
// some is, and that code shows plain until it arrives (a moment, from this machine).
export type Highlighter = typeof import('./lib/highlight');
let highlighter: Highlighter | null = null;
let fetching: Promise<Highlighter> | null = null;
export const loadHighlighter = () => (fetching ??= import('./lib/highlight').then((m) => (highlighter = m), (e) => { fetching = null; throw e; }));

/** `here`: the line it is about, marked. Coloured once per excerpt, not on every keystroke in the answer below it. */
export function CodeLines({ file, start, lines, here, label }: { file: string; start: number; lines: string[]; here?: number; label: string }) {
  const [hl, setHl] = useState(highlighter);
  useEffect(() => {
    let gone = false;
    if (!hl) loadHighlighter().then((m) => { if (!gone) setHl(m); }, () => {});
    return () => { gone = true; };
  }, [hl]);
  const found = useMemo(() => hl?.tokens(file, lines), [hl, file, lines]);
  return (
    <div className="fd-code" aria-label={label}>
      {lines.map((l, k) => (
        <div key={k} className={`fd-line${start + k === here ? ' here' : ''}`} data-n={start + k}>
          <code>{l ? inColour(l, found?.[k]) : '\u200b'}</code>
        </div>
      ))}
    </div>
  );
}

function inColour(line: string, tokens: { start: number; end: number; kind: string }[] = []) {
  if (!tokens.length) return line;
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const t of tokens) {
    if (t.start > at) out.push(line.slice(at, t.start));
    out.push(<span key={t.start} className={`tok-${t.kind}`}>{line.slice(t.start, t.end)}</span>);
    at = t.end;
  }
  out.push(line.slice(at));
  return out;
}
