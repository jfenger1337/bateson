import { useRef } from 'react';
import { MOD } from './lib/keys';
import { useSwipe } from './lib/swipe';

// Every key in one place: ? opens it, from anywhere but a field you type in, and ? or Esc closes it. The screen you
// are on comes first, then the keys that work anywhere, then the other screens'. Holding ⌘ shows the keys of the
// buttons on screen; this is the rest of them (the arrows, ⇧⏎, ⇧D, ⌘Z) and what each does.

export type Where = 'interview' | 'findings' | 'review' | 'none';

/** A row: what it does, and its keys. Keys in one string are pressed together; two strings are either one. */
type Row = [string, ...string[]];

const SECTIONS: { where: Where | 'anywhere'; title: string; rows: Row[] }[] = [
  {
    where: 'interview', title: 'Interview', rows: [
      ['Choose an option', 'A–I'],
      ['Write your own', 'W'],
      ['Comment on what you selected', 'Type'],
      ['Next question, or send on the last', '⏎'],
      ['Send the answers so far', '⇧⏎'],
      ['Previous or next question', '←', '→', 'Swipe'],
      ['Later', 'L'],
    ],
  },
  {
    where: 'findings', title: 'Findings', rows: [
      ['Keep', 'K'],
      ['Comment', 'C'],
      ['Dismiss', 'X'],
      ['Next finding, or send on the last', '⏎'],
      ['Send now', `${MOD}⏎`],
      ['Previous or next finding', '←', '→', 'Swipe'],
      ['Later', 'L'],
      ['Drop', '⇧D'],
    ],
  },
  {
    where: 'review', title: 'Plans and code', rows: [
      ['Approve, or send back your comments', 'A', `${MOD}⏎`],
      ['Send back', 'S'],
      ['Comment on what you selected', 'Type'],
      ['Comment on what you point at', 'C'],
      ['Go to a file of a diff', 'F'],
      ['Later', 'L'],
      ['Drop', '⇧D'],
    ],
  },
  {
    where: 'anywhere', title: 'Anywhere', rows: [
      ['What is next', 'Q'],
      ['Undo a decision', `${MOD}Z`],
      ['Settings', `${MOD},`],
      ['The keys of the buttons on screen', `Hold ${MOD.replace('+', '')}`],
      ['Close Settings, a picture or this list', 'Esc', 'Swipe back'],
      ['This list', '?'],
    ],
  },
];

export function KeysSheet({ where, onClose }: { where: Where; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  useSwipe('keys', { prev: { kind: 'over', el: () => sheet.current, turn: onClose, done: onClose } });
  const rank = (w: Where | 'anywhere') => (w === where ? 0 : w === 'anywhere' ? 1 : 2);
  const sections = [...SECTIONS].sort((a, b) => rank(a.where) - rank(b.where));
  return (
    <div ref={sheet} className="keys-sheet" onClick={onClose}>
      <div className="keys-card" role="dialog" aria-modal="true" aria-label="Keys" onClick={(e) => e.stopPropagation()}>
        <div className="keys-head">
          <h2 className="keys-title">Keys</h2>
          <button type="button" className="btn-quiet sm" onClick={onClose}>Close <span className="key-inline">Esc</span></button>
        </div>
        {sections.map((s) => (
          <section key={s.where} className={`keys-section${s.where === where ? ' here' : ''}`}>
            <h3 className="keys-group">{s.title}{s.where === where && <span className="keys-here">here</span>}</h3>
            <dl className="keys-rows">
              {s.rows.map(([what, ...keys]) => (
                <div key={what} className="keys-row">
                  <dt>{what}</dt>
                  <dd>{keys.map((k, i) => <span key={k}>{i > 0 && <span className="keys-or">or</span>}<kbd className="key-inline">{k}</kbd></span>)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
