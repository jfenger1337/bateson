// What the app is sent: the queue, the item in front of you, and who is at work while it is empty. The
// shapes are lib/types.ts, the contract the app reads too; `npm run typecheck` checks both sides against it.
import store, { reviewer } from './store.ts';
import { kindOf, previousOf } from './kinds.ts';
import { reachOf } from './delivery.ts';
import { readUpdate } from './update.ts';
import type { StoredItem, StoredVersion } from './store.ts';
import type { Item, Round, State, Summary } from './types.ts';

export function itemView(item: StoredItem): Item {
  const v = store.currentVersion(item);
  const kind = kindOf(item, v);
  return {
    id: item.id,
    hue: store.hueOf(item),
    kind: kind.name,
    decisions: kind.decisions,
    title: v.title || item.title,
    source: item.source,
    createdAt: item.createdAt,
    version: {
      n: v.n, bodyType: v.bodyType, note: v.note, createdAt: v.createdAt, replaced: !!v.replaced,
      body: store.readBody(item, v), files: store.attachments(item, v.n),
    },
    previous: previousOf(item, v),
    history: item.versions.slice(0, -1).map((pv) => ({
      n: pv.n, title: pv.title, note: pv.note, bodyType: pv.bodyType,
      body: pv.bodyType === 'questions' ? store.readBody(item, pv) as Round : undefined,
      decision: store.readDecision(item, pv.n),
    })),
    waiting: !!store.waiter(item),
    reach: reachOf(item),
  };
}

/**
 * What an item is, in a word or two, for the list of what is next. A plan is sent as any text is: only its title
 * says that it is one ("Plan: move billing to Stripe").
 */
function whatOf(item: StoredItem, v: StoredVersion): string {
  const many = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (v.bodyType === 'questions') return many(store.readQuestions(item, v).length, 'question');
  if (v.bodyType === 'findings') return many(store.readFindings(item, v).length, 'finding');
  if (v.bodyType === 'diff') return 'Code changes';
  if (item.kind === 'decision') return 'Summary';
  return /^plan\b/i.test(v.title || item.title) ? 'Plan' : 'To review';
}

/**
 * The page's state. `skip`: items the page is holding a decision on (the seconds Undo is offered). `prefer`: the items
 * that come before the queue's own order, while they are still waiting. First the one on screen, so a revision
 * arriving does not pull it away from under you; then those you left for one you picked, which come back next.
 */
export function stateView({ skip = [], prefer = [] }: { skip?: string[]; prefer?: string[] } = {}): State {
  // Listed once: done grows with every decision, and the server keeps what it read of it (store.doneKept).
  const done = store.doneKept();
  const all = [...store.allQueued(), ...done];
  // Whoever is writing a next round, and whatever was just cancelled, is among the items handed over lately.
  const recent = store.lately(all);
  const live = store.liveSessions(); // and Claude Code's sessions once, for both lists that need them
  const rows = store.pending().filter((r) => !skip.includes(r.item.id));
  // Items waiting from before items had colours take theirs in the order they arrived.
  for (const r of [...rows].sort((a, b) => a.item.createdAt.localeCompare(b.item.createdAt))) store.hueOf(r.item);
  const place = (r: typeof rows[number]) => { const i = prefer.indexOf(r.item.id); return i < 0 ? prefer.length : i; };
  rows.sort((a, b) => place(a) - place(b));
  const front = rows[0];
  const sent = lastSentBy(all);
  const writing = store.writing(recent, live);
  // Only agents that have sent you something today: a session that is just busy has nothing coming your way.
  // Nor one stuck in its terminal, which is listed as that.
  const stuck = store.stuck().list;
  const agents = store.activeSessions(live).filter(({ sessionId }) => sent.has(sessionId) && !stuck.some((s) => s.sessionId === sessionId));
  return {
    reviewer: reviewer(),
    queue: rows.map((r) => ({ id: r.item.id, n: r.v.n, title: r.v.title || r.item.title, kind: kindOf(r.item, r.v).name, repo: r.item.source?.repo, waiting: r.waiting,
      hue: store.hueOf(r.item), what: whatOf(r.item, r.v), at: r.v.createdAt, reach: reachOf(r.item, live), later: r.later })),
    current: front ? itemView(front.item) : null,
    config: store.readConfig(),
    writing: writing.map(({ id, title, next, sessionId }) => ({ id, title, next, sessionId })),
    cancelled: store.withdrawnSince(Date.now() - 10 * 60 * 1000, recent.filter((it) => !store.isQueued(it)))
      .map(({ item, w }) => ({ id: item.id, title: store.versionOf(item, w.n)?.title || item.title, at: w.at })),
    agents: agents.map(({ sessionId, repo, title, since }) => ({ sessionId, repo, title: sent.get(sessionId)!.title || title || undefined, since })),
    stuck: stuck.map((s) => ({ ...s, title: sent.get(s.sessionId)?.title || s.title })),
    update: readUpdate(),
    // An item whose session is at work again is that agent's row, so it is not in the history as well.
    amas: amas(all, new Set([...writing.map((w) => w.id), ...agents.map((a) => sent.get(a.sessionId)!.id)])),
  };
}

/**
 * The interviews (/ama) behind you, newest first, for the empty page. One waiting on you is in the queue, and one
 * whose next round is being written, or whose session is at work again, is listed with the agents, so none is here.
 */
function amas(all: readonly StoredItem[], withAgents: Set<string>, limit = 8): State['amas'] {
  return all
    .filter((item) => item.kind === 'decision' && !withAgents.has(item.id))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
    .slice(0, limit * 3) // newest touched first: only these are worth reading decisions for
    .flatMap((item) => {
      const v = store.currentVersion(item);
      const d = store.readDecision(item, v.n);
      if (!d) return [];
      return [{
        id: item.id, title: v.title || item.title, repo: item.source?.repo,
        at: d.decidedAt || v.createdAt,
      }];
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

/**
 * The latest item each session sent in the last day: only these sessions are listed as at work, and each goes by
 * its title, so its row reads the same as the question it put to you.
 */
function lastSentBy(all: readonly StoredItem[]): Map<string, { id: string; title: string }> {
  const day = Date.now() - 24 * 3600 * 1000;
  const best = new Map<string, { at: string; id: string; title: string }>();
  for (const it of all) {
    const v = store.currentVersion(it);
    if (Date.parse(v.createdAt) < day) continue;
    const id = store.readSession(it)?.sessionId;
    if (!id) continue;
    const prev = best.get(id);
    if (!prev || v.createdAt > prev.at) best.set(id, { at: v.createdAt, id: it.id, title: v.title || it.title });
  }
  return new Map([...best].map(([id, b]) => [id, { id: b.id, title: b.title }]));
}

/** For the Mac shell's menubar and Dock badge: cheap enough to poll. */
export function summaryView(): Summary {
  const rows = store.pending();
  return {
    count: rows.length,
    config: store.readConfig(),
    waiting: rows.filter((r) => r.waiting).map((r) => ({ id: r.item.id, n: r.v.n, title: r.v.title || r.item.title, repo: r.item.source?.repo })),
    stuck: store.stuck().list,
  };
}
