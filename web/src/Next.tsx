import { useRef, useState } from 'react';
import * as Radix from '@radix-ui/react-dropdown-menu';
import { ChevronDown, SquareTerminal } from 'lucide-react';
import type { Hue, QueueRow, Stuck } from '@lib/types';
import { Ring } from './Ring';
import { ago } from './Empty';
import { byMouse } from './App';

// What is waiting besides the item in front of you. The bar says how many, and that opens the list: pick one and it
// comes to the front, with the one you leave next in line (App.tsx pick). Closed, there is still one thing on screen.
//
// Radix's menu, as the right-click menu is (Menu.tsx): the arrows move, a first letter jumps, ⏎ picks, Esc closes.

/** Where an item stands, on the right of its row. */
function standing(r: QueueRow, now: number) {
  if (r.later) return 'Put off';
  const ms = now - Date.parse(r.at);
  if (r.reach === 'waiting') return ms < 60_000 ? 'Just arrived' : `Waiting ${ago(ms, true)}`;
  return r.reach === 'ended' ? 'Session ended' : 'Stopped waiting';
}

/** What the bar says of them. Told apart, as one kind is answered here and the other is not. */
function count(rows: number, stuck: number) {
  // On a phone the bar has room for the number and little else: "after this" and the terminals are left to the list.
  const more = <>{rows} more<span className="count-long"> after this</span></>;
  if (!stuck) return more;
  return rows ? <>{more}<span className="count-long">, {stuck} in a terminal</span></> : <>{stuck} waiting<span className="count-long"> in a terminal</span></>;
}

export function Next({ rows, stuck, arrival, open, onOpen, onPick }: { rows: QueueRow[]; stuck: Stuck[]; arrival: { k: number; hue?: Hue }; open: boolean; onOpen: (v: boolean) => void; onPick: (id: string) => void }) {
  const [now, setNow] = useState(() => Date.now());
  const picked = useRef(false);
  const said = count(rows.length, stuck.length);
  return (
    <Radix.Root open={open} onOpenChange={(v) => { if (v) { setNow(Date.now()); picked.current = false; } onOpen(v); }}>
      <Radix.Trigger className="next-count" title="What is next  Q">
        {/* Lit once in the colour of what joins the queue, as the count over Settings is (Queue.tsx useArrival). */}
        <span key={arrival.k} className={arrival.k ? `bar-count-n landed hue-${arrival.hue}` : 'bar-count-n'}>{said}</span>
        <ChevronDown size={12} strokeWidth={2} aria-hidden />
      </Radix.Trigger>
      <Radix.Portal>
        {/* Keys pressed in the list are the list's: none reaches the item behind it, as in the right-click menu. Closed
            with the mouse, or by a pick, it leaves the focus alone: on the count it would only draw a ring there. */}
        <Radix.Content className="cm next" align="end" sideOffset={6} collisionPadding={8} aria-label="What is next"
          onKeyDown={(e) => { e.stopPropagation(); if (e.key.toLowerCase() === 'q' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); onOpen(false); } }}
          onCloseAutoFocus={(e) => { if (picked.current || byMouse()) e.preventDefault(); }}>
          {rows.map((r) => (
            <Radix.Item key={r.id} className={`cm-item next-row hue-${r.hue}`} textValue={r.title} title={r.title} onSelect={() => { picked.current = true; onPick(r.id); }}>
              <Ring kind={r.reach === 'waiting' && !r.later ? 'dot' : 'open'} size={14} />
              <span className="next-what">
                <span className="next-title">{r.title}</span>
                <span className="next-meta">{[r.what, r.repo].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="next-when">{standing(r, now)}</span>
            </Radix.Item>
          ))}
          {rows.length > 0 && stuck.length > 0 && <Radix.Separator className="cm-sep" />}
          {/* Not rows to pick: these are answered where they were asked. */}
          {stuck.map((s) => (
            <Radix.Label key={s.sessionId} className="next-row next-stuck" title={s.what}>
              <SquareTerminal size={14} strokeWidth={1.75} aria-hidden />
              <span className="next-what">
                <span className="next-title">{s.title || s.repo || 'A session'}, in its terminal</span>
                <span className="next-meta">{s.what}</span>
              </span>
              <span className="next-when">{ago(now - Date.parse(s.since), true)}</span>
            </Radix.Label>
          ))}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
