import { useEffect, useState } from 'react';
import type { State, StuckKind } from '@lib/types';
import { Mark } from './Mark';
import { Pixel } from './Pixel';
import { DONE_AT } from './Splash';
import { RestartButton, UpdateButton } from './Update';
import { Spinner } from './components/ui/spinner';

// The empty queue: the agents at work on something they sent you.

// The entrance plays once per launch. Coming back here (from settings, from an item) shows the page as it is.
let arrived = false;
// The AMAs already on the page: one that ends while you are here rises in at the top, as the page did when it arrived.
const seen = new Set<string>();

/** What an agent in its terminal wants of you, in a few words. The whole of it shows when you point at the row. */
const WANTS: Record<StuckKind, string> = {
  permission: 'needs permission in its terminal',
  question: 'has a question in its terminal',
  // Read from its last message, so said as what was seen: it may not need an answer.
  chat: 'ended on a question in its terminal',
  plan: 'has a plan in its terminal',
};

export function Empty({ agents, stuck, writing, amas, update, onUpdate }: Pick<State, 'agents' | 'stuck' | 'writing' | 'amas'> & { update?: State['update']; onUpdate: () => void }) {
  const now = useNow(30_000);
  const [again] = useState(arrived);
  // Under the launch splash: its mark lands as this one, settled, and the rows come in as soon as it lifts.
  const [landed] = useState(() => !!document.querySelector('.splash'));
  const wait = landed ? 0 : 450;
  useEffect(() => { arrived = true; }, []);
  useEffect(() => { for (const a of amas) seen.add(a.id); }, [amas]);
  // Once it has thought, the mark goes back to rest as it is, without playing its entrance again.
  const thinking = writing.length > 0;
  const [thought, setThought] = useState(thinking);
  useEffect(() => { if (thinking) setThought(true); }, [thinking]);

  // While an agent waits in its terminal the mark's rings are open. The launch splash always lands on the settled mark,
  // so they open once it has gone; if they were open when the page came, they are simply open.
  const [wasOpen] = useState(stuck.length > 0);
  const [splashed, setSplashed] = useState(landed);
  useEffect(() => {
    if (!splashed) return;
    const t = window.setTimeout(() => setSplashed(false), DONE_AT);
    return () => clearTimeout(t);
  }, [splashed]);

  const writingBySession = new Map(writing.filter((w) => w.sessionId).map((w) => [w.sessionId!, w]));
  // Each agent goes by its session's title; the repository is said only when they are not all in the same one.
  const manyRepos = new Set([...agents, ...stuck].map((a) => a.repo)).size > 1;
  const manyAmaRepos = new Set(amas.map((a) => a.repo)).size > 1;

  return (
    <div className={`calm${again ? ' again' : ''}`}>
      {/* bateson's mark settling: both open rings fill in until all three are dots, nothing left pending. While an
          agent writes your next round, the settled mark thinks: its small dots take turns to empty and fill. While
          one waits in its terminal, the rings are open. */}
      <div className={`calm-mark${landed ? ' landed' : ''}`} role="img" aria-label={stuck.length ? 'Nothing waiting on you here' : 'Nothing waiting on you'}>
        {stuck.length > 0 && !splashed ? <Pixel key="open" name="open" scale={2} still={wasOpen && !landed} />
          : thinking ? <Pixel key="think" name="think" scale={2} />
          : <Pixel key="settle" name="settle" scale={2} still={again || thought || landed} />}
      </div>
      {/* Said in full here, where nothing waits on you. Beside a question it is only a quiet link in the bar (App.tsx). */}
      {update?.state === 'available' && (
        <div className="calm-update ready">
          <Pixel name="gift" still={again} />
          <span className="calm-update-text">A new version of bateson is ready.</span>
          <UpdateButton />
          <button type="button" className="btn-link" onClick={onUpdate}>See what’s new</button>
        </div>
      )}
      {update?.state === 'updating' && (
        <p className="calm-update"><Spinner variant="ellipsis" size={14} aria-hidden />Updating bateson{update.step ? `: ${update.step}` : ''}…</p>
      )}
      {update?.state === 'restart' && (
        <div className="calm-update ready">
          <Pixel name="gift" still={again} />
          <span className="calm-update-text">bateson is updated. Restart it to finish.</span>
          <RestartButton className="btn-primary sm" state={update.state} />
        </div>
      )}
      {update?.state === 'failed' && (
        <p className="calm-update"><Pixel name="gift" still={again} />The update did not go through. <button type="button" className="btn-link" onClick={onUpdate}>See why</button></p>
      )}

      {/* Agents waiting on you somewhere else: bateson cannot answer these, so it says where to go and for what. */}
      {stuck.length > 0 && (
        <section className="stuck" aria-label="Waiting in a terminal">
          <ul className="agents">
            {stuck.map((a, i) => (
              <li key={a.sessionId} tabIndex={0} style={{ animationDelay: `${wait + i * 70}ms` }}>
                <Mark kind="waiting" />
                <span className="agent-repo" title={a.repo}>{a.title || a.repo || 'a session'}</span>
                {a.title && manyRepos && a.repo && <span className="agent-where">{a.repo}</span>}
                <span className="agent-what">
                  <span className="wants" aria-hidden>{WANTS[a.kind]}</span>
                  <span className="wants-all" title={a.what}>{a.what}</span>
                </span>
                <span className="agent-since">{ago(now - Date.parse(a.since), true)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(agents.length > 0 || writing.length > 0) && (
        <ul className="agents">
          {agents.map((a, i) => {
            const w = writingBySession.get(a.sessionId);
            return (
              <li key={a.sessionId} style={{ animationDelay: `${wait + i * 70}ms` }}>
                <Mark kind="dashed" />
                <span className="agent-repo" title={a.repo}>{a.title || a.repo || 'a session'}</span>
                {a.title && manyRepos && a.repo && <span className="agent-where">{a.repo}</span>}
                <span className="agent-what">
                  {w ? (a.title === w.title ? `writing round ${w.next}` : <>writing round {w.next} of <span className="ink">{w.title}</span></>) : now - Date.parse(a.since) < 60_000 ? 'just started' : `working for ${ago(now - Date.parse(a.since), true)}`}
                </span>
              </li>
            );
          })}
          {writing.filter((w) => !w.sessionId || !agents.some((a) => a.sessionId === w.sessionId)).map((w, i) => (
            <li key={w.id} style={{ animationDelay: `${wait + (agents.length + i) * 70}ms` }}>
              <Mark kind="dashed" />
              <span className="agent-what">Round {w.next} of <span className="ink">{w.title}</span> is being written</span>
            </li>
          ))}
        </ul>
      )}

      {/* The AMAs behind you, newest on top. */}
      {amas.length > 0 && (
        <ul className="amas" aria-label="Recent AMAs">
          {amas.map((a, i) => (
            <li key={a.id} className={again && !seen.has(a.id) ? 'new' : undefined}
              style={{ animationDelay: again ? undefined : `${wait + (agents.length + writing.length + i) * 70}ms` }}>
              <Mark kind="past" />
              <span className="ama-title">{a.title}</span>
              {a.repo && manyAmaRepos && <span className="ama-meta">{a.repo}</span>}
              <span className="ama-when">{when(a.at, now)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** When an AMA ended, as you would say it: the time today, "yesterday", the weekday this week, else the date. */
function when(iso: string, now: number) {
  const d = new Date(iso);
  const day = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (days === 1) return 'yesterday';
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function useNow(every: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

/** How long, as you would say it. `bare`: without "ago". */
export function ago(ms: number, bare = false) {
  const m = Math.round(ms / 60_000);
  const s = m < 1 ? (bare ? 'a moment' : 'just now') : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
  return bare || m < 1 ? s : `${s} ago`;
}
