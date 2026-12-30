import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Hue, KindName, QueueRow } from '@lib/types';

// How much is waiting, over Settings: a quiet count in the bar. Pointing at it lists what they are, to look at and not
// to pick from. Beside an item the count opens a list you can pick from instead (Next.tsx).

const KIND: Record<KindName, string> = { interview: 'Questions', findings: 'Findings', review: 'To review' };
/** More than this and the rest are a number: the list is a glance, not a page. */
const SHOWN = 8;

/**
 * The last thing to join the queue while you were on something else: its colour, and a number that goes up with each,
 * so the count can light once for it. Not for what was there when the page opened, for one that goes to the front of
 * you, or for one that comes back (Undo, Later): only a new item, or an item's next round.
 */
export function useArrival(queue: QueueRow[] | undefined, inFront: string | undefined): { k: number; hue?: Hue } {
  const seen = useRef<Set<string> | null>(null);
  const [last, setLast] = useState<{ k: number; hue?: Hue }>({ k: 0 });
  // Before the paint, so the new count and its tint are one change.
  useLayoutEffect(() => {
    if (!queue) return;
    const known = seen.current;
    const fresh = known ? queue.filter((r) => r.id !== inFront && !known.has(`${r.id}#${r.n}`)) : [];
    seen.current = known ?? new Set();
    for (const r of queue) seen.current.add(`${r.id}#${r.n}`);
    if (fresh.length) setLast((l) => ({ k: l.k + 1, hue: fresh[fresh.length - 1].hue }));
  }, [queue, inFront]);
  return last;
}

export function QueueCount({ rows, label, arrival }: { rows: QueueRow[]; label: string; arrival: { k: number; hue?: Hue } }) {
  const tip = useId();
  const projects = new Set(rows.map((r) => r.repo).filter(Boolean)).size > 1;
  return (
    <span className="bar-sentence bar-count" tabIndex={0} aria-describedby={tip}>
      {/* Keyed by the arrival, so the tint plays once for each, and never for a count that went down. */}
      <span key={arrival.k} className={arrival.k ? `bar-count-n landed hue-${arrival.hue}` : 'bar-count-n'}>{label}</span>
      <span id={tip} role="tooltip" className="queue-tip">
        {rows.slice(0, SHOWN).map((r) => (
          <span key={r.id} className={`queue-row hue-${r.hue}`}>
            <span className="queue-title">{r.title}</span>
            <span className="queue-meta">{[KIND[r.kind], projects && r.repo, r.waiting && 'agent waiting'].filter(Boolean).join(' · ')}</span>
          </span>
        ))}
        {rows.length > SHOWN && <span className="queue-meta">and {rows.length - SHOWN} more</span>}
      </span>
    </span>
  );
}
