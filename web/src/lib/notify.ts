// Where there is no Mac app (Windows above all), the page tells you itself when a session is waiting on you: a
// notification from the browser, which Windows shows as a toast in the corner and keeps in its notification centre,
// and the count on the taskbar button once bateson is installed as an app from Edge or Chrome (navigator.setAppBadge).
// The same rules as the Mac app's (mac/Sources/App.swift apply): once per round of an item, never for what was
// waiting when the page loaded, nothing while you are looking at the page, and a notification goes when its
// session stops waiting. The browser asks once whether bateson may notify, from Settings (Notifications).
import type { Config, QueueRow, Stuck } from '@lib/types';

/** What a round is known by: an item's next round (the same id) is news, a wait renewed within a round is not. */
export const roundKey = (r: Pick<QueueRow, 'id' | 'n'>) => `${r.id}#${r.n}`;

/**
 * Which waiting rounds to notify for, given those already notified for (null: this is the first look, which
 * notifies for nothing). `notified` is brought up to date. Pure, for the tests.
 */
export function news<R extends Pick<QueueRow, 'id' | 'n' | 'waiting'>>(queue: R[], notified: Set<string> | null): { fresh: R[]; notified: Set<string>; waiting: Set<string> } {
  const waiting = queue.filter((r) => r.waiting);
  const keys = new Set(waiting.map(roundKey));
  if (!notified) return { fresh: [], notified: keys, waiting: keys };
  const fresh = waiting.filter((r) => !notified.has(roundKey(r)));
  for (const k of keys) notified.add(k);
  return { fresh, notified, waiting: keys };
}

/** The browser can notify here: not the Mac app, which notifies itself, and a page the browser lets ask. */
export function canNotify(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;
}

/** 'granted', 'denied', 'default' (not asked yet), or 'unsupported'. */
export function permission(): NotificationPermission | 'unsupported' {
  return canNotify() ? Notification.permission : 'unsupported';
}

/** Asks the browser, from a click: it shows its prompt only for one. */
export async function askPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!canNotify()) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

let notified: Set<string> | null = null;
const showing = new Map<string, Notification>();

/** An agent waiting in its own terminal, as a row to notify for: its next prompt there is news again. */
export const stuckRow = (s: Stuck) => ({ id: `terminal:${s.sessionId}`, n: Date.parse(s.since), waiting: true, title: 'An agent is waiting in its terminal', body: `${s.title || s.repo || 'A session'} ${s.what}` });

/** Called with each new look at the queue, and at who is waiting in a terminal. The count is the queue's alone. */
export function update(queue: QueueRow[], stuck: Stuck[], config: Config) {
  badge(queue.length);
  const seen = news([
    ...queue.map((r) => ({ id: r.id, n: r.n, waiting: r.waiting, title: 'A session is waiting on you', body: [r.title, r.repo].filter(Boolean).join(' · ') })),
    ...stuck.map(stuckRow),
  ], notified);
  notified = seen.notified;
  const { fresh, waiting } = seen;
  // A session that stopped waiting (answered, or cancelled by its agent) takes its notification with it.
  for (const [k, n] of showing) if (!waiting.has(k)) { n.close(); showing.delete(k); }
  if (!fresh.length || config.blocked === 'none' || permission() !== 'granted') return;
  // Already looking at the queue: no notification.
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  for (const r of fresh) {
    const k = roundKey(r);
    try {
      const n = new Notification(r.title, {
        body: r.body,
        tag: k,
        icon: '/icons/bateson-yellow-192.png',
        silent: !config.sound,
      });
      n.onclick = () => { window.focus(); n.close(); };
      n.onclose = () => { if (showing.get(k) === n) showing.delete(k); };
      showing.set(k, n);
    } catch { /* a browser that will not notify from a page */ }
  }
}

/** The count on the taskbar button of the installed app, and in the window's title where there is none. */
function badge(count: number) {
  document.title = count ? `(${count}) bateson` : 'bateson';
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  if (count) nav.setAppBadge?.(count).catch(() => {});
  else nav.clearAppBadge?.().catch(() => {});
}
