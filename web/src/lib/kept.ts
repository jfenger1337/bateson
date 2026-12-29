import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Item } from '@lib/types';
import { api } from './api';

// What you have done on an item but not sent yet: answers picked, findings marked, comments left. Kept in
// sessionStorage so a reload (a new build of the app, ⌘R, the server coming back) puts it back where it was at once,
// and a moment later with the server (kept.json in the queue), so it is there in a new launch and another window too.

const PREFIX = 'bateson:kept:';
/** When what is kept of an item was last changed, beside it: the newer of this page's copy and the server's is used. */
const SAVED = 'savedAt';
const SAVE_AFTER_MS = 400;

/** One version of one item: a newer version starts fresh. */
export const keptKey = (item: Item) => `${item.id}:${item.version.n}:${item.version.createdAt}`;

function read<T>(key: string): T | undefined {
  try {
    const s = sessionStorage.getItem(PREFIX + key);
    return s == null ? undefined : (JSON.parse(s) as T);
  } catch { return undefined; }
}

function write(key: string, value: unknown) {
  const text = JSON.stringify(value);
  try {
    if (sessionStorage.getItem(PREFIX + key) === text) return; // as it was: an item only opened again is not a change
    sessionStorage.setItem(PREFIX + key, text);
    // `key` is keptKey(item) and the name of one thing kept.
    const of = key.slice(0, key.lastIndexOf(':'));
    sessionStorage.setItem(`${PREFIX}${of}:${SAVED}`, JSON.stringify(Date.now()));
    clearTimeout(saving.get(of));
    saving.set(of, window.setTimeout(() => save(of), SAVE_AFTER_MS));
  } catch { /* private window or full: only this reload is lost */ }
}

/** The items with changes the server has not been sent, each with the timer that sends them. */
const saving = new Map<string, number>();

/** Everything this page keeps of an item, by name. */
function valuesOf(of: string) {
  const values: Record<string, unknown> = {};
  const start = `${PREFIX}${of}:`;
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i);
    if (k?.startsWith(start)) values[k.slice(start.length)] = JSON.parse(sessionStorage.getItem(k)!);
  }
  return values;
}

/** Send the server what is kept of an item. One that does not arrive is sent with the next change; this page has it. */
function save(of: string, closing = false) {
  clearTimeout(saving.get(of));
  saving.delete(of);
  const [, id, n, at] = /^(q_[a-z0-9]+):(\d+):(.+)$/.exec(of) || [];
  if (!id) return;
  try {
    const { [SAVED]: savedAt, ...values } = valuesOf(of);
    const text = JSON.stringify({ n: Number(n), at, savedAt, values });
    // keepalive: sent even as the page goes, which a browser allows for up to 64 kB.
    api(`/api/items/${id}/kept`, {
      method: 'PUT', keepalive: closing && text.length < 60_000, headers: { 'content-type': 'application/json' },
      body: text,
    }).catch(() => {});
  } catch { /* nothing kept */ }
}

// The page is going, or going out of sight (the Mac app hides its window, and may be quit from there): now, not in a moment.
const saveAll = () => { for (const of of [...saving.keys()]) save(of, true); };
window.addEventListener('pagehide', saveAll);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveAll(); });

/**
 * Take over what the server kept of an item about to be shown, if it is newer than this page's own: a new launch
 * has none, and another window may have gone further. Before the item is drawn, which reads it once.
 */
export function takeKept(item: Item) {
  const kept = item.kept;
  if (!kept) return;
  const kk = keptKey(item);
  if ((read<number>(`${kk}:${SAVED}`) ?? 0) >= kept.savedAt) return;
  try {
    forgetKept(item.id);
    for (const [name, value] of Object.entries(kept.values)) sessionStorage.setItem(`${PREFIX}${kk}:${name}`, JSON.stringify(value));
    sessionStorage.setItem(`${PREFIX}${kk}:${SAVED}`, JSON.stringify(kept.savedAt));
  } catch { /* no storage: it starts clean */ }
}

/** useState that survives a reload. */
export function useKept<T>(key: string, init: () => T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => read<T>(key) ?? init());
  // Nothing is written while there is nothing to keep: an item only looked at leaves nothing behind. A value
  // already kept is always written, so going back to empty is kept too.
  useEffect(() => {
    let kept = false;
    try { kept = sessionStorage.getItem(PREFIX + key) != null; } catch { /* no storage */ }
    if (kept || JSON.stringify(value) !== JSON.stringify(init())) write(key, value);
  }, [key, value]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, setValue];
}

/** A ref that survives a reload; call save() after changing it. */
export function useKeptRef<T>(key: string, init: () => T) {
  const ref = useRef<T | null>(null);
  if (ref.current === null) ref.current = read<T>(key) ?? init();
  return { ref: ref as { current: T }, save: () => write(key, ref.current) };
}

/** Once a decision has gone through, its item's kept work is no longer needed. */
export function forgetKept(itemId: string) {
  for (const [of, timer] of saving) if (of.startsWith(`${itemId}:`)) { clearTimeout(timer); saving.delete(of); }
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(`${PREFIX}${itemId}:`)) sessionStorage.removeItem(k);
    }
  } catch { /* nothing kept */ }
}
