import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, token } from './lib/api';
import { flushSync } from 'react-dom';
import type { Config, Decision, Item, State } from '@lib/types';
import { Interview } from './Interview';
import { Review } from './Review';
import { Findings } from './Findings';
import { Empty } from './Empty';
import { Settings } from './Settings';
import { useSwipe } from './lib/swipe';
import { Splash } from './Splash';
import { Loading } from './Loading';
import { Spinner } from '@/components/ui/spinner';
import { Toaster, toast } from 'sonner';
import { Settings as Gear, Keyboard } from 'lucide-react';
import { keyOf, MAC, MOD, MOD_KEY, modHeld } from './lib/keys';
import { setTheme } from '@/lib/theme';
import { setMotion, swap } from '@/lib/motion';
import { forgetKept, takeKept } from '@/lib/kept';
import * as notify from '@/lib/notify';
import { Logo } from './Logo';
import { Pixel } from './Pixel';
import { QueueCount, useArrival } from './Queue';
import { RestartButton } from './Update';
import { AppMenu } from './Menu';
import { KeysSheet, type Where } from './Keys';
import { Next } from './Next';

const KEYS_HOLD_MS = 500; // ⌘ held alone this long shows the key hints: the wait a resting pointer gets (app.css)


// `at` is the version's createdAt as you saw it: if the agent replaced that version since, the server refuses
// the decision instead of letting it land on text you never read.
/** The server's answer to a look at the queue: its text, and how many changes the server had told of by then. */
interface Answer { ok: boolean; status: number; text: string; told: number }
const ask = async (url: string): Promise<Answer> => {
  const res = await api(url);
  return { ok: res.ok, status: res.status, text: await res.text(), told: Number(res.headers.get('x-bateson-told') || NaN) };
};
/** The first look, asked for by the page itself before this script had started (index.html); taken once. */
let taken = false;
function early(): Promise<Answer> | undefined {
  // Read once only: once deleted, the name would find any element of the page named so (a picture in an agent's
  // markdown, <img name="__batesonState">), and every later look at the queue would fail on it.
  if (taken) return undefined;
  taken = true;
  const w = window as unknown as { __batesonState?: unknown };
  const p = w.__batesonState;
  delete w.__batesonState;
  return p instanceof Promise ? (p as Promise<Answer>) : undefined;
}

interface Held { id: string; n: number; at: string; decision: Decision; label: string; timer: number; until?: number; done?: boolean; undone?: boolean; sent?: boolean; undo?: () => void }

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [locked, setLocked] = useState(false);
  // Why the server cannot start, when what answers in its place says (lib/node-check.mjs: a Node too old for it).
  const [why, setWhy] = useState<string | null>(null);
  const [held, setHeld] = useState<Held[]>([]);
  // Open, or leaving: still there while a swipe back shows what is behind it (Settings.tsx, `away`).
  const [settingsAt, setSettingsAt] = useState<'closed' | 'open' | 'leaving'>('closed');
  const settings = settingsAt === 'open';
  const [keysOpen, setKeysOpen] = useState(false);
  const keysRef = useRef(false);
  keysRef.current = keysOpen;
  const settingsRef = useRef(false);
  settingsRef.current = settings;
  // Settings and back is a swap of the whole work, as the next item is.
  const setSettings = useCallback((v: boolean | ((was: boolean) => boolean)) => swap('item', () => flushSync(() => setSettingsAt((was) => ((typeof v === 'function' ? v(was === 'open') : v) ? 'open' : 'closed')))), []);
  useSwipe('settings', settingsAt === 'closed' ? null : { prev: {
    kind: 'page', part: 'work', turn: () => setSettings(false),
    show: () => setSettingsAt('leaving'), back: () => setSettingsAt('open'), done: () => setSettingsAt('closed'),
  } });
  const undoMs = useRef(4000);
  const heldRef = useRef<Held[]>([]);
  heldRef.current = held;
  // The item on screen stays in front while it is still waiting, so a revision or a waiting session arriving
  // elsewhere does not pull it away mid-comment. Later clears it, to let the queue move on.
  const shownRef = useRef<string | undefined>(undefined);
  // Those you left for one you picked from the list of what is next, the latest first: they come back in that order,
  // before the rest of the queue.
  const leftRef = useRef<string[]>([]);

  // The server says "change" for any file in the queue, agents' comings and goings included, and every 15 seconds
  // regardless. Most of those change nothing on screen, so an answer like the last one is let go, and the item in
  // front keeps its identity while it reads the same: what it worked out (the new parts of a revision, coloured
  // code) is not worked out again. Answers can cross on the way back; only the newest ask's counts.
  const asked = useRef(0);
  const lastText = useRef('');
  const lastShown = useRef<string | undefined>(undefined);
  // How many changes the server had told of when it gave the answer on screen, how many it says it has told of now
  // (the live updates say so as they connect), and how many looks are on their way. A look that turns out older than
  // the updates' connecting is taken again; one that is not saves the second look every page used to open with.
  const told = useRef(NaN);
  const toldNow = useRef(NaN);
  const flying = useRef(0);
  const lastView = useRef<string | undefined>(undefined);
  const load = useCallback(async () => {
    const q = new URLSearchParams();
    const skip = heldRef.current.map((h) => h.id).join(',');
    if (skip) q.set('skip', skip);
    const prefer = [shownRef.current, ...leftRef.current].filter(Boolean).join(',');
    if (prefer) q.set('prefer', prefer);
    const mine = ++asked.current;
    flying.current++;
    try {
      const res = await (early() ?? ask(`/api/state${q.toString() ? `?${q}` : ''}`)).finally(() => { flying.current--; });
      const text = res.text;
      if (mine !== asked.current) return;
      told.current = res.told;
      // Something was told between this look and the live updates connecting: it may not be in this answer.
      if (res.told < toldNow.current) { toldNow.current = NaN; load(); }
      // Not the queue: what stands in for a server that cannot start answers 503 with why (lib/node-check.mjs).
      // Not this browser's to see yet: the server answers only a page it was opened for (lib/key.ts).
      setLocked(res.status === 401);
      if (res.status === 401) return;
      if (!res.ok) { setFailed(true); return; }
      setFailed(false);
      if (text === lastText.current) { shownRef.current = lastShown.current; return; }
      const s: State = JSON.parse(text);
      const view = s.current ? `${s.current.id}:${s.current.version.n}:${s.current.version.createdAt}` : '';
      // What was left unsent on an item coming to the front, here or in another window. Not on the one already in
      // front, where this page goes on from its own; and not part of the item, which reads the same without it.
      if (s.current) { if (lastView.current !== view) takeKept(s.current); delete s.current.kept; }
      // The item in front of you went because its agent cancelled it (you told it to stop, in its terminal):
      // say so, rather than have it vanish.
      const gone = lastShown.current && lastShown.current !== s.current?.id ? s.cancelled?.find((c) => c.id === lastShown.current) : undefined;
      if (gone && !heldRef.current.some((h) => h.id === gone.id)) toast(`Cancelled by its agent: ${gone.title}`);
      // What you had started on an item its agent cancelled is not needed any more.
      for (const c of s.cancelled || []) forgetKept(c.id);
      lastText.current = text;
      shownRef.current = lastShown.current = s.current?.id;
      leftRef.current = leftRef.current.filter((id) => s.queue.some((x) => x.id === id) || heldRef.current.some((h) => h.id === id));
      // Where there is no Mac app to say a session is waiting on you, the page says it (lib/notify.ts).
      if (!MAC) notify.update(s.queue, s.stuck ?? [], s.config);
      const put = () => setState((prev) => (prev?.current && s.current && JSON.stringify(prev.current) === JSON.stringify(s.current) ? { ...s, current: prev.current } : s));
      // Another thing in front (the next item, a new version of this one, the empty page): the old leaves as it
      // arrives. Behind settings nothing on screen changes, and the first answer has nothing to leave.
      if (lastView.current !== undefined && lastView.current !== view && !settingsRef.current) swap('item', () => flushSync(put)); else put();
      lastView.current = view;
      if (s.config) { undoMs.current = s.config.undoSeconds * 1000; setTheme(s.config.theme); setMotion(s.config.motion); }
    } catch { if (mine === asked.current) setFailed(true); }
  }, []);

  useEffect(() => {
    load();
    let es: EventSource | null = null;
    let retry: number | undefined;
    let reloading: number | undefined;
    let first = true;
    const connect = () => {
      es = new EventSource(`/api/events?t=${encodeURIComponent(token())}`);
      es.onmessage = (e) => {
        // The updates connecting, the first time: the page has just looked, or is looking. Only if the server has
        // told of a change since that look is there anything new. When they connect again, anything may have changed.
        const hello = /^hello (\d+)$/.exec(String(e.data));
        if (hello && first) {
          first = false;
          toldNow.current = Number(hello[1]);
          if (flying.current > 0 || told.current >= toldNow.current) return;
        }
        first = false;
        load();
      };
      // A new build: reload, unless you are mid-comment or mid-answer.
      es.addEventListener('reload', () => {
        const reload = () => {
          const busy = document.activeElement?.tagName === 'TEXTAREA' || heldRef.current.length > 0;
          // Not now, then as soon as you are done: the page would otherwise stay on the old build.
          if (busy) { clearTimeout(reloading); reloading = window.setTimeout(reload, 2000); } else location.reload();
        };
        reload();
      });
      es.onerror = () => {
        es?.close(); setFailed(true); retry = window.setTimeout(connect, 2000);
        fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then(
          (h: { error?: unknown }) => setWhy(typeof h.error === 'string' ? h.error : null), () => setWhy(null));
      };
      es.onopen = () => { setFailed(false); setWhy(null); };
    };
    connect();
    return () => { es?.close(); clearTimeout(retry); clearTimeout(reloading); };
  }, [load]);

  // Again whenever a decision is held or let go: the queue is asked without the held items. Not when the page
  // opens, which has asked already.
  const opened = useRef(false);
  useEffect(() => { if (opened.current) load(); else opened.current = true; }, [held, load]);

  const count = (state?.queue.length ?? 0);
  useEffect(() => { document.title = count ? `(${count}) bateson` : 'bateson'; }, [count]);

  const commit = useCallback(async (h: Held) => {
    h.done = true;
    // The server restarts after an update: a decision made at that moment is tried again for a few seconds
    // rather than lost. Until it lands, the item stays held, so it is not shown again under you.
    let res: Response | null = null;
    let tries = 0;
    for (; tries < 6 && !res; tries++) {
      if (tries) await new Promise((r) => setTimeout(r, 1000));
      try {
        res = await api(`/api/items/${h.id}/decide`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ n: h.n, at: h.at, ...h.decision }),
        });
      } catch { /* not answering yet */ }
    }
    setHeld((hs) => hs.filter((x) => x.id !== h.id));
    if (!res) {
      toast('Your decision did not reach bateson: the server is not answering. The item is back in the queue; decide it again.', { duration: Infinity, action: { label: 'Dismiss', onClick: () => {} } });
      return;
    }
    const body = res.ok ? null : await res.json().catch(() => ({ error: 'It did not go through.' }));
    // A try that went through but whose answer was lost, then tried again: it is decided, by this.
    const landed = res.ok || (tries > 1 && body?.code === 'decided');
    if (landed) forgetKept(h.id);
    else {
      const { error, code } = body;
      // Refused because the agent sent a newer version meanwhile: that version is now waiting, so offer to bring it
      // to the front. Refused because the agent cancelled it ('withdrawn'): the message says so, and that is all.
      const action = code === 'stale'
        ? { label: 'Show it', onClick: () => { shownRef.current = h.id; load(); } }
        : { label: 'Dismiss', onClick: () => {} };
      toast(error, { duration: Infinity, action });
    }
  }, [load]);

  const decide = useCallback((item: Item, decision: Decision) => {
    // A double click or a key pressed twice decides once: a second held decision would outlive the Undo of the first.
    if (heldRef.current.some((x) => x.id === item.id)) return;
    const h: Held = { id: item.id, n: item.version.n, at: item.version.createdAt, decision, label: item.decisions[decision.decision] ?? decision.decision, timer: 0 };
    const ms = undoMs.current;
    heldRef.current = [...heldRef.current, h]; // at once, not at the next render
    if (ms <= 0) { setHeld((hs) => [...hs, h]); commit(h); return; }
    h.timer = window.setTimeout(() => commit(h), ms);
    h.until = Date.now() + ms;
    const undo = () => {
      if (h.done) return;
      h.done = true;
      h.undone = true;
      clearTimeout(h.timer);
      shownRef.current = h.id; // back in front, where it was decided
      setHeld((hs) => hs.filter((x) => x.id !== h.id));
    };
    h.undo = undo;
    setHeld((hs) => [...hs, h]);
  }, [commit]);

  const later = useCallback(async (item: Item) => {
    try {
      const res = await api(`/api/items/${item.id}/later`, { method: 'POST', headers: { 'content-type': 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      toast('Later did not go through: bateson’s server did not take it. Try again in a moment.');
      return;
    }
    if (shownRef.current === item.id) shownRef.current = undefined;
    leftRef.current = leftRef.current.filter((id) => id !== item.id);
    load();
  }, [load]);

  /** One picked from the list of what is next: it comes to the front, and the one it takes the place of is next. */
  const [nextOpen, setNextOpen] = useState(false);
  const pick = useCallback((id: string) => {
    const from = shownRef.current;
    leftRef.current = [from, ...leftRef.current].filter((x, i, all): x is string => !!x && x !== id && all.indexOf(x) === i);
    shownRef.current = id;
    load();
  }, [load]);

  // Commit anything held if the page closes, so nothing is lost: one still waiting out its Undo, and one being sent
  // (tried again while the server restarts), which the closing page would cut off; a second arrival is refused as
  // already decided. Each is then done: its timer stops, so a page brought back from the browser's cache does not
  // send it a second time, and it is let go when that happens.
  useEffect(() => {
    const flush = () => {
      for (const h of heldRef.current) {
        if (h.undone || h.sent) continue;
        h.done = true;
        h.sent = true;
        clearTimeout(h.timer);
        // keepalive: sent even as the page goes, like a beacon, which could not carry the token.
        api(`/api/items/${h.id}/decide`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ n: h.n, at: h.at, ...h.decision }) }).catch(() => {});
        forgetKept(h.id);
      }
    };
    const back = (e: PageTransitionEvent) => { if (e.persisted) setHeld((hs) => hs.filter((h) => !h.sent)); };
    window.addEventListener('pagehide', flush);
    window.addEventListener('pageshow', back);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('pageshow', back); };
  }, []);

  // The selection is drawn as a highlight on the text itself. WebKit's own selection paints whole blocks,
  // margins and gaps included, which reads as a slab of yellow across the page.
  useEffect(() => {
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!reg || !H) return;
    document.documentElement.classList.add('own-selection');
    const paint = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) { reg.delete('qr-selection'); return; }
      reg.set('qr-selection', new H(sel.getRangeAt(0).cloneRange()));
    };
    document.addEventListener('selectionchange', paint);
    return () => { document.removeEventListener('selectionchange', paint); reg.delete('qr-selection'); };
  }, []);

  // Key hints show once ⌘ (Ctrl on Windows) has been held alone a moment: as long as a pointer rests on a button
  // before its key shows (app.css). ⌘ pressed with another key is a shortcut, not a look at the keys, so nothing shows.
  useEffect(() => {
    const root = document.documentElement;
    let pending: number | undefined;
    const hide = () => { clearTimeout(pending); pending = undefined; root.classList.remove('keys'); };
    const on = (e: KeyboardEvent) => {
      if (e.key !== MOD_KEY) { hide(); return; }
      if (pending !== undefined || root.classList.contains('keys')) return; // Ctrl repeats its keydown while held
      pending = window.setTimeout(() => { pending = undefined; root.classList.add('keys'); }, KEYS_HOLD_MS);
    };
    const off = (e: KeyboardEvent) => { if (e.key === MOD_KEY || !modHeld(e)) hide(); };
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', off);
    window.addEventListener('blur', hide);
    return () => { hide(); window.removeEventListener('keydown', on); window.removeEventListener('keyup', off); window.removeEventListener('blur', hide); };
  }, []);

  // Whether the page is scrolled, on the root: the bar has a line under it only then (app.css).
  useEffect(() => {
    const mark = () => document.documentElement.toggleAttribute('data-scrolled', window.scrollY > 0);
    mark();
    window.addEventListener('scroll', mark, { passive: true });
    return () => window.removeEventListener('scroll', mark);
  }, []);

  // ⌘, (Ctrl+, on Windows) opens settings; the Mac app's menu sends the same through an event.
  useEffect(() => {
    const open = () => setSettings((v) => !v);
    const onKey = (e: KeyboardEvent) => { if (modHeld(e) && e.key === ',') { e.preventDefault(); open(); } };
    window.addEventListener('keydown', onKey);
    window.addEventListener('qr-settings', open);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('qr-settings', open); };
  }, []);

  // ? opens the list of every key, and ? or Esc closes it. While it is open every key is its own: none reaches the item
  // behind it (A approving, a letter starting your own answer). Caught on the way down, before the pages' own handlers.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keysRef.current) {
        if (e.metaKey || e.ctrlKey) return; // ⌘R, ⌘, and the like still work
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.key === 'Escape' || e.key === '?') setKeysOpen(false);
        return;
      }
      // With words selected, ? is the first letter of a comment on them (typeToComment.ts).
      if (document.querySelector('.pick-btn')) return;
      if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      setKeysOpen(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Q opens the list of what is next. In it, every key is its own (Next.tsx).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyOf(e) !== 'q' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      // With words selected it is the first letter of a comment on them (typeToComment.ts), and over a picture at full
      // size any key puts the picture back, and does only that.
      if (!listedRef.current || document.querySelector('.pick-btn, .zoomed')) return;
      // Caught on the way down and stopped here: a letter with no meaning of its own starts your own answer on a question.
      e.preventDefault(); e.stopImmediatePropagation();
      setNextOpen(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // ⌘Z undoes the newest decision still on hold: the one the bar offers to take back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== 'z' || isTyping(e)) return;
      const last = [...heldRef.current].reverse().find((h) => h.undo && !h.done);
      if (last) { e.preventDefault(); last.undo!(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const item = state?.current ?? null;
  // Where you are in an interview or a set of findings: its dots sit in the bar, after the item's name.
  // The project is said only when the queue holds more than one, which is when it tells items apart.
  const projects = new Set(state?.queue.map((r) => r.repo).filter(Boolean)).size;
  // The newest decision still on hold: the bar says what it was and offers to take it back, until it goes through.
  const said = [...held].reverse().find((h) => h.undo && !h.done);
  // A version the agent replaced before you decided keeps its number but is new text: it starts over, with
  // nothing carried from the one it replaced (answers, marks and comments belong to what you read).
  const viewKey = item ? `${item.id}:${item.version.n}:${item.version.createdAt}` : '';

  // A review opens with its title on the page, an interview with its name beside the dots, so the bar names the item
  // only once that has scrolled under it.
  const [titleOnPage, setTitleOnPage] = useState(false);
  useLayoutEffect(() => {
    const title = document.querySelector<HTMLElement>(settings ? '.set-head .iv-title' : '.work-title, .iv-name');
    if (!title) { setTitleOnPage(false); return; }
    const barH = Math.round(document.querySelector('.bar')?.getBoundingClientRect().height ?? 0);
    setTitleOnPage(title.getBoundingClientRect().bottom > barH);
    const io = new IntersectionObserver(([e]) => setTitleOnPage(e.isIntersecting), { rootMargin: `-${barH}px 0px 0px 0px` });
    io.observe(title);
    return () => io.disconnect();
  }, [viewKey, settings]);
  const project = projects > 1 && !settings ? item?.source?.repo : undefined;
  // What the bar names: the item in front, or Settings while they are open (never the item hidden behind them).
  const named = settings ? { id: 'settings', title: 'Settings' } : item;
  // How much is waiting besides what is on screen: a quiet count, so one thing at a time never hides how many.
  const others = state ? state.queue.filter((r) => settings || r.id !== item?.id) : [];
  const arrival = useArrival(state?.queue, item?.id);
  // And who is waiting on you outside bateson, in a terminal of their own.
  const stuck = state?.stuck ?? [];
  // The list of both is beside an item only: the empty page has nothing waiting, and says who is in a terminal itself.
  const listed = !failed && !locked && !settings && !!item && others.length + stuck.length > 0;
  const listedRef = useRef(false);
  listedRef.current = listed;
  useEffect(() => { if (!listed) setNextOpen(false); }, [listed]);
  const where: Where = settings || !item ? 'none' : item.kind === 'interview' ? 'interview' : item.kind === 'findings' ? 'findings' : 'review';

  // Toasts sit just above the decision bar, which grows to two rows in a narrow window and is gone when the
  // queue is empty. So its height is measured, not assumed.
  useEffect(() => {
    const root = document.documentElement;
    const bar = document.querySelector<HTMLElement>('.decide');
    if (!bar) { root.style.setProperty('--decide-h', '0px'); return; }
    const ro = new ResizeObserver(() => root.style.setProperty('--decide-h', `${bar.offsetHeight}px`));
    ro.observe(bar);
    return () => ro.disconnect();
  }, [viewKey, settings]);

  // The theme from the right-click menu: saved as the Appearance setting is (Settings.tsx).
  // One the server does not take is put back as it was.
  const theme = useCallback(async (t: Config['theme']) => {
    let was: Config['theme'] | undefined;
    const show = (x: Config['theme']) => { setTheme(x); setState((s) => { if (s && x === t) was ??= s.config.theme; return s && { ...s, config: { ...s.config, theme: x } }; }); };
    show(t);
    try {
      const res = await api('/api/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme: t }) });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      if (was) show(was);
      toast('The appearance did not save: bateson’s server did not take it. Try again in a moment.');
    }
  }, []);

  return (
    <AppMenu
      theme={state?.config.theme ?? 'system'}
      onTheme={theme}
      onSettings={() => setSettings(true)}
      onKeys={() => setKeysOpen(true)}
      later={item && !settings ? () => later(item) : undefined}
      undo={said?.undo ? { label: said.label, run: said.undo } : undefined}
    >
    <div className="frame">
      <header className={`bar${item ? ` hue-${item.hue}` : ''}`}>
        <div className="bar-left">
          <Logo />
          {said ? (
            <span key={said.id} className="bar-sentence said" role="status">
              <span>{said.label}</span>
              <button type="button" className="btn-link inline bar-undo" onClick={said.undo}>Undo<UndoLeft until={said.until ?? 0} ms={undoMs.current} /></button>
              <span className="bar-key" aria-hidden>{MOD}Z</span>
            </span>
          ) : named && (!titleOnPage || project) && (
            // Keyed by the item, so the name arrives (a rise, a tint in its colour) only when the item changes.
            <span key={named.id} className="bar-name" title={named.title}>
              {!titleOnPage && <span className="bar-title">{named.title}</span>}
              {project && <span className="bar-project">{project}</span>}
            </span>
          )}
        </div>
        <div className="bar-right">
          {failed && !locked && (why
            // Reloading shows the page that says why in full, with what to do; it is a link, so nothing half written is lost unasked.
            ? <span className="bar-sentence late" title={why}>The bateson server cannot start. <a className="bar-undo" href="/">See why</a></span>
            : <span className="bar-sentence late"><Spinner variant="ellipsis" size={14} aria-hidden />Not connected. Is <span className="rec">bateson serve</span> running?</span>)}
          {/* A new version, said quietly beside an item. Not on the empty page, which says it in full, nor in Settings,
              which shows it first. */}
          {!failed && !locked && !settings && item && state?.update?.state === 'available' && (
            <span className="bar-sentence bar-update">
              <Pixel name="gift" still />
              <button type="button" className="btn-link inline" onClick={() => setSettings(true)}>Update ready</button>
            </span>
          )}
          {!failed && !locked && !settings && item && state?.update?.state === 'restart' && (
            <span className="bar-sentence bar-update">
              <Pixel name="gift" still />
              <RestartButton className="btn-link inline" state={state.update.state} label="Restart to finish" />
            </span>
          )}
          {listed && <Next rows={others} stuck={stuck} arrival={arrival} open={nextOpen} onOpen={setNextOpen} onPick={pick} />}
          {/* Over Settings there is nothing to pick for: the count, and what they are when you point at it. */}
          {!failed && !locked && settings && others.length > 0 && (
            <QueueCount rows={others} arrival={arrival} label={`${others.length} waiting`} />
          )}
        </div>
      </header>

      <main className="work">
        {!locked && settingsAt !== 'closed' && (
          <Settings away={!settings} update={state?.update} theme={state?.config.theme} onClose={() => setSettings(false)} onChange={(c) => { undoMs.current = c.undoSeconds * 1000; setState((s) => s && { ...s, config: c }); }} />
        )}
        {locked ? <Locked /> : settings ? null : !state ? <Loading /> : item ? (
          item.kind === 'interview'
            ? <Interview key={viewKey} item={item} panel={state.config.preview} onDecide={decide} onLater={later} />
            : item.kind === 'findings'
              ? <Findings key={viewKey} item={item} onDecide={decide} onLater={later} />
              : <Review key={viewKey} item={item} onDecide={decide} onLater={later} />
        ) : (
          <Empty agents={state.agents ?? []} stuck={state.stuck ?? []} writing={state.writing ?? []} amas={state.amas ?? []} update={state.update} onUpdate={() => setSettings(true)} />
        )}
      </main>

      {/* Only for what did not go through: one at a time, above the decision bar. Sonner keeps the live region and
          the stacking; the look is ours (.toast). A decision that went through is said in the bar instead. */}
      <Toaster
        position="bottom-center"
        visibleToasts={1}
        duration={3000}
        offset={{ bottom: 'calc(var(--decide-h, 60px) + 16px)' }}
        mobileOffset={{ bottom: 'calc(var(--decide-h, 60px) + 16px)' }}
        toastOptions={{ unstyled: true, classNames: { toast: 'toast', actionButton: 'btn-link inline toast-undo' } }}
      />

      {/* Settings, in the corner while ⌘ is held (:root.keys): the same as ⌘, for a hand already on the mouse. */}
      <button type="button" className="btn-icon lg corner-gear" aria-label="Settings" title={`Settings  ${MOD},`} aria-pressed={settings} onClick={() => setSettings((v) => !v)}>
        <Gear size={20} strokeWidth={1.75} aria-hidden />
      </button>
      <button type="button" className="btn-icon lg corner-gear corner-keys" aria-label="Keys" title="Keys  ?" aria-pressed={keysOpen} onClick={() => setKeysOpen((v) => !v)}>
        <Keyboard size={20} strokeWidth={1.75} aria-hidden />
      </button>
      {keysOpen && <KeysSheet where={where} onClose={() => setKeysOpen(false)} />}

      <Splash waiting={failed || (state ? !!state.current : undefined)} />
    </div>
    </AppMenu>
  );
}


/**
 * The line under Undo, running out with the time to press it. Worked out once, as it appears: the decision before this
 * one, back in the bar after an Undo, has only what is left of its own.
 */
function UndoLeft({ until, ms }: { until: number; ms: number }) {
  const [style] = useState(() => ({ animationDuration: `${ms}ms`, animationDelay: `${Math.min(0, until - Date.now() - ms)}ms` }));
  return <span className="undo-left" style={style} aria-hidden />;
}

/** Where an answer goes when no agent is waiting for it, so you know it will not wake anything now. */
/** Whether the answer reaches the agent that asked, said above the decision buttons when it would not at once. */
export function Reach({ item }: { item: Item }) {
  if (item.reach === 'waiting') return null;
  // Two wordings, one shown: on a phone the full one took two or three lines of a bar that sits over the work, so
  // it says the same in a line (app.css, .reach-short). The hidden one is display: none, so a screen reader reads one.
  return (
    <span className="decide-reach" role="status">
      <span className="reach-long">{reachLine(item)}</span>
      <span className="reach-short">{reachLine(item, true)}</span>
    </span>
  );
}

function reachLine(item: Item, short = false) {
  const repo = item.source?.repo;
  if (item.reach === 'its-session') return short ? 'Its agent stopped waiting. It hears this when you next write.' : 'Its agent stopped waiting. It gets your answer when you next write to it.';
  return short ? 'Its session has ended. Resume it to deliver this.' : `The session that asked${repo ? ` in ${repo}` : ''} has ended. It gets your answer if you resume it.`;
}

// Whether the focus was last moved with Tab, not the mouse. :focus-visible cannot say: a key pressed on a button
// that was clicked makes it match, and the key in question is the one being asked about.
let tabbed = false;
window.addEventListener('keydown', (e) => { if (e.key === 'Tab') tabbed = true; }, true);
window.addEventListener('pointerdown', () => { tabbed = false; }, true);
/** Whether the focus is where the mouse, or a shortcut, left it: not moved there with Tab. */
export const byMouse = () => !tabbed;

/**
 * A key pressed on a button, a link, or anything else Tab brought the focus to: the key is that element's. An
 * agent's markdown can hold a <details> whose <summary> ⏎ opens, a player, or anything with a tabindex: ⏎ there
 * is never taken as "go on", which on a round's last question would send it.
 */
export function onTabbedButton(e: KeyboardEvent) {
  return tabbed && !!(e.target as HTMLElement | null)?.closest?.('button, a[href], summary, [tabindex], video[controls], audio[controls], .prose *');
}

export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  // In a menu, keys move and pick in the menu: none is a shortcut for the item behind it.
  return !!t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable || !!t.closest?.('[role="menu"]'));
}

/**
 * What a page shows that the server will not answer: one opened by address alone, in a browser bateson has not
 * been opened in before. The command opens it signed in, and this page goes on by itself once it is (it keeps asking).
 */
function Locked() {
  return (
    <div className="calm again">
      <div className="locked">
        <h1>This browser is not signed in to your bateson</h1>
        <p>Run <span className="rec">bateson open</span> in a terminal, or ask your agent to. It opens bateson here, and this browser stays signed in.</p>
        <p className="locked-why">bateson answers only you: other accounts on this machine can reach its address too, and an answer here is an instruction to your agent.</p>
      </div>
    </div>
  );
}
