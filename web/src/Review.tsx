import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { filesBase as filesOf } from './lib/api';
import { keptKey, useKept } from './lib/kept';
import type { Anchor, Asked, Comment, Decision, Item } from '@lib/types';
import { locate, newLines, proseChanges } from './changes';
import { Markdown, markdownHtml } from './Markdown';
import { Diff } from './Diff';
import { isTyping, Reach } from './App';
import { keyOf } from './lib/keys';
import { PICK_LABEL, useTypeToComment } from './lib/typeToComment';
import { anchorFrom, clip, rangeAt } from './lib/anchors';
import { stateLabel, stateOf } from './lib/asked';
import { dur, ease, easeHeight, easeNote, reduced } from '@/lib/motion';

// Comment on the work. Select any passage and comment on it; on code the comment also records the file and line.
// On writing, pointing at a bullet or paragraph puts a mark beside it that comments on the whole of it. Each note
// sits under the block it is about, in the reading column; a commented passage takes the highlighter (CSS Custom
// Highlight API, so the work's DOM is untouched). On a revision, your comments on the version before stand in the
// margin beside the change each made, with the agent's answer and a field to reply in; one is open at a time. Where
// there is no margin (a narrow window, a diff) each is one line under its passage.

interface Picked { anchor: Anchor; x: number; y: number }
/** The block of writing under the pointer, and where its mark goes. */
interface Pointed { el: HTMLElement; x: number; y: number }
/** Where a note sits: under a passage, under the title, or after everything else. */
type Place = Range[] | 'title' | 'end';

const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, table, .dl, .plain';
const POINTABLE = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, table';
const GAP = 10;
// Narrower than this there is no room for a margin beside the words.
const NARROW = window.matchMedia('(max-width: 1000px)');
function useNarrow() {
  const [narrow, setNarrow] = useState(NARROW.matches);
  useEffect(() => {
    const on = () => setNarrow(NARROW.matches);
    NARROW.addEventListener('change', on);
    return () => NARROW.removeEventListener('change', on);
  }, []);
  return narrow;
}

export function Review({ item, onDecide, onLater }: { item: Item; onDecide: (i: Item, d: Decision) => void; onLater: (i: Item) => void }) {
  const v = item.version;
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const notesRef = useRef<HTMLElement>(null);
  const [comments, setComments] = useKept<Comment[]>(`${keptKey(item)}:comments`, () => []);
  // `send`: the note was opened by Send back with nothing written yet, so saving it sends it. `id`: a written note
  // reopened to edit. Kept like the comments, so opening Settings or a reload does not lose what is half written.
  const [draft, setDraft] = useKept<{ anchor: Anchor; text: string; send?: boolean; id?: string } | null>(`${keptKey(item)}:draft`, () => null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [markHot, setMarkHot] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  // The reply under the pointer, or the one whose change is: both light up together.
  const [hot, setHot] = useState<string | null>(null);
  const prev = item.previous;
  const asked = prev?.comments ?? [];
  const onCode = v.bodyType === 'diff';
  // For each reply (a0, a1, ...), the change it made in this version.
  const links = useRef(new Map<string, Range[]>());
  // For each reply that changed nothing there, the passage it is about, as it stands in this version.
  const homes = useRef(new Map<string, Range[]>());
  // A reply jumped to: its card and its passage light up for a moment.
  const [pulse, setPulse] = useState<string | null>(null);
  const narrow = useNarrow();
  // The replies stand in the margin beside writing; under their passage on a narrow window and on code.
  const rail = asked.length > 0 && !narrow && !onCode;
  // The one that is open. In the margin the first starts open; under the words it would push them apart.
  const [open, setOpen] = useState<string | null>(() => (rail ? 'a0' : null));
  const [oldShown, setOldShown] = useState<string | null>(null);
  // Comments whose passage is nowhere in this version: their card quotes it.
  const [lost, setLost] = useState<Set<string>>(() => new Set());
  // Replies being written, by the comment they are to. Kept like the comments, and sent with them.
  const [typing, setTyping] = useKept<Record<string, string>>(`${keptKey(item)}:replies`, () => ({}));
  const pulseTimer = useRef<number | undefined>(undefined);

  // Where a reply is in this version: the change it made, else the passage it is about.
  const passageOf = (key: string): Range[] => { const r = links.current.get(key); return r?.length ? r : homes.current.get(key) ?? []; };

  // The version's attachments, and those its markdown already shows in place: they are not listed again under it.
  const filesBase = filesOf(item, v.n);
  const inline = useMemo(() => { const used = new Set<string>(); if (v.bodyType === 'markdown') markdownHtml(v.body as string, filesBase, used); return used; }, [v, filesBase]);
  const listed = v.files.filter((f) => !inline.has(f));
  const freshLines = useMemo(() => (prev && v.bodyType === 'diff' && prev.bodyType === 'diff' ? newLines(prev.body, v.body as string) : undefined), [prev, v]);

  // A revision: each changed sentence takes a tint, whole, and each reply finds the change it made.
  useLayoutEffect(() => {
    const root = bodyRef.current;
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    links.current = new Map();
    homes.current = new Map();
    if (!root || !prev) return;
    if (v.bodyType === 'diff') {
      asked.forEach((c, k) => {
        if (c.reply?.addressed && c.anchor.file) links.current.set(`a${k}`, changedRows(root, c.anchor.file, c.anchor.line, prev.bodyType === 'diff'));
      });
      return;
    }
    if (prev.bodyType === 'diff' || prev.bodyType === 'findings' || prev.bodyType === 'questions' || !reg || !H) return;
    const before = document.createElement('div');
    if (prev.bodyType === 'markdown') before.innerHTML = markdownHtml(prev.body, filesOf(item, prev.n));
    else before.textContent = prev.body;
    const old = before.textContent ?? '';
    const changes = proseChanges(old, root.textContent ?? '');
    const toRanges = (spans: [number, number][]) => spans.map(([start, end]) => rangeAt(root, { kind: 'text', start, end })).filter((r): r is Range => !!r);
    asked.forEach((c, k) => {
      const at = c.reply?.addressed && c.anchor.kind === 'text' ? locate(old, c.anchor.quote, c.anchor.start, c.anchor.end) : null;
      if (at) links.current.set(`a${k}`, toRanges(changes.at(at[0], at[1])));
    });
    // A reply that changed nothing sits under the passage it is about, which keeps a dotted underline.
    const now = root.textContent ?? '';
    asked.forEach((c, k) => {
      if (links.current.get(`a${k}`)?.length || c.anchor.kind !== 'text') return;
      const at = locate(now, c.anchor.quote, c.anchor.start, c.anchor.end);
      if (at) homes.current.set(`a${k}`, toRanges([at]));
    });
    setLost(new Set(asked.flatMap((c, k) => (c.anchor.kind === 'text' && !links.current.get(`a${k}`)?.length && !homes.current.get(`a${k}`)?.length ? [`a${k}`] : []))));
    reg.set('qr-new', new H(...toRanges(changes.changed)));
    reg.set('qr-asked', new H(...[...homes.current.values()].flat()));
    return () => { reg.delete('qr-new'); reg.delete('qr-asked'); };
  }, [prev, v]);

  useLayoutEffect(() => {
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!reg || !H) return;
    const lit = hot ?? pulse ?? open;
    const done = !!lit && stateOf(asked[Number(lit.slice(1))]) === 'done';
    reg.set('qr-new-hot', new H(...(lit && done ? passageOf(lit) : [])));
    reg.set('qr-asked-hot', new H(...(lit && !done ? passageOf(lit) : [])));
    return () => { reg.delete('qr-new-hot'); reg.delete('qr-asked-hot'); };
  }, [hot, pulse, open, prev, v]);

  // A selected passage of the work, as an anchor for a comment; null when the range is not in the work.
  const anchorOf = useCallback((range: Range) => {
    const root = bodyRef.current;
    if (!root || !root.contains(range.startContainer)) return null;
    // A triple click on the last paragraph runs on past the work; the part inside it is what was meant.
    if (!root.contains(range.endContainer)) range.setEnd(root, root.childNodes.length);
    const anchor = anchorFrom(root, range, range.toString());
    return anchor.quote?.trim() ? anchor : null;
  }, []);

  // A selection inside the work offers a comment, just above it: type, or press it.
  useEffect(() => {
    const onUp = () => {
      window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { setPicked(null); return; }
        const range = sel.getRangeAt(0).cloneRange();
        const anchor = anchorOf(range);
        if (!anchor) { setPicked(null); return; }
        const first = range.getClientRects()[0] ?? range.getBoundingClientRect();
        setPicked({ anchor, x: first.left, y: Math.max(60, first.top - 38) });
      }, 0);
    };
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keyup', onUp);
    return () => { document.removeEventListener('mouseup', onUp); document.removeEventListener('keyup', onUp); };
  }, [anchorOf]);

  // On writing, the block level with the pointer, from the left gutter to the end of the line, gets a mark in the
  // gutter. Nested blocks: the innermost wins, as it comes later in the document.
  useEffect(() => {
    if (onCode) return;
    let at: { x: number; y: number } | null = null;
    const find = () => {
      const root = bodyRef.current;
      if (!at || !root) { setPointed(null); return; }
      const box = root.getBoundingClientRect();
      if (at.x < box.left - 56 || at.x > box.right || at.y < box.top || at.y > box.bottom) { setPointed(null); return; }
      let el: HTMLElement | null = null;
      for (const b of root.querySelectorAll<HTMLElement>(POINTABLE)) {
        const r = b.getBoundingClientRect();
        if (at.y >= r.top && at.y <= r.bottom) el = b;
      }
      if (!el) { setPointed(null); return; }
      const half = (parseFloat(getComputedStyle(el).lineHeight) || 24) / 2;
      const next = { el, x: box.left - 40, y: el.getBoundingClientRect().top + half };
      setPointed((was) => (was && was.el === next.el && was.y === next.y ? was : next));
    };
    const onMove = (e: MouseEvent) => { at = { x: e.clientX, y: e.clientY }; find(); };
    document.addEventListener('mousemove', onMove);
    window.addEventListener('scroll', find, true);
    return () => { document.removeEventListener('mousemove', onMove); window.removeEventListener('scroll', find, true); };
  }, [onCode]);
  useEffect(() => { if (!pointed) setMarkHot(false); }, [pointed]);

  // A note with words in it not yet added is never replaced by another: whatever would open one (the title, a
  // selection, the gutter, C, the right-click menu, another comment) takes you back to it instead. A comment
  // reopened and not changed holds nothing back, so it gives way.
  const unsaved = !!draft?.text.trim() && (!draft.id || comments.find((x) => x.id === draft.id)?.text !== draft.text.trim());
  const openDraft = useCallback((next: NonNullable<typeof draft>) => {
    if (unsaved) { reveal(); return false; }
    setDraft(next);
    return true;
  }, [unsaved, setDraft]);
  const startComment = useCallback((anchor: Anchor, send = false) => {
    if (!openDraft({ anchor, text: '', send })) return false;
    setPicked(null);
    return true;
  }, [openDraft]);
  useTypeToComment(!!picked, () => !!picked && startComment(picked.anchor), () => setPicked(null));

  // Comment, from the right-click menu (Menu.tsx): on the selection as it was when the menu opened, since clicking
  // a row in the menu can clear it.
  useEffect(() => {
    const onComment = (e: Event) => {
      const anchor = anchorOf((e as CustomEvent<Range>).detail);
      // An open box keeps its element, so autoFocus does not run again.
      if (anchor && startComment(anchor)) window.setTimeout(focusNote);
    };
    window.addEventListener('qr-comment', onComment);
    return () => window.removeEventListener('qr-comment', onComment);
  }, [anchorOf, startComment]);

  const save = () => {
    if (!draft?.text.trim()) { setDraft(null); return; }
    // Editing a comment that was removed meanwhile: the text is kept, as a new comment where it was.
    if (draft.id && comments.some((x) => x.id === draft.id)) {
      const text = draft.text.trim();
      setComments((cs) => cs.map((x) => (x.id === draft.id ? { ...x, text } : x)));
      setDraft(null);
      return;
    }
    const c = { id: Math.random().toString(36).slice(2, 9), anchor: draft.anchor, text: draft.text.trim() };
    if (draft.send) {
      // Added as well as sent, so an Undo brings the review back with the note on it.
      const all = [...withReplies(comments), c].sort(byPosition);
      setComments(all);
      setTyping({});
      setDraft(null);
      onDecide(item, { decision: 'send-back', comments: all });
      return;
    }
    setComments((cs) => [...cs, c].sort(byPosition));
    setDraft(null);
    window.getSelection()?.removeAllRanges();
  };

  // The highlighter on every commented passage; a stronger one on the comment you are on.
  useLayoutEffect(() => {
    const root = bodyRef.current;
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!root || !reg || !H) return;
    const ranges = (list: Anchor[]) => list.map((a) => rangeAt(root, a)).filter((r): r is Range => !!r);
    reg.set('qr-note', new H(...ranges(comments.filter((c) => c.id !== active && !c.replyTo).map((c) => c.anchor))));
    const hotNotes = [...comments.filter((c) => c.id === active).map((c) => c.anchor), ...(draft ? [draft.anchor] : [])];
    reg.set('qr-note-active', new H(...ranges(hotNotes)));
    reg.set('qr-pointed', new H(...(markHot && pointed && !draft ? [blockRange(pointed.el)] : [])));
    return () => { reg.delete('qr-note'); reg.delete('qr-note-active'); reg.delete('qr-pointed'); };
  }, [comments, active, draft, markHot, pointed]);

  // Each card's place, by its key: a note by the passage it quotes, a reply by its change.
  const placeOf = useCallback((key: string): Place => {
    const root = bodyRef.current;
    const at = (a: Anchor): Place => {
      if (a.kind === 'item' || !root) return 'title';
      // A triple click ends on the line break after its block; the note belongs under the block, not after it.
      const text = root.textContent ?? '';
      let end = a.end ?? 0;
      while (end > (a.start ?? 0) + 1 && /\s/.test(text[end - 1])) end--;
      const r = rangeAt(root, { ...a, end });
      return r ? [r] : 'end';
    };
    if (key === 'draft') return draft ? at(draft.anchor) : 'end';
    if (isAsked(key)) {
      const r = passageOf(key);
      return r.length ? r : asked[Number(key.slice(1))]?.anchor.kind === 'item' ? 'title' : 'end';
    }
    const c = comments.find((x) => x.id === key);
    return c ? at(c.anchor) : 'end';
  }, [comments, draft, asked]);

  // Lay the notes out under the block their place is in, which makes room for them. The room is kept from one pass
  // to the next and changed only when it has to be: taking it away to measure the block without it shortened the
  // page for a moment, which pulled a page scrolled to its foot back up, and the scroll started the next pass.
  // `was` is the block's own inline margin and transition, put back when it holds no note; `base` its margin
  // before any room.
  // `held` is which notes the room was last made for. When that changes (a note opens, is saved, is taken away)
  // the room eases to its new size, and the text under it glides instead of jumping; the notes further down follow,
  // as layout() runs again on each step of the body's height. A note growing as you type is not eased here: it
  // eases its own height (easeNote), and the room follows that step by step. `still` holds all of it off where
  // nothing was opened or closed: the first pass on a page that already has notes, and a pass after a new width.
  const made = useRef(new Map<HTMLElement, { was: string; transition: string; base: number; held: string }>());
  const easing = useRef(new WeakMap<HTMLElement, Animation>());
  const still = useRef(true);
  useEffect(() => { still.current = false; }, []);
  const easeRoom = useCallback((el: HTMLElement, from: number, to: number) => {
    easing.current.get(el)?.cancel();
    if (still.current || reduced() || !el.animate || Math.abs(from - to) < 2) return;
    easing.current.set(el, el.animate([{ marginBottom: `${from}px` }, { marginBottom: `${to}px` }], { duration: dur('--dur-settle', 200), easing: ease('--ease-out', 'ease-out') }));
  }, []);
  const release = useCallback((keep?: Map<HTMLElement, unknown>) => {
    for (const [el, m] of made.current) {
      if (keep?.has(el)) continue;
      const from = parseFloat(el.style.marginBottom);
      el.style.marginBottom = m.was;
      el.style.transition = m.transition;
      made.current.delete(el);
      if (Number.isFinite(from)) easeRoom(el, from, m.base);
    }
  }, [easeRoom]);
  const layout = useCallback(() => {
    const notes = notesRef.current;
    if (!notes) { release(); return; }
    const all = [...notes.querySelectorAll<HTMLElement>('[data-slot]')];
    // In the margin the replies take no room among the words, so only your own notes are laid out under them.
    const beside = rail ? all.filter((el) => isAsked(el.dataset.slot!)) : [];
    const cards = all.filter((el) => !beside.includes(el));
    const blockOf = (p: Place, key: string): HTMLElement | null => {
      if (p === 'title') return titleRef.current;
      if (p === 'end') return bodyRef.current;
      // A change can run over several blocks: its reply goes under the first. Your own note goes under the last it quotes.
      const n = p[isAsked(key) ? 0 : p.length - 1].endContainer;
      const b = (n.nodeType === 1 ? n as Element : n.parentElement)?.closest<HTMLElement>(BLOCK) ?? bodyRef.current;
      // A summary's topic beside its lines: a note right under it would lie over them, so it goes under them all.
      const topic = b?.nodeName === 'H2' ? b.closest<HTMLElement>('.topic') : null;
      return topic && getComputedStyle(topic).display === 'grid' ? topic : b;
    };
    const groups = new Map<HTMLElement, HTMLElement[]>();
    for (const el of cards) {
      const b = blockOf(placeOf(el.dataset.slot!), el.dataset.slot!);
      if (b) groups.set(b, [...(groups.get(b) ?? []), el]);
    }
    release(groups);
    for (const [b, els] of groups) {
      let m = made.current.get(b);
      if (!m) {
        m = { was: b.style.marginBottom, transition: b.style.transition, base: 0, held: '' };
        // Room just released and still easing shut: ended too, for the same read.
        easing.current.get(b)?.cancel();
        // No transition on the block while it holds room: with reduced motion everything eases for 1ms, so a margin
        // read while one runs (a block given room again just after it was released) is still the old, pushed one.
        // Turning it off ends any that runs, so the read below is the block's own margin.
        b.style.transition = 'none';
        m.base = parseFloat(getComputedStyle(b).marginBottom) || 0;
        made.current.set(b, m);
      }
      const room = els.reduce((h, el) => h + el.offsetHeight + GAP, GAP);
      const want = `${m.base + room}px`;
      const held = els.map((el) => el.dataset.slot).join(' ');
      if (b.style.marginBottom !== want) {
        const from = m.held ? parseFloat(b.style.marginBottom) : m.base;
        b.style.marginBottom = want;
        if (held !== m.held && Number.isFinite(from)) easeRoom(b, from, m.base + room);
      }
      m.held = held;
    }
    const box = notes.getBoundingClientRect();
    const t = box.top;
    for (const [b, els] of groups) {
      let y = b.getBoundingClientRect().bottom - t + GAP;
      // A reply starts where the words above it do, so under a bullet it is indented as the bullet is. A note on a
      // summary's line starts where the lines do, beside the topic and not under it.
      const lines = b.closest('.topic-lines')?.getBoundingClientRect();
      for (const el of els) {
        const left = isAsked(el.dataset.slot!) ? b.getBoundingClientRect().left : lines?.left ?? box.left;
        const inset = Math.max(0, Math.round(left - box.left));
        el.style.left = inset ? `${inset}px` : '';
        el.style.maxWidth = lines ? `${Math.round(lines.right - left)}px` : inset ? `calc(100% - ${inset}px)` : '';
        el.style.top = `${Math.round(y)}px`;
        y += el.offsetHeight + GAP;
      }
    }
    // The replies in the margin: each level with its passage, in the order of the passages. The open one keeps its
    // place, and those above and below give way to it.
    const page = notes.parentElement!;
    let foot = 0;
    if (beside.length) {
      const top = (key: string) => {
        const p = placeOf(key);
        const at = p === 'title' ? titleRef.current : p === 'end' ? bodyRef.current : p[0].getClientRects()[0];
        return at ? (at instanceof Element ? at.getBoundingClientRect() : at).top - t - 11 : 0; // off-scale: the card's first line on the passage's
      };
      const set = beside.map((el) => ({ el, h: el.offsetHeight, y: Math.max(0, top(el.dataset.slot!)) })).sort((a, b) => a.y - b.y);
      const down = (from: number) => { for (let i = from + 1; i < set.length; i++) set[i].y = Math.max(set[i].y, set[i - 1].y + set[i - 1].h + GAP); };
      const on = Math.max(0, set.findIndex((x) => x.el.dataset.slot === open));
      for (let i = on - 1; i >= 0; i--) set[i].y = Math.min(set[i].y, set[i + 1].y - set[i].h - GAP);
      set[0].y = Math.max(0, set[0].y);
      down(0);
      for (const x of set) { x.el.style.top = `${Math.round(x.y)}px`; x.el.style.left = x.el.style.maxWidth = ''; }
      const last = set[set.length - 1];
      foot = Math.round(last.y + last.h);
    }
    // The margin can run on past the words: the page is as long as the longer of the two.
    page.style.minHeight = foot ? `${foot}px` : '';
    // Each reply's number, right after the last line of its passage, past any words that follow on that line: the
    // same number as on its card, which can stand further down when another is open above it.
    const taken: { top: number; left: number }[] = [];
    for (const m of notes.querySelectorAll<HTMLElement>('[data-mark]')) {
      const p = placeOf(m.dataset.mark!);
      const rects = Array.isArray(p) ? [...p[0].getClientRects()].filter((x) => x.width > 1) : [];
      const last = rects[rects.length - 1];
      if (!last || !Array.isArray(p)) { m.hidden = true; continue; }
      const n = p[0].endContainer;
      const b = (n.nodeType === 1 ? n as HTMLElement : n.parentElement)?.closest<HTMLElement>(BLOCK);
      let right = last.right;
      if (b) for (const x of blockRange(b).getClientRects()) if (x.top < last.bottom - 4 && x.bottom > last.top + 4) right = Math.max(right, x.right);
      const top = Math.round(last.top - t + (last.height - 20) / 2);
      let left = right + 8 - box.left;
      while (taken.some((x) => Math.abs(x.top - top) < 20 && Math.abs(x.left - left) < 24)) left += 24;
      taken.push({ top, left });
      m.hidden = false;
      m.style.top = `${top}px`;
      m.style.left = `${Math.round(left)}px`;
    }
  }, [placeOf, release, rail, open]);

  useLayoutEffect(layout);
  // A note that opens is focused only once it is in its place, and the view glides to it. Focused as it mounted
  // (autoFocus), it was still at the top of the notes, so the browser threw the page up there and the note landed
  // out of sight below. Keyed by where the note is, so opening it on another passage moves the view there too.
  const shown = useRef<string | null>(null);
  const draftAt = draft ? `${draft.id ?? ''}:${draft.anchor.kind}:${draft.anchor.start ?? ''}:${draft.anchor.end ?? ''}` : null;
  useLayoutEffect(() => {
    if (draftAt === shown.current) return;
    shown.current = draftAt;
    if (draftAt) reveal();
  });
  useEffect(() => {
    let raf = 0;
    const again = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(layout); };
    // A new width can change a block's own margin (a narrow window sets smaller type), so it is measured afresh.
    const resized = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { still.current = true; release(); layout(); still.current = false; }); };
    const ro = new ResizeObserver(again);
    if (bodyRef.current) ro.observe(bodyRef.current);
    notesRef.current?.querySelectorAll('[data-slot]').forEach((el) => ro.observe(el));
    window.addEventListener('resize', resized);
    document.fonts?.ready.then(again);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('resize', resized); };
  });
  useEffect(() => () => { still.current = true; release(); }, [release]);

  // Pointing at a passage lights the reply it answers, and a click on it opens that reply.
  const under = (e: React.MouseEvent) => {
    for (let k = 0; k < asked.length; k++) {
      if (passageOf(`a${k}`).some((r) => [...r.getClientRects()].some((b) => e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom))) return `a${k}`;
    }
    return null;
  };
  const onBodyMove = (e: React.MouseEvent) => {
    if (!asked.length) return;
    const found = under(e);
    if (found !== hot) setHot(found);
  };
  const onBodyClick = (e: React.MouseEvent) => {
    if (window.getSelection()?.toString() || (e.target as Element).closest('a, button')) return;
    const found = under(e);
    if (found) toCard(found);
  };

  // Jumping between a reply's card and its passage: the view glides to it, and both light up for a moment.
  const glide = (top: number, bottom: number) => {
    const upper = (document.querySelector('.bar')?.getBoundingClientRect().bottom ?? 0) + 16;
    const foot = (document.querySelector('.decide')?.getBoundingClientRect().top ?? window.innerHeight) - 16;
    if (top >= upper && bottom <= foot) return;
    const by = top - upper - Math.max(0, (foot - upper - (bottom - top)) / 3);
    window.scrollBy({ top: by, behavior: reduced() ? 'auto' : 'smooth' });
  };
  const flash = (key: string) => {
    clearTimeout(pulseTimer.current);
    setPulse(null);
    requestAnimationFrame(() => setPulse(key));
    pulseTimer.current = window.setTimeout(() => setPulse(null), dur('--dur-flash', 1400));
  };
  useEffect(() => () => clearTimeout(pulseTimer.current), []);
  const toCard = (key: string) => {
    const card = notesRef.current?.querySelector<HTMLElement>(`[data-slot="${key}"]`);
    if (!card) return;
    setOpen(key);
    // Measured once it has opened (it eases to its height) and the room under its passage has grown to fit it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      // Only its height's easing (easeHeight), not the CSS ones: a flash still running would hold the glide for 1.4s.
      const easing = card.getAnimations().filter((a) => !('animationName' in a) && !('transitionProperty' in a));
      Promise.all(easing.map((a) => a.finished.catch(() => {}))).then(() => requestAnimationFrame(() => {
        const r = card.getBoundingClientRect();
        glide(r.top, r.bottom);
        flash(key);
      }));
    }));
  };
  const toPassage = (key: string) => {
    const p = placeOf(key);
    const r = p === 'title' ? titleRef.current?.getBoundingClientRect() : p === 'end' ? null : p[0].getBoundingClientRect();
    if (!r) return;
    glide(r.top, r.bottom);
    flash(key);
  };
  // What the agent did with each comment on the version before, counted, each count a way to step through them.
  const tally = (['done', 'answered', 'kept', 'none'] as const).map((st) => ({ st, keys: asked.flatMap((c, k) => (stateOf(c) === st ? [`a${k}`] : [])) })).filter((x) => x.keys.length);
  const stepped = useRef<Record<string, number>>({});
  const step = (st: string, keys: string[]) => {
    const i = ((stepped.current[st] ?? -1) + 1) % keys.length;
    stepped.current[st] = i;
    toCard(keys[i]);
  };

  // Your reply to an answer: a comment on the passage as it reads now, that says which comment it goes on from.
  const replyAnchor = (k: number): Anchor => {
    const root = bodyRef.current;
    const c = asked[k];
    const p = placeOf(`a${k}`);
    if (p === 'title') return whole;
    if (root && Array.isArray(p) && p[0].toString().trim()) return anchorFrom(root, p[0], p[0].toString());
    // Its passage is gone: the words it was on, with no place in this version.
    const { quote, file, line } = c.anchor;
    return quote ? { kind: 'text', quote, ...(file ? { file, line } : {}) } : whole;
  };
  const replyOf = (c: Asked) => comments.find((x) => x.replyTo === c.id);
  const stopTyping = (id: string) => setTyping((t) => { const n = { ...t }; delete n[id]; return n; });
  /** `list` with what is written in the reply fields put in: a reply not added yet, or one being changed. */
  const withReplies = (list: Comment[], only?: string) => asked.reduce((cs, c, k) => {
    const text = typing[c.id]?.trim();
    if (!text || (only && c.id !== only)) return cs;
    if (cs.some((x) => x.replyTo === c.id)) return cs.map((x) => (x.replyTo === c.id ? { ...x, text } : x));
    return [...cs, { id: Math.random().toString(36).slice(2, 9), anchor: replyAnchor(k), text, replyTo: c.id }];
  }, list).sort(byPosition);
  const addReply = (id: string) => { if (typing[id]?.trim()) { setComments(withReplies(comments, id)); stopTyping(id); } };
  const replyIn = (key: string) => { setOpen(key); requestAnimationFrame(() => notesRef.current?.querySelector<HTMLElement>(`[data-slot="${key}"] .reply-field`)?.focus({ preventScroll: true })); };

  const whole: Anchor = { kind: 'item' };
  const commentOn = (el: HTMLElement) => { const root = bodyRef.current; if (root) startComment(anchorFrom(root, blockRange(el), blockRange(el).toString())); };
  // The comments as they would be sent: a note written but not added yet (the box still open, perhaps unfocused)
  // counts, so sending back never leaves it behind.
  // So does a reply still in its field.
  const withDraft = (): Comment[] => {
    const text = draft?.text.trim();
    const list = withReplies(comments);
    if (!draft || !text) return list;
    if (draft.id && list.some((x) => x.id === draft.id)) return list.map((x) => (x.id === draft.id ? { ...x, text } : x));
    return [...list, { id: Math.random().toString(36).slice(2, 9), anchor: draft.anchor, text }].sort(byPosition);
  };
  // With nothing written yet, Send back asks what should change first.
  const sendBack = () => {
    const all = withDraft();
    // The note is added as well as sent, so an Undo brings the review back with it on.
    if (all.length) { setComments(all); setDraft(null); setTyping({}); onDecide(item, { decision: 'send-back', comments: all }); }
    else if (!draft) startComment(whole, true);
  };
  // An approval carries no comments, so once you have written one (added, or still in the box) Approve becomes
  // Send back: the button, A and ⌘⏎ all send the comments. Remove them to approve.
  const noted = withDraft().length > 0;
  const approve = () => { if (noted) sendBack(); else onDecide(item, { decision: 'approve' }); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A key held down decides once: its repeats would land on the next item as it arrives, and decide that unread.
      if (e.repeat && !isTyping(e)) return;
      // ⌘⏎ is the main action everywhere: here, Approve, or Send back once there are comments.
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isTyping(e)) {
        e.preventDefault();
        approve();
        return;
      }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = keyOf(e);
      if (key === 'c' && pointed && !draft) { e.preventDefault(); commentOn(pointed.el); }
      else if (key === 'a') { e.preventDefault(); approve(); }
      else if (key === 's') { e.preventDefault(); sendBack(); }
      else if (key === 'l' || key === 'L') { e.preventDefault(); onLater(item); }
      else if (key === 'D') { e.preventDefault(); onDecide(item, { decision: 'drop' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const hasNotes = comments.length > 0 || !!draft || asked.length > 0;
  const fromFindings = prev?.bodyType === 'findings';
  // The summary after an interview round you commented on: each comment is on a question's words, which are not here.
  const fromRound = prev?.bodyType === 'questions';
  // An interview's last version, what was decided: its topics stand in the margin.
  const summary = v.bodyType === 'markdown' && item.history.some((h) => h.bodyType === 'questions');
  const after = fromFindings ? 'findings' : fromRound ? 'round' : 'work';

  return (
    <article className={`page review arrive${rail ? ' with-margin' : ''}`}>
      <div className="review-main">
        <h1 ref={titleRef} className="work-title commentable" onClick={() => startComment(whole)} title="Comment on the whole piece">{item.title}</h1>
        {v.note && <p className="note">{v.note}</p>}

        <div ref={bodyRef} data-comments className={`body body-${v.bodyType}`} onMouseMove={onBodyMove} onClick={onBodyClick} onMouseLeave={() => setHot(null)}>
          {v.bodyType === 'markdown' && <Markdown className="prose" text={v.body as string} files={filesBase} topics={summary} />}
          {v.bodyType === 'text' && <div className="prose plain">{v.body as string}</div>}
          {v.bodyType === 'diff' && <Diff text={v.body as string} fresh={freshLines} />}
        </div>

        {listed.length > 0 && (
          <section className="files">
            {listed.map((f) => {
              const src = filesBase + encodeURIComponent(f);
              return /\.(png|jpe?g|gif|webp|svg)$/i.test(f)
                ? <figure key={f}><img src={src} alt={f} /><figcaption className="rec">{f}</figcaption></figure>
                : <a key={f} className="rec file-link" href={src} target="_blank" rel="noreferrer">{f}</a>;
            })}
          </section>
        )}
      </div>

      {hasNotes && (
        <aside ref={notesRef} className="notes" aria-label="Your comments">
          {asked.map((c, k) => {
            const key = `a${k}`;
            const st = stateOf(c);
            const label = stateLabel(st, after);
            const num = fromFindings ? c.id : String(k + 1);
            const about = fromFindings ? c.title ?? c.anchor.quote : c.anchor.kind === 'text' ? c.anchor.quote : null;
            // What a change replaced is a click away. What a comment is about is quoted only where the page cannot show it.
            const replaced = st === 'done' && !fromFindings && !fromRound && !!about;
            const quoted = !replaced && !!about && (fromFindings || fromRound || onCode || lost.has(key));
            const isOpen = open === key;
            const mine = replyOf(c);
            const text = typing[c.id];
            const writing = text !== undefined || !mine;
            const said = text?.trim() || mine?.text;
            return (
              <div
                key={c.id ?? k}
                data-slot={key}
                ref={easeHeight}
                className={`thread is-${st}${isOpen ? ' open' : ''}${hot === key ? ' hot' : ''}${pulse === key ? ' flash' : ''}`}
                role="group"
                aria-label={`Your ${fromFindings ? 'finding' : 'comment'} ${num} on version ${prev!.n}: ${label}`}
                onMouseEnter={() => setHot(key)}
                onMouseLeave={() => setHot(null)}
              >
                {!isOpen ? (
                  <button className="thread-line" aria-expanded="false" onClick={() => (rail ? setOpen(key) : replyIn(key))}>
                    <span className="thread-head">{(rail || fromFindings) && <span className="thread-n">{num}</span>}<span className="asked-state">{label}</span></span>
                    <span className="thread-gist">{said ? `You: ${said}` : c.reply?.text ?? c.text}</span>
                    {!rail && <span className="thread-do">{said ? 'Edit' : 'Reply'}</span>}
                  </button>
                ) : (
                  <>
                    <div className="thread-head">
                      {(rail || fromFindings) && <span className="thread-n">{num}</span>}
                      <span className="asked-state">{label}</span>
                      {c.anchor.file && <span className="rec asked-file">{c.anchor.file}{c.anchor.line ? `:${c.anchor.line}` : ''}</span>}
                      {fromRound && c.title && <span className="asked-file">{c.title}</span>}
                      {!rail && <button className="thread-link thread-close" onClick={() => setOpen(null)}>Close</button>}
                    </div>
                    {c.anchor.kind === 'item' && !fromFindings && <p className="asked-was">On the whole piece</p>}
                    {quoted && <p className="asked-was"><q>{clip(about!)}</q></p>}
                    <dl className="thread-talk">
                      {c.text && <div><dt>You</dt><dd className="thread-you">{c.text}</dd></div>}
                      {(c.reply || replaced) && (
                        <div>
                          <dt>Agent</dt>
                          <dd>
                            {c.reply?.text}{' '}
                            {replaced && <button className="thread-link" aria-expanded={oldShown === key} onClick={() => setOldShown(oldShown === key ? null : key)}>{oldShown === key ? 'Hide old text' : 'Show old text'}</button>}
                            {replaced && oldShown === key && <s className="thread-old">{about}</s>}
                          </dd>
                        </div>
                      )}
                      {mine && !writing && (
                        <div>
                          <dt>You</dt>
                          <dd className="thread-you">
                            <mark>{mine.text}</mark>
                            <span className="thread-acts">
                              <button className="thread-link" onClick={() => { setTyping((t) => ({ ...t, [c.id]: mine.text })); replyIn(key); }}>Edit</button>
                              <button className="thread-link" onClick={() => setComments((cs) => cs.filter((x) => x.id !== mine.id))}>Remove</button>
                            </span>
                          </dd>
                        </div>
                      )}
                    </dl>
                    {writing && (
                      <div className="reply-box">
                        <textarea
                          className="reply-field"
                          rows={1}
                          placeholder="Reply"
                          aria-label={`Reply to ${fromFindings ? 'finding' : 'comment'} ${num}`}
                          value={text ?? ''}
                          onChange={(e) => { const t = e.target.value; if (t || mine) setTyping((x) => ({ ...x, [c.id]: t })); else stopTyping(c.id); }}
                          onKeyDown={(e) => {
                            // As in a note: ⏎ adds it, shift ⏎ starts a new line. Esc leaves the field, and gives up a change to a reply.
                            if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); addReply(c.id); }
                            if (e.key === 'Escape') { if (mine) stopTyping(c.id); e.currentTarget.blur(); }
                          }}
                        />
                        <button className="btn-primary sm" disabled={!text?.trim()} onClick={() => addReply(c.id)}>{mine ? 'Save' : 'Add'}</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
          {rail && !fromFindings && !fromRound && asked.map((c, k) => (
            <button
              key={`m${k}`}
              data-mark={`a${k}`}
              hidden
              className={`asked-mark is-${stateOf(c)}${(hot ?? pulse ?? open) === `a${k}` ? ' hot' : ''}`}
              onClick={() => toCard(`a${k}`)}
              onMouseEnter={() => setHot(`a${k}`)}
              onMouseLeave={() => setHot(null)}
              aria-label={`Comment ${k + 1}: show the reply`}
            >
              {k + 1}
            </button>
          ))}
          {comments.filter((c) => c.id !== draft?.id && !c.replyTo).map((c) => (
            <div
              key={c.id}
              data-slot={c.id}
              className={`note-card mine${active === c.id ? ' active' : ''}`}
              onMouseEnter={() => setActive(c.id)}
              onMouseLeave={() => setActive(null)}
              onClick={(e) => { if (!(e.target as Element).closest('button')) openDraft({ anchor: c.anchor, text: c.text, id: c.id }); }}
            >
              <Where anchor={c.anchor} />
              <p className="note-text">{c.text}</p>
              <button className="btn-quiet sm note-remove" onClick={() => { setComments((cs) => cs.filter((x) => x.id !== c.id)); setActive(null); }}>Remove</button>
            </div>
          ))}
          {/* The note eases to its height as what you write takes another line (easeNote). The room under its block
              and the notes below it follow by themselves: layout() runs on each step of the card's height. */}
          {draft && (
            <div key={draft.id ?? 'new'} ref={easeNote} data-slot="draft" className="note-card composing drop-in">
              <Where anchor={draft.anchor} />
              <textarea
                className="note-field"
                rows={3}
                placeholder="What should change?"
                value={draft.text}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                onKeyDown={(e) => {
                  // ⏎ adds the comment, shift ⏎ starts a new line in it.
                  if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); if (draft.text.trim()) save(); }
                  if (e.key === 'Escape') setDraft(null);
                }}
              />
              <div className="note-actions">
                <button className="btn-quiet sm" onClick={() => setDraft(null)}>Cancel</button>
                <button className="btn-primary sm" onClick={save} disabled={!draft.text.trim()}>{draft.send ? 'Send back' : draft.id ? 'Save' : 'Add'} <span className="key">⏎</span></button>
              </div>
            </div>
          )}
        </aside>
      )}

      {pointed && !picked && !draft && (
        <button
          className="point-mark"
          style={{ left: pointed.x, top: pointed.y - 12 }}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setMarkHot(true)}
          onMouseLeave={() => setMarkHot(false)}
          onClick={() => commentOn(pointed.el)}
          aria-label="Comment on this"
          title="Comment on this (C)"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </button>
      )}

      {picked && !unsaved && (
        <button
          className="pick-btn drop-in"
          style={{ left: Math.min(picked.x, window.innerWidth - 160), top: picked.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => startComment(picked.anchor)}
        >
          {PICK_LABEL}
        </button>
      )}

      <footer className="decide">
        <div className="decide-in">
          <p className="decide-sentence">
            <Reach item={item} />
            {tally.length > 0 && (
              <span className="asked-tally">
                {asked.length === 1 ? 'Your comment' : `Your ${asked.length} ${fromFindings ? 'findings' : 'comments'}`} on {fromRound ? `round ${prev!.n}` : `v${prev!.n}`}:{' '}
                {tally.map((x, i) => (
                  <span key={x.st}>
                    {i > 0 && ', '}
                    <button className={`tally-btn is-${x.st}`} onClick={() => step(x.st, x.keys)} title="Go to the next one">
                      {x.keys.length} {x.st === 'none' ? 'without a reply' : stateLabel(x.st, after).toLowerCase()}
                    </button>
                  </span>
                ))}
                .{' '}
              </span>
            )}
            {comments.length
              ? `${counted(comments)}. Sending back gives the agent exactly ${comments.length === 1 ? 'this' : 'these'}.`
              : onCode
                ? 'Select anything to comment on it, or click the title to comment on the whole piece.'
                : null}
          </p>
          <div className="decide-actions">
            <button className="btn-quiet" onClick={() => onDecide(item, { decision: 'drop' })} title="The agent stops and leaves its changes">Drop <span className="key">⇧D</span></button>
            <button className="btn-ghost" onClick={() => onLater(item)}>Later <span className="key">L</span></button>
            {noted ? (
              <button className="btn-primary" onClick={sendBack}>
                Send back <span className="key">S</span>
              </button>
            ) : (
              <>
                <button className="btn-pill lg" onClick={sendBack}>Send back <span className="key">S</span></button>
                <button className="btn-primary" onClick={approve}>
                  Approve <span className="key">A</span>
                </button>
              </>
            )}
          </div>
        </div>
      </footer>
    </article>
  );
}

function Where({ anchor }: { anchor: Anchor }) {
  if (anchor.kind === 'item') return <p className="note-where">On the whole piece</p>;
  return (
    <p className="note-where">
      {anchor.file && <span className="rec">{anchor.file}{anchor.line ? `:${anchor.line}` : ''} </span>}
      <q>{anchor.quote ? clip(anchor.quote) : ''}</q>
    </p>
  );
}

const focusNote = () => document.querySelector<HTMLTextAreaElement>('.note-field')?.focus({ preventScroll: true });

/** Focus the open note and bring it into view, with the passage it is about above it when both fit: between the
 *  bar at the top and the decision bar at the foot, which both sit over the page. */
function reveal() {
  focusNote();
  const card = document.querySelector<HTMLElement>('.note-card.composing');
  if (!card) return;
  // Where it lands, not where its drop-in starts (8px higher): offsets from the notes, which are not animated.
  const notes = card.offsetParent?.getBoundingClientRect().top ?? 0;
  const box = { top: notes + card.offsetTop, bottom: notes + card.offsetTop + card.offsetHeight };
  const top = (document.querySelector('.bar')?.getBoundingClientRect().bottom ?? 0) + 16;
  const foot = (document.querySelector('.decide')?.getBoundingClientRect().top ?? window.innerHeight) - 16;
  // The passage is the block just above the note; 120px of it is enough to see what the note is on.
  const from = Math.max(box.top - 120, box.bottom - (foot - top));
  const by = box.bottom > foot ? box.bottom - foot : from < top ? from - top : 0;
  if (Math.abs(by) < 2) return;
  window.scrollBy({ top: by, behavior: reduced() ? 'auto' : 'smooth' });
}

/** The lines of a file that a reply changed: in a revision of a diff, the run of new lines nearest the line the
 *  comment was on; after findings, the run of changed lines nearest the finding. */
function changedRows(root: HTMLElement, file: string, line: number | undefined, freshOnly: boolean): Range[] {
  const rows = [...root.querySelectorAll<HTMLElement>('.dl')].filter((r) => r.dataset.file === file && (freshOnly ? r.classList.contains('dl-fresh') : r.matches('.dl-add, .dl-del')));
  const runs: HTMLElement[][] = [];
  for (const r of rows) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1].nextElementSibling === r) last.push(r); else runs.push([r]);
  }
  const lineOf = (r: HTMLElement) => Number(r.dataset.line) || 0;
  const best = runs.sort((x, y) => Math.abs(lineOf(x[0]) - (line ?? 0)) - Math.abs(lineOf(y[0]) - (line ?? 0)))[0] ?? [];
  return best.map((r) => { const g = document.createRange(); g.selectNodeContents(r.querySelector('code') ?? r); return g; });
}

/** A block's own text: a list item without the list nested in it. */
function blockRange(el: HTMLElement): Range {
  const r = document.createRange();
  r.selectNodeContents(el);
  const nested = el.querySelector(':scope > ul, :scope > ol');
  if (nested) r.setEndBefore(nested);
  return r;
}

function byPosition(a: Comment, b: Comment) {
  return (a.anchor.start ?? -1) - (b.anchor.start ?? -1);
}

/** Whether a slot holds one of your comments on the version before (a0, a1, ...), and not a note of your own, whose id is random. */
const isAsked = (key: string) => /^a\d{1,3}$/.test(key);

/** What is ready to send: "1 comment", "2 replies", "1 comment and 2 replies". */
function counted(cs: Comment[]) {
  const replies = cs.filter((c) => c.replyTo).length, notes = cs.length - replies;
  return [notes && `${notes} comment${notes === 1 ? '' : 's'}`, replies && `${replies} ${replies === 1 ? 'reply' : 'replies'}`].filter(Boolean).join(' and ');
}
