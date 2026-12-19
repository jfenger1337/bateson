import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, filesBase as filesOf, pastedBase as pastedOf } from './lib/api';
import { flushSync } from 'react-dom';
import { dur, easeHeight, easeNote, press, reduced, swap } from './lib/motion';
import type { Anchor, Answer, Asked, Comment, Decision, Item, Question, Round, Show } from '@lib/types';
import { Markdown } from './Markdown';
import { Ring } from './Ring';
import { isTyping, onTabbedButton, Reach } from './App';
import { ArrowRight, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { toast } from 'sonner';
import { keptKey, useKept, useKeptRef } from './lib/kept';
import { usePageHeight } from './lib/fit';
import { keyOf } from './lib/keys';
import { anchorFrom, clip, rangeAt } from './lib/anchors';
import { stateLabel, stateOf } from './lib/asked';

// One question at a time. Choosing moves you on; the recommendation is preselected (dashed) until you touch it.

// `images`: screenshots pasted or dropped into your own answer, by the name the server saved them under.
interface Draft { choice: number | null; other: string; images?: string[]; writing: boolean; touched: boolean }

const pics = (d: Draft) => d.images ?? [];
const said = (d: Draft) => d.other.trim().length > 0 || pics(d).length > 0;

// The next question comes once your pick is seen to land: the dot is in its place halfway through its settle
// (--dur-spring, 320ms), and the rest of the spring is not worth the wait on every answer.
const ADVANCE_MS = 160;
// How long the dots stay warm after the pointer leaves one: within it, the next dot's answer shows at once (app.css).
const WARM_MS = 400;
// How long the pointer rests on an option before its sound plays: crossing the list on the way somewhere stays silent.
const REST_MS = 150;

export function Interview({ item, panel, onDecide, onLater }: { item: Item; panel: boolean; onDecide: (i: Item, d: Decision) => void; onLater: (i: Item) => void }) {
  const round = item.version.body as Round;
  const qs = round.questions ?? [];
  // The rounds you already answered in this interview, for the dots.
  const past = useMemo(() => item.history
    .filter((h) => h.bodyType === 'questions' && h.body?.questions?.length && h.decision?.answers)
    .map((h) => ({ n: h.n, questions: h.body!.questions, answers: h.decision!.answers! })), [item.history]);
  const kk = keptKey(item);
  const [drafts, setDrafts] = useKept<Record<string, Draft>>(`${kk}:drafts`, () =>
    Object.fromEntries(qs.map((q) => [q.id, { choice: q.recommended ?? null, other: '', writing: false, touched: false }])),
  );
  const [kept, setAt] = useKept(`${kk}:at`, () => 0);
  // The questions you moved on from: a recommendation you went past counts as given, one you never reached does not.
  const [passed, setPassed] = useKept<string[]>(`${kk}:passed`, () => []);
  // Kept from before the answers screen went, a place past the last question means the last one.
  const at = Math.min(kept, Math.max(0, qs.length - 1));
  const [dir, setDir] = useState<'fwd' | 'back'>('fwd');
  // The option under the pointer or the focus: the preview shows what it would look like.
  const [peek, setPeek] = useState<string | null>(null);
  const [replay, setReplay] = useState(0);
  // A picture opened large, over everything, until a click or a key puts it back.
  const [zoom, setZoomNow] = useState<string | null>(null);
  const setZoom = (src: string | null) => swap('zoom', () => flushSync(() => setZoomNow(src)));
  const otherRef = useRef<HTMLTextAreaElement | null>(null);
  const advanceTimer = useRef<number | undefined>(undefined);

  // Comments on a question's own words: select a passage that is wrong, out of date or missing something, and say
  // so. They never hold up an answer. They go with the round, and the agent asks again any question they undermine.
  // `noting` is the comment being written (`id`: one reopened to edit), kept like the answers.
  const [notes, setNotes] = useKept<Comment[]>(`${kk}:notes`, () => []);
  const [noting, setNoting] = useKept<{ anchor: Anchor; text: string; id?: string } | null>(`${kk}:noting`, () => null);
  // A selection in the question's words: the Comment button over it.
  const [picked, setPicked] = useState<{ anchor: Anchor; x: number; y: number } | null>(null);
  // The comment under the pointer: its passage lights up.
  const [hotNote, setHotNote] = useState<string | null>(null);
  const saidRef = useRef<HTMLDivElement | null>(null);
  // Your comments on the round before, each with the agent's reply in this one: one line each above every question
  // of the round, opened with a click.
  const replied = item.previous?.bodyType === 'questions' ? item.previous : null;
  const [opened, setOpened] = useState<Set<number>>(() => new Set());

  const answered = (id: string) => {
    const d = drafts[id];
    return d.writing ? said(d) : d.choice != null;
  };
  const ready = qs.every((q) => answered(q.id));
  // What Send now sends: an answer you touched, or a recommendation you saw and went past.
  const given = (id: string) => answered(id) && (drafts[id].touched || passed.includes(id));
  const givenCount = qs.filter((x) => given(x.id)).length;
  // Send now is offered once something is given and something is not: with everything given, Send does it.
  const early = givenCount > 0 && givenCount < qs.length;
  const last = at === qs.length - 1;
  const q = qs[at] as (typeof qs)[number] | undefined;
  const d = q ? drafts[q.id] : null;

  const filesBase = filesOf(item, item.version.n);
  const pastedBase = pastedOf(item, item.version.n);

  // Screenshots on their way to the server: until they arrive, the answer cannot be sent without them.
  const [adding, setAdding] = useState(0);
  const addingRef = useRef(0);
  addingRef.current = adding;

  // Sounds are heard, not shown: an option's sound plays when the pointer rests on it or you press its letter, and
  // the panel keeps only what can be looked at. The rest starts on pointer movement, never on the page appearing
  // under a still pointer, so opening a question is always silent.
  const sound = useSound();
  // Options with something to see or hear are compared by letter, so a letter does not move on: ⏎ does. Pointing
  // already showed the option, so a click picks it and moves on, as it does everywhere else.
  const compared = !!q?.options.some((o) => o.show?.some((s) => panel || isSound(s)));
  const rest = useRef<{ oi: number; timer: number } | null>(null);
  const hear = (oi: number) => {
    const s = q?.options[oi]?.show?.find(isSound);
    if (q && s) sound.play(`${q.id}:${oi}`, filesBase + encodeURIComponent(s.audio));
  };
  const restOn = (oi: number) => {
    if (rest.current?.oi === oi || !q?.options[oi]?.show?.some(isSound)) return;
    clearTimeout(rest.current?.timer);
    rest.current = { oi, timer: window.setTimeout(() => hear(oi), REST_MS) };
  };
  const restOff = (oi: number) => {
    if (rest.current?.oi !== oi) return;
    clearTimeout(rest.current.timer);
    rest.current = null;
  };
  useEffect(() => () => { clearTimeout(rest.current?.timer); rest.current = null; }, [q?.id]);
  // A recording's sound, once turned on, stays on while you compare this question's options.
  const [videoSound, setVideoSound] = useState(false);
  useEffect(() => setVideoSound(false), [q?.id]);

  const set = (id: string, patch: Partial<Draft>) => setDrafts((ds) => ({ ...ds, [id]: { ...ds[id], ...patch, touched: true } }));

  // A question marked `opens` decides later ones: its answer goes to the agent as you move past it, so the
  // agent can draft the follow-ups while you answer the rest.
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  // Kept across a reload too, so an early answer already sent is not sent again.
  const { ref: reported, save: saveReported } = useKeptRef<Record<string, string>>(`${kk}:reported`, () => ({}));
  const reportEarly = (qi: number) => {
    const x = qs[qi];
    if (!x?.opens) return;
    const a = answerOf(x, draftsRef.current[x.id]);
    if (a.choice == null && !a.other) return;
    const key = JSON.stringify(a);
    if (reported.current[x.id] === key) return;
    reported.current[x.id] = key;
    saveReported();
    api(`/api/items/${item.id}/early`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ n: item.version.n, answer: a }),
    }).catch(() => {});
  };

  // `from`: how far a swipe had carried the question already, so it leaves from where the fingers left it.
  // `swiped`: only then does it slide; after a key or a click it fades in place (app.css, "Swaps").
  const go = (i: number, from = 0, swiped = false) => {
    clearTimeout(advanceTimer.current);
    const n = Math.max(0, Math.min(qs.length - 1, i));
    if (n === at) return;
    const root = document.documentElement.style;
    root.setProperty('--q-dir', n > at ? '1' : '-1');
    root.setProperty('--q-from', `${from}px`);
    root.setProperty('--q-slide', swiped ? '1' : '0');
    swap('question', () => flushSync(() => {
      settleNote();
      setPicked(null);
      if (n > at) {
        reportEarly(at);
        const id = qs[at]?.id;
        if (id) setPassed((p) => (p.includes(id) ? p : [...p, id]));
      }
      setDir(n > at ? 'fwd' : 'back');
      setAt(n);
      window.scrollTo({ top: 0 });
    }));
  };

  const choose = (oi: number, clicked = false) => {
    if (!q) return;
    // Picking the option you picked takes it back. The recommendation, set for you, is only confirmed.
    const d = drafts[q.id];
    if (d.touched && !d.writing && d.choice === oi) { clearTimeout(advanceTimer.current); set(q.id, { choice: null }); return; }
    set(q.id, { choice: oi, writing: false });
    // Picked with its key: the option gives as it would under the pointer, so the key is seen to land.
    if (!clicked) { const el = document.querySelector(`.interview .opt[data-oi="${oi}"]`); el?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); press(el); }
    if (!last && (clicked || !compared)) {
      clearTimeout(advanceTimer.current);
      advanceTimer.current = window.setTimeout(() => go(at + 1), ADVANCE_MS);
    }
  };

  // `typed`: the key that started it, when you began writing without choosing Write your own first.
  const write = (typed = '') => {
    if (!q) return;
    clearTimeout(advanceTimer.current);
    const id = q.id;
    setDrafts((ds) => ({ ...ds, [id]: { ...ds[id], writing: true, choice: null, other: ds[id].other + typed, touched: true } }));
    window.setTimeout(() => {
      const f = otherRef.current;
      if (!f) return;
      f.focus();
      f.setSelectionRange(f.value.length, f.value.length);
    }, 0);
  };

  // A screenshot pasted or dropped: it makes your own answer the answer, and is saved at once, so the answer
  // only names it. Each lands on the question you were on when you pasted it.
  const attach = (files: File[]) => {
    if (!q) return;
    const id = q.id;
    const images = files.filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
    if (!images.length) { if (files.length) toast('Only a picture (png, jpg, gif, webp) can go in your answer.'); return; }
    const was = drafts[id];
    write();
    for (const f of images) {
      setAdding((k) => k + 1);
      base64(f)
        .then((data) => api(`/api/items/${item.id}/pasted`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ n: item.version.n, type: f.type, data }),
        }))
        .then(async (res) => {
          const out = await res.json().catch(() => ({})) as { name?: string; error?: string };
          if (!res.ok || !out.name) throw new Error(out.error || 'The screenshot did not reach bateson.');
          const name = out.name;
          setDrafts((ds) => ({ ...ds, [id]: { ...ds[id], writing: true, choice: null, touched: true, images: [...pics(ds[id]), name] } }));
        })
        .catch((e: Error) => {
          toast(e.message || 'The screenshot did not reach bateson.');
          // Nothing came of it: with no words and no picture in your own answer, the option you had picked stands again.
          setDrafts((ds) => (ds[id].writing && !ds[id].other.trim() && !pics(ds[id]).length ? { ...ds, [id]: { ...ds[id], writing: was.writing, choice: was.choice } } : ds));
        })
        .finally(() => setAdding((k) => k - 1));
    }
  };
  const unattach = (name: string) => {
    if (!q) return;
    set(q.id, { images: pics(drafts[q.id]).filter((x) => x !== name) });
  };

  // ⌘V with a screenshot on the clipboard, anywhere on the question, puts it in your own answer. Text pasted into
  // a field is left to the field.
  const attachRef = useRef(attach);
  attachRef.current = attach;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.some((f) => f.type.startsWith('image/'))) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || (t.tagName === 'TEXTAREA' && !t.classList.contains('own-field')))) return;
      // Text copied from Word or a spreadsheet comes with a picture of itself: in your answer's field it is the text you meant.
      if (t?.tagName === 'TEXTAREA' && e.clipboardData?.getData('text/plain')) return;
      e.preventDefault();
      attachRef.current(files);
    };
    // A picture dragged onto the window goes in too, instead of the window opening it and leaving bateson.
    const onOver = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      attachRef.current([...e.dataTransfer.files]);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => { window.removeEventListener('paste', onPaste); window.removeEventListener('dragover', onOver); window.removeEventListener('drop', onDrop); };
  }, []);

  const send = () => {
    if (addingRef.current) return;
    if (!ready) { go(qs.findIndex((x) => !answered(x.id))); return; }
    const answers: Answer[] = qs.map((x) => answerOf(x, drafts[x.id]));
    onDecide(item, { decision: 'answer', answers, ...withComments() });
  };

  // Send the answers given so far, not the round: the rest go back to the agent as unanswered, and the next round
  // takes what you said into account. It does not end the interview.
  const sendNow = () => {
    if (addingRef.current) return;
    clearTimeout(advanceTimer.current);
    const answers: Answer[] = qs.filter((x) => given(x.id)).map((x) => answerOf(x, drafts[x.id]));
    if (!answers.length) return;
    onDecide(item, { decision: 'answer', answers, ...withComments() });
  };

  // The comments as they go with the answers: one still being written counts, so sending never leaves it behind.
  // It is added as well, so an Undo brings the round back with it on.
  const allNotes = (): Comment[] => {
    const text = noting?.text.trim();
    if (!noting || !text) return notes;
    if (noting.id && notes.some((c) => c.id === noting.id)) return notes.map((c) => (c.id === noting.id ? { ...c, text } : c));
    // In the order of the round: by question, then where in its words.
    const place = (c: Comment) => qs.findIndex((x) => x.id === c.anchor.question);
    return [...notes, { id: Math.random().toString(36).slice(2, 9), anchor: noting.anchor, text }]
      .sort((a, b) => place(a) - place(b) || (a.anchor.start ?? -1) - (b.anchor.start ?? -1));
  };
  const withComments = () => {
    const all = allNotes();
    if (noting) { setNotes(all); setNoting(null); }
    return all.length ? { comments: all } : {};
  };
  const settleNote = () => {
    if (!noting) return;
    setNotes(allNotes());
    setNoting(null);
  };

  // A passage of the question's words, as the anchor of a comment; null when the range is not in them.
  const anchorOf = (range: Range): Anchor | null => {
    const root = saidRef.current;
    if (!q || !root || !root.contains(range.startContainer)) return null;
    if (!root.contains(range.endContainer)) range.setEnd(root, root.childNodes.length);
    const a = anchorFrom(root, range, range.toString());
    return a.quote?.trim() ? { ...a, question: q.id } : null;
  };
  // A comment with words in it not yet added is never replaced by another: a new one takes you back to it.
  const startNote = (anchor: Anchor) => {
    clearTimeout(advanceTimer.current);
    setPicked(null);
    if (noting?.text.trim() && !(noting.id && notes.find((c) => c.id === noting.id)?.text === noting.text.trim())) {
      document.querySelector<HTMLTextAreaElement>('.iv-notes .note-field')?.focus();
      return;
    }
    setNoting({ anchor, text: '' });
  };
  const saveNote = () => {
    settleNote();
    window.getSelection()?.removeAllRanges();
  };


  // Enter: accept what is chosen here and go on; on the last question, send.
  const next = () => {
    if (!q || !answered(q.id)) return;
    if (last) send(); else go(at + 1);
  };

  useEffect(() => () => clearTimeout(advanceTimer.current), []);

  // A selection in the question's words offers a comment, just above it.
  const anchorRef = useRef(anchorOf);
  anchorRef.current = anchorOf;
  const startRef = useRef(startNote);
  startRef.current = startNote;
  useEffect(() => {
    const onUp = () => {
      window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { setPicked(null); return; }
        const range = sel.getRangeAt(0).cloneRange();
        const anchor = anchorRef.current(range);
        if (!anchor) { setPicked(null); return; }
        const first = range.getClientRects()[0] ?? range.getBoundingClientRect();
        setPicked({ anchor, x: first.left, y: Math.max(60, first.top - 38) });
      }, 0);
    };
    // Comment, from the right-click menu (Menu.tsx), on the selection as it was when the menu opened.
    const onComment = (e: Event) => {
      const anchor = anchorRef.current((e as CustomEvent<Range>).detail);
      if (anchor) startRef.current(anchor);
    };
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keyup', onUp);
    window.addEventListener('qr-comment', onComment);
    return () => { document.removeEventListener('mouseup', onUp); document.removeEventListener('keyup', onUp); window.removeEventListener('qr-comment', onComment); };
  }, []);

  // The highlighter on each commented passage of the question on screen; a stronger one on the comment you point
  // at or are writing.
  useLayoutEffect(() => {
    const root = saidRef.current;
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!root || !reg || !H) return;
    const ranges = (list: Anchor[]) => list.filter((a) => a.question === q?.id).map((a) => rangeAt(root, a)).filter((r): r is Range => !!r);
    reg.set('qr-note', new H(...ranges(notes.filter((c) => c.id !== hotNote && c.id !== noting?.id).map((c) => c.anchor))));
    reg.set('qr-note-active', new H(...ranges([...notes.filter((c) => c.id === hotNote).map((c) => c.anchor), ...(noting ? [noting.anchor] : [])])));
    return () => { reg.delete('qr-note'); reg.delete('qr-note-active'); };
  }, [notes, noting, hotNote, q?.id]);

  // Two-finger swipe on a trackpad: left for the next question, right for the one before. The question follows
  // the fingers a little, and one swipe moves one question however long the gesture runs on.
  // Leaving a dot warms the row for a moment; reaching the next one within it keeps it warm.
  const cooling = useRef<number | undefined>(undefined);
  const warmDots = (e: React.PointerEvent<HTMLElement>) => {
    if (!(e.target as Element).closest('.iv-step')) return;
    const row = e.currentTarget;
    clearTimeout(cooling.current);
    if (e.type !== 'pointerout') return;
    row.classList.add('warm');
    cooling.current = window.setTimeout(() => row.classList.remove('warm'), WARM_MS);
  };
  useEffect(() => () => clearTimeout(cooling.current), []);

  const step = useRef((by: number, from = 0, swiped = false) => go(at + by, from, swiped));
  step.current = (by: number, from = 0, swiped = false) => go(at + by, from, swiped);
  const qRef = useRef<HTMLElement | null>(null);

  // The question's height, for the drop above it (app.css).
  const pageRef = usePageHeight<HTMLElement>();

  useEffect(() => {
    let acc = 0;
    let fired = false;
    let idle: number | undefined;
    // A swipe let go short of the next question: the question eases back to where it was.
    const settle = () => {
      const el = qRef.current;
      if (el && !fired && el.style.transform) {
        el.style.transition = reduced() ? 'none' : 'transform var(--dur-settle) var(--ease-out)';
        el.style.transform = 'translateX(0)';
        window.setTimeout(() => { if (el.style.transform === 'translateX(0)') { el.style.transition = ''; el.style.transform = ''; } }, dur('--dur-settle', 200) + 20);
      }
      acc = 0;
      fired = false;
    };
    // A sideways scroll over something that scrolls sideways itself (a long line of code, an answer being typed)
    // is that thing's, not a turn to the next question.
    const scrollsSideways = (t: EventTarget | null) => {
      for (let el = t instanceof Element ? t : null; el && el !== document.body; el = el.parentElement) {
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return true;
        const o = getComputedStyle(el).overflowX;
        if ((o === 'auto' || o === 'scroll') && el.scrollWidth > el.clientWidth) return true;
      }
      return false;
    };
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || scrollsSideways(e.target)) return;
      e.preventDefault();
      clearTimeout(idle);
      idle = window.setTimeout(settle, 180);
      if (fired) return;
      acc += e.deltaX;
      if (qRef.current) {
        qRef.current.style.transition = 'none';
        qRef.current.style.transform = `translateX(${Math.max(-40, Math.min(40, -acc * 0.25))}px)`;
      }
      if (Math.abs(acc) > 90) {
        fired = true;
        const from = Math.max(-40, Math.min(40, -acc * 0.25));
        if (qRef.current) { qRef.current.style.transition = ''; qRef.current.style.transform = ''; }
        step.current(acc > 0 ? 1 : -1, from, true);
      }
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => { window.removeEventListener('wheel', onWheel); clearTimeout(idle); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (zoom) { e.preventDefault(); setZoom(null); return; }
      // ⏎ held down goes on once: its repeats would walk every question, send the round and start on the next one.
      if (e.repeat && e.key === 'Enter') { if (!isTyping(e) || e.metaKey || e.ctrlKey) e.preventDefault(); return; }
      // A letter held down picks once, as in Review and Findings: its repeats would land on the next question and
      // answer it unread. The arrows may repeat, to walk the questions.
      if (e.repeat && !isTyping(e) && !['ArrowRight', 'ArrowLeft'].includes(e.key)) { e.preventDefault(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); if (isTyping(e)) { (e.target as HTMLElement).blur(); next(); } else next(); return; }
      if (isTyping(e)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // ⏎ on a button reached with Tab presses that button. After a click the button keeps the focus without showing
      // it, and ⏎ goes on as everywhere else.
      if (e.key === 'Enter' && onTabbedButton(e)) return;
      const key = keyOf(e);
      if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); if (early) sendNow(); }
      else if (e.key === 'Enter') { e.preventDefault(); next(); }
      // The arrows only, as in findings: a letter there is a mark (K keeps), so here it is never a way to move.
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
      // L is Later on every kind of item. Your answers so far are kept for when the interview comes round again.
      else if (key === 'l' || key === 'L') { e.preventDefault(); clearTimeout(advanceTimer.current); onLater(item); }
      else if (LETTERS.includes(key) && q?.options[LETTERS.indexOf(key)]) { e.preventDefault(); choose(LETTERS.indexOf(key)); hear(LETTERS.indexOf(key)); }
      else if (key === 'w') { e.preventDefault(); write(); }
      // Any other character starts your own answer with it, so ending the interview has no key: a capital D
      // would end it mid-sentence.
      else if (e.key.length === 1 && e.key !== ' ') { e.preventDefault(); write(e.key); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });


  if (!q || !d) return null;
  const open = qs.find((x) => x.id !== q.id && !answered(x.id));
  // What this question is about, when the agent sent it along: shown beside the question, which moves to the left.
  // An option with its own picture takes the panel while it is pointed at or chosen.
  // With the panel off in Settings (`preview`), nothing is looked at: every question is centred, and sounds still play.
  const look = (shows?: Show[]) => (panel ? seen(shows) : null);
  const optShows = q ? q.options.map((o) => look(o.show)) : [];
  const peeked = q && peek?.startsWith(`${q.id}:`) ? Number(peek.slice(q.id.length + 1)) : null;
  const active = [peeked, d && !d.writing ? d.choice : null, optShows.findIndex(Boolean)].find((i) => i != null && i >= 0 && optShows[i]) ?? null;
  // Pictures attached to the round as a whole (--attach) stand in where a question has nothing of its own.
  const attached: Show[] = !panel ? [] : item.version.files.filter((f) => /\.(png|jpe?g|gif|webp|svg|mp4|webm|mov|m4v)$/i.test(f) && !/^show\d+-/.test(f))
    .map((f) => (/\.(mp4|webm|mov|m4v)$/i.test(f) ? { video: f } : { image: f }));
  const preview = !q ? null : active != null ? optShows[active] : look(q.show) ?? (attached.length ? attached : null);
  const qSound = q.show?.find(isSound);
  const qSoundKey = `${q.id}:q`;
  // A live page starts again each time it is shown, so pointing at an option plays that option from the start.
  const live = !!preview?.some((p) => 'url' in p);
  const here = notes.filter((c) => c.anchor.question === q.id);
  const noteHere = !!noting && noting.anchor.question === q.id;
  const noteCount = notes.length + (noting?.text.trim() && !noting.id ? 1 : 0);
  const notesOn = (id: string) => notes.filter((c) => c.anchor.question === id).length;
  // A question with something to look at has the panel beside it; one with nothing keeps the normal layout.

  return (
    <article ref={pageRef} className={`page interview asks arrive hue-${item.hue}${preview ? ' with-preview' : ''}`}>
      <div className="iv-main">
        {/* The dots sit just above the question, where you are reading: how far through the round you are, at a glance.
            The interview's name rides on the same line, quiet, so what it is about is where you look too. */}
        <div className="iv-head">
        {(qs.length > 1 || past.length > 0) && (
          <nav className="iv-steps" aria-label="Questions" onPointerOver={warmDots} onPointerOut={warmDots}>
            {/* The earlier rounds, all in one dot a little apart from this round's: pointing at it lists what you
                answered, the latest round first. */}
            {past.length > 0 && (
              <span className="iv-round">
                <span className="iv-step past earlier" aria-label={`${past.reduce((n, r) => n + r.questions.length, 0)} answers from earlier rounds`}>
                  <Ring kind="dot" size={12} />
                  <span className="iv-step-tip" aria-hidden>
                    {[...past].reverse().flatMap((r) => r.questions.map((x) => (
                      <span key={`${r.n}:${x.id}`} className="iv-step-pair">
                        <span className="iv-step-q">{x.title}</span>
                        <span className="iv-step-a">{pastAnswer(x, r.answers.find((a) => a.id === x.id))}</span>
                      </span>
                    )))}
                  </span>
                </span>
              </span>
            )}
            <span className="iv-round">
            {qs.map((x, i) => {
              const answer = shownAnswer(x, drafts[x.id]);
              return (
                <button
                  key={x.id}
                  className={`iv-step${i === at ? ' here' : ''}`}
                  onClick={() => go(i)}
                  aria-current={i === at ? 'step' : undefined}
                  aria-label={`${x.title} ${answer || 'Not answered'}`}
                >
                  <Ring kind={i !== at && answered(x.id) && drafts[x.id].touched ? 'dot' : i !== at && answered(x.id) ? 'dashed' : 'open'} size={12} />
                  {/* Pointing at a dot shows that question and your answer, so you can check one without leaving this one. */}
                  <span className="iv-step-tip" aria-hidden>
                    <span className="iv-step-q">{x.title}</span>
                    <span className={`iv-step-a${answer ? '' : ' none'}`}>{answer || 'Not answered'}</span>
                    {notesOn(x.id) > 0 && <span className="iv-step-n">{notesOn(x.id) === 1 ? 'Your comment on it' : `Your ${notesOn(x.id)} comments on it`}</span>}
                  </span>
                </button>
              );
            })}
            </span>
            {/* The dots say where you are by shape; this says it in words. */}
            {qs.length > 1 && <span className="iv-count">{at + 1} of {qs.length}</span>}
          </nav>
        )}
          <span className="iv-name" title={item.title}>{item.title}</span>
        </div>
      {(
      <section key={q.id} ref={qRef} className={`iv-q iv-${dir}`}>
        <div className="iv-text">
        {replied && <Replies asked={replied.comments} round={replied.n} opened={opened} onToggle={(k) => setOpened((o) => { const n = new Set(o); if (!n.delete(k)) n.add(k); return n; })} />}
        {/* The question's words: select any of them to comment (data-comments lets the right-click menu offer it). */}
        <div ref={saidRef} className="iv-said" data-comments>
        <h1 className="iv-title">{q.title}</h1>
        {q.body && <Markdown className="prose q-body" text={q.body} />}
        </div>
        {qSound && (
          <button
            className="btn-pill iv-sound"
            onClick={() => (sound.on === qSoundKey ? sound.stop() : sound.play(qSoundKey, filesBase + encodeURIComponent(qSound.audio)))}
          >
            {sound.on === qSoundKey ? <><Pause size={14} /> Stop</> : <><Play size={14} /> Play</>}
          </button>
        )}
        {(here.length > 0 || noteHere) && (
          <div className="iv-notes" aria-label="Your comments on this question">
            {here.filter((c) => c.id !== noting?.id).map((c) => (
              <div
                key={c.id}
                className={`note-card mine${hotNote === c.id ? ' active' : ''}`}
                onMouseEnter={() => setHotNote(c.id)}
                onMouseLeave={() => setHotNote(null)}
                onClick={(e) => { if (!(e.target as Element).closest('button')) { settleNote(); setNoting({ anchor: c.anchor, text: c.text, id: c.id }); } }}
              >
                <p className="note-where"><q>{clip(c.anchor.quote ?? '')}</q></p>
                <p className="note-text">{c.text}</p>
                <button className="btn-quiet sm note-remove" onClick={() => { setNotes((cs) => cs.filter((x) => x.id !== c.id)); setHotNote(null); }}>Remove</button>
              </div>
            ))}
            {noteHere && noting && (
              <div key={noting.id ?? 'new'} ref={easeNote} className="note-card composing drop-in">
                <p className="note-where"><q>{clip(noting.anchor.quote ?? '')}</q></p>
                <textarea
                  className="note-field"
                  rows={2}
                  autoFocus
                  placeholder="What is wrong or missing here?"
                  value={noting.text}
                  onChange={(e) => setNoting({ ...noting, text: e.target.value })}
                  onKeyDown={(e) => {
                    // ⏎ adds the comment, shift ⏎ starts a new line in it.
                    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); if (noting.text.trim()) saveNote(); }
                    if (e.key === 'Escape') { e.stopPropagation(); setNoting(null); }
                  }}
                />
                <div className="note-actions">
                  <button className="btn-quiet sm" onClick={() => setNoting(null)}>Cancel</button>
                  <button className="btn-primary sm" onClick={saveNote} disabled={!noting.text.trim()}>{noting.id ? 'Save' : 'Add'} <span className="key">⏎</span></button>
                </div>
              </div>
            )}
          </div>
        )}
        </div>
        <div className="options" role="radiogroup" aria-label={q.title}>
          {q.options.map((o, oi) => {
            const chosen = !d.writing && d.choice === oi;
            return (
              <button
                key={oi}
                role="radio"
                data-oi={oi}
                aria-checked={chosen}
                className={`opt${chosen ? ' chosen' : ''}${chosen && !d.touched ? ' assumed' : ''}`}
                onClick={() => choose(oi, true)}
                onMouseEnter={() => setPeek(`${q.id}:${oi}`)}
                onPointerMove={() => restOn(oi)}
                onMouseLeave={() => { setPeek(null); restOff(oi); }}
                onFocus={() => setPeek(`${q.id}:${oi}`)}
                onBlur={() => setPeek(null)}
              >
                <span className="opt-ring"><Ring kind={chosen ? (d.touched ? 'dot' : 'dashed') : 'open'} size={20} letter={LETTERS[oi]?.toUpperCase()} /></span>
                <span className="opt-text">
                  {q.recommended === oi && <span className="opt-rec">Recommended</span>}
                  <span className="opt-label">
                    <span className="opt-name">
                      <span>{o.label}</span>
                      {sound.on === `${q.id}:${oi}` && <Volume2 className="opt-sounding" size={15} aria-label="Playing" />}
                    </span>
                  </span>
                  {o.description && <span className="opt-desc">{o.description}</span>}
                  {q.recommended === oi && q.recommendation && (
                    <span className="opt-why">
                      <ArrowRight className="opt-why-arrow" size={16} aria-label="Why" />
                      <Markdown className="prose" text={q.recommendation} />
                    </span>
                  )}
                </span>
              </button>
            );
          })}
          {/* What you wrote stays on screen when you pick an option instead, and on every question you come back
              to: pointing into it makes it your answer again. */}
          <div
            ref={easeHeight}
            className={`opt own${d.writing ? ' chosen' : said(d) ? ' kept' : ''}`}
            onClick={() => { if (!d.writing && said(d)) otherRef.current?.focus(); }}
          >
            {d.writing || said(d) ? (
              <>
                <span className="opt-ring"><Ring kind={d.writing && said(d) ? 'dot' : 'open'} size={20} letter={d.writing ? undefined : 'W'} /></span>
                <div className="own-body">
                <textarea
                  ref={otherRef}
                  className="own-field"
                  rows={2}
                  placeholder="Your answer, or paste a screenshot"
                  value={d.other}
                  onFocus={() => {
                    if (d.writing) return;
                    clearTimeout(advanceTimer.current);
                    set(q.id, { writing: true, choice: null });
                  }}
                  onChange={(e) => set(q.id, { other: e.target.value })}
                  onKeyDown={(e) => {
                    // ⏎ settles the answer and moves on; ⇧⏎ is a new line.
                    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (said(d) && !adding) { e.currentTarget.blur(); next(); }
                    }
                  }}
                />
                {(pics(d).length > 0 || adding > 0) && (
                  <div className="own-pics">
                    {pics(d).map((name) => (
                      <span key={name} className="own-pic">
                        <img src={pastedBase + name} alt="Your screenshot" title="Click to see it large" onClick={(e) => { e.stopPropagation(); setZoom(pastedBase + name); }} />
                        <button className="own-pic-x" onClick={(e) => { e.stopPropagation(); unattach(name); }} aria-label="Take the screenshot out" title="Take it out"><X size={12} /></button>
                      </span>
                    ))}
                    {adding > 0 && <span className="own-pic adding" aria-label="Adding a screenshot" />}
                  </div>
                )}
                </div>
              </>
            ) : (
              <button className="own-open" onClick={() => write()}>
                <span className="opt-ring"><Ring kind="open" size={20} letter="W" /></span>
                <span className="opt-label muted">Write your own</span>
              </button>
            )}
          </div>
        </div>
      </section>
      )}
      {/* The round's questions again, out of sight, for the height of the tallest (lib/fit.ts): every title of the
          round then starts on the same line. Only where the drop applies: a question on its own, in a round of more. */}
      {!preview && qs.length > 1 && (
        <div className="iv-measure" aria-hidden inert>
          {qs.map((x) => <Unanswered key={x.id} q={x} replied={replied && <Replies asked={replied.comments} round={replied.n} opened={opened} />} />)}
        </div>
      )}
      </div>

      {preview && q && (
        <aside className={`iv-preview${preview.every((p) => 'text' in p || 'markdown' in p || 'html' in p) ? ' fit' : ''}`} aria-label="What this is about">
          <Stage key={`${q.id}:${active}`} shows={preview} base={filesBase} replay={replay} onZoom={setZoom} sound={videoSound} onSound={setVideoSound} />
          {(active != null || live) && (
            <p className="iv-preview-cap">
              {active != null && q.options[active].label}
              {live && <button className="btn-quiet" onClick={() => setReplay((n) => n + 1)}>Replay</button>}
            </p>
          )}
        </aside>
      )}

      {zoom && (
        <div className="zoomed" role="dialog" aria-label="Picture, full size" onClick={() => setZoom(null)}>
          <img src={zoom} alt="" />
        </div>
      )}

      {picked && !noting && (
        <button
          className="pick-btn drop-in"
          style={{ left: Math.min(picked.x, window.innerWidth - 140), top: picked.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => startNote(picked.anchor)}
          title="Say what is wrong or missing. It goes with your answers, and does not stop you answering."
        >
          Comment
        </button>
      )}

      <footer className="decide">
        <div className="decide-in">
          <p className="decide-sentence">
            <Reach item={item} />
            {adding ? 'Adding your screenshot…' : !answered(q.id) ? 'Pick one, or write your own, to go on.' : noteCount > 0 ? `${noteCount === 1 ? 'Your comment goes' : `Your ${noteCount} comments go`} with the answers.` : ''}
          </p>
          <div className="decide-actions">
            <button className="btn-quiet" onClick={() => onDecide(item, { decision: 'drop' })} title="Stop this interview and send nothing">End interview</button>
            <button className="btn-ghost" onClick={() => { clearTimeout(advanceTimer.current); onLater(item); }}>Later <span className="key">L</span></button>
            {early && (
              <button className="btn-pill lg" onClick={sendNow} title="Send the answers you gave so far. The interview goes on: the agent asks again what is still open, in light of them.">
                Send {givenCount} now <span className="key">⇧⏎</span>
              </button>
            )}
            {at > 0 && <button className="btn-pill lg" onClick={() => go(at - 1)}>Back <span className="key">←</span></button>}
            {last ? (
              // The last question sends the round. If an earlier one is still open, sending takes you to it instead:
              // the bar does not spell it out, the question itself is where you answer it.
              <button className="btn-primary" onClick={send} aria-disabled={!open && !answered(q.id)}>
                {qs.length === 1 ? 'Send answer' : `Send ${qs.length} answers`} <span className="key">⏎</span>
              </button>
            ) : (
              <button className="btn-primary" onClick={next} aria-disabled={!q || !answered(q.id)}>
                Next <span className="key">⏎</span>
              </button>
            )}
          </div>
        </div>
      </footer>
    </article>
  );
}

// Your answer as the dots show it: the letter and label you picked, or what you wrote.
/** A question as it first shows, before it is answered, drawn only to be measured (.iv-measure): the same parts and
 *  classes as the question on screen, without what reacts to you. */
function Unanswered({ q, replied }: { q: Question; replied: React.ReactNode }) {
  return (
    <section className="iv-q">
      <div className="iv-text">
        {replied}
        <h1 className="iv-title">{q.title}</h1>
        {q.body && <Markdown className="prose q-body" text={q.body} />}
        {q.show?.some(isSound) && <span className="btn-pill iv-sound"><Play size={14} /> Play</span>}
      </div>
      <div className="options">
        {q.options.map((o, oi) => (
          <div key={oi} className="opt">
            <span className="opt-ring"><Ring kind="open" size={20} letter={LETTERS[oi]?.toUpperCase()} /></span>
            <span className="opt-text">
              {q.recommended === oi && <span className="opt-rec">Recommended</span>}
              <span className="opt-label">
                <span className="opt-name">
                  <span>{o.label}</span>
                </span>
              </span>
              {o.description && <span className="opt-desc">{o.description}</span>}
              {q.recommended === oi && q.recommendation && (
                <span className="opt-why">
                  <ArrowRight className="opt-why-arrow" size={16} />
                  <Markdown className="prose" text={q.recommendation} />
                </span>
              )}
            </span>
          </div>
        ))}
        <div className="opt own">
          <span className="own-open">
            <span className="opt-ring"><Ring kind="open" size={20} letter="W" /></span>
            <span className="opt-label muted">Write your own</span>
          </span>
        </div>
      </div>
    </section>
  );
}

/** Your comments on the round before, one line each with what the agent did: open one for the passage, what you
 *  said and its reply. Without `onToggle` it is only drawn to be measured. */
function Replies({ asked, round, opened, onToggle }: { asked: Asked[]; round: number; opened: Set<number>; onToggle?: (k: number) => void }) {
  return (
    <div className="iv-replies" aria-label={`Your comments on round ${round}, and the replies`}>
      <p className="iv-replies-head">{asked.length === 1 ? 'Your comment' : `Your ${asked.length} comments`} on round {round}</p>
      {asked.map((c, k) => {
        const st = stateOf(c);
        const open = opened.has(k);
        return (
          <div
            key={c.id ?? k}
            className={`note-card asked-card is-${st}${open ? '' : ' folded'}`}
            aria-expanded={open}
            title={open ? undefined : 'Open the reply'}
            onClick={(e) => { if (!window.getSelection()?.toString() && !(e.target as Element).closest('a')) onToggle?.(k); }}
          >
            <p className="asked-head">
              <span className="asked-n">{k + 1}</span>
              <span className="asked-state">{stateLabel(st, 'round')}</span>
              {!open && <span className="asked-gist">{c.reply?.text ?? c.text}</span>}
              <span className="asked-fold" aria-hidden="true" />
            </p>
            {open && (
              <>
                <p className="asked-was">{c.title && <>{c.title}: </>}<q>{clip(c.anchor.quote ?? '')}</q></p>
                <p className="asked-mine">{c.text}</p>
                {c.reply && <p className="asked-reply">{c.reply.text}</p>}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function shownAnswer(x: Question, d: Draft): string {
  if (d.writing) return withPics(d.other.trim(), pics(d).length);
  if (d.choice == null) return '';
  const letter = LETTERS[d.choice]?.toUpperCase();
  return `${letter ? `${letter}  ` : ''}${x.options[d.choice]?.label ?? ''}`;
}

// An earlier round's answer, as the dots show it.
function pastAnswer(x: Question, a?: Answer): string {
  if (!a) return 'Not answered';
  if (a.other || a.images?.length) return withPics(a.other || '', a.images?.length ?? 0);
  return a.choice != null ? x.options[a.choice]?.label ?? '' : 'Not answered';
}

const withPics = (text: string, n: number) => (n ? `${text}${text ? ' + ' : ''}${n === 1 ? 'a screenshot' : `${n} screenshots`}` : text);

/** A picture as base64, without the data: prefix. */
function base64(f: File): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => fail(new Error('That picture could not be read.'));
    r.readAsDataURL(f);
  });
}

// Options are picked by letter, a to i; j, k, l and w already have jobs here.
const LETTERS = 'abcdefghi';


function answerOf(x: Question, d: Draft): Answer {
  return d.writing
    ? { id: x.id, choice: null, other: d.other.trim(), ...(pics(d).length ? { images: pics(d) } : {}) }
    : { id: x.id, choice: d.choice, accepted: !d.touched && d.choice === x.recommended };
}

const isSound = (s: Show): s is Extract<Show, { audio: string }> => 'audio' in s;
// What a question or an option has to look at, leaving its sounds out; null when there is nothing.
const seen = (shows?: Show[]) => { const v = shows?.filter((s) => !isSound(s)); return v?.length ? v : null; };

/** One sound at a time: a new one cuts in, and `on` names what is playing until it ends. */
function useSound() {
  const el = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState<string | null>(null);
  const done = (a: HTMLAudioElement) => { if (el.current === a) { el.current = null; setOn(null); } };
  const play = (key: string, src: string) => {
    el.current?.pause();
    const a = new Audio(src);
    el.current = a;
    a.onended = () => done(a);
    setOn(key);
    a.play().catch(() => done(a));
  };
  const stop = () => { if (el.current) { el.current.pause(); done(el.current); } };
  useEffect(() => () => el.current?.pause(), []);
  return { on, play, stop };
}

const KIND = (s: Show) => ('video' in s ? 'Recording' : 'file' in s ? 'Code' : 'url' in s ? 'Live' : 'html' in s ? 'Example' : 'Copy');

/** The panel's contents. Several things are shown one at a time, large, with a strip under them to pick from. */
function Stage({ shows, base, replay, onZoom, sound, onSound }: { shows: Show[]; base: string; replay: number; onZoom: (src: string) => void; sound: boolean; onSound: (on: boolean) => void }) {
  const [at, setAt] = useState(0);
  const s = shows[Math.min(at, shows.length - 1)];
  return (
    <>
      <div className={`iv-preview-stage${'file' in s ? ' top' : ''}`}>
        <Shown key={`${at}:${replay}`} show={s} base={base} onZoom={onZoom} sound={sound} onSound={onSound} />
      </div>
      {shows.length > 1 && (
        <nav className="iv-strip" aria-label="What to look at">
          {shows.map((x, i) => (
            <button key={i} className={`iv-thumb${i === at ? ' here' : ''}`} onClick={() => setAt(i)} aria-current={i === at} aria-label={`${i + 1} of ${shows.length}`}>
              {'image' in x ? <img src={base + encodeURIComponent(x.image)} alt="" /> : <span>{KIND(x)}</span>}
            </button>
          ))}
        </nav>
      )}
    </>
  );
}

// The example reports its height, so the frame around it is as tall as it is (min 200px) rather than the panel.
const FRAME = '<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>body{margin:0;padding:32px;box-sizing:border-box;display:grid;place-items:center;font:14px/1.5 system-ui,sans-serif}</style>'
  + '<script>addEventListener("load",()=>{const say=()=>parent.postMessage({batesonHeight:document.documentElement.scrollHeight},"*");new ResizeObserver(say).observe(document.body);say()})</script>';

/** One thing a question or an option is about: the image, or the lines, the agent sent along with it. */
function Shown({ show: s, base, onZoom, sound, onSound }: { show: Show; base: string; onZoom: (src: string) => void; sound: boolean; onSound: (on: boolean) => void }) {
  if ('image' in s) {
    const src = base + encodeURIComponent(s.image);
    return <img src={src} alt="" title="Click to see it large" onClick={() => onZoom(src)} />;
  }
  if ('video' in s) return <Video src={base + encodeURIComponent(s.video)} sound={sound} onSound={onSound} />;
  if ('markdown' in s) return <Markdown className="prose shown-copy" text={s.markdown} />;
  if ('text' in s) return <div className="prose plain shown-copy">{s.text}</div>;
  if ('html' in s) return <Example html={s.html} />;
  if ('url' in s) {
    // Another page on this machine keeps its own origin in the frame. bateson's own origin never does: with scripts
    // and its origin together, a page there could reach out of the frame into bateson.
    let own = true;
    // (127.0.0.1 and [::1] on bateson's port are bateson too, by another name.)
    try { const u = new URL(s.url); own = !/^https?:$/.test(u.protocol) || u.origin === location.origin || (u.port || '80') === (location.port || '80'); } catch { /* not a URL: treated as ours */ }
    return <iframe className="shown-live" src={s.url} title="Live preview" sandbox={own ? 'allow-scripts allow-forms' : 'allow-scripts allow-same-origin allow-forms'} />;
  }
  if ('audio' in s) return null; // heard on its option or the question, never in the panel
  return <Lines show={s} />;
}

/** A component example: the agent's markup runs in a sandbox with no access to bateson, in the system's light or dark. */
function Example({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source === ref.current?.contentWindow && typeof e.data?.batesonHeight === 'number') setH(e.data.batesonHeight);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  // The markup is handed to the frame's page once it has loaded (web/public/example.html), and a new one gets a frame
  // of its own. Loaded again (after the markup took its place), it is offered again, and nothing takes it.
  const give = (e: React.SyntheticEvent<HTMLIFrameElement>) => e.currentTarget.contentWindow?.postMessage({ batesonExample: FRAME + html }, '*');
  return <iframe key={html} ref={ref} className="shown-live" src="/example.html" onLoad={give} title="Example" sandbox="allow-scripts" style={{ '--fit-h': `${Math.max(200, h)}px` } as React.CSSProperties} />;
}

// highlight.js is a third of the app's library code, and only lines shown with a question use it: it is fetched
// the first time some are, and they show plain until it arrives (a moment, from this machine).
let highlighter: typeof import('./lib/highlight') | null = null;
let fetching: Promise<void> | null = null;

/** Lines of a file, in colour. Coloured once per excerpt, not on every keystroke in the answer below them. */
function Lines({ show: s }: { show: Extract<Show, { lines: string[] }> }) {
  const [, arrived] = useState(!!highlighter);
  useEffect(() => {
    if (!highlighter) (fetching ??= import('./lib/highlight').then((m) => { highlighter = m; })).then(() => arrived(true), () => {});
  }, []);
  const hl = highlighter;
  const html = useMemo(() => s.lines.map((l) => (l && hl ? hl.highlightLine(s.file, l) : null)), [s.file, s.lines, hl]);
  return (
    <figure className="shown-text">
      <figcaption className="rec">{s.file}</figcaption>
      <div className="fd-code" aria-label={`${s.file} from line ${s.start}`}>
        {s.lines.map((l, k) => (
          <div key={k} className="fd-line" data-n={s.start + k}>
            {html[k] != null ? <code dangerouslySetInnerHTML={{ __html: html[k]! }} /> : <code>{l || '\u200b'}</code>}
          </div>
        ))}
      </div>
    </figure>
  );
}

/** A recording, with a quiet timeline: play or pause, drag to any moment, and the seconds. It plays once as it appears,
 * muted until you turn its sound on. */
function Video({ src, sound, onSound }: { src: string; sound: boolean; onSound: (on: boolean) => void }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  // Set on the element: React's muted prop only takes effect when the video first mounts.
  useEffect(() => { if (ref.current) ref.current.muted = !sound; }, [sound]);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);

  // The timeline moves with the frames while it plays, not four times a second.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => { if (ref.current) setT(ref.current.currentTime); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) { if (v.ended || v.currentTime >= v.duration) v.currentTime = 0; void v.play().catch(() => {}); } else v.pause();
  };
  const seek = (to: number) => { if (ref.current) { ref.current.currentTime = to; setT(to); } };

  return (
    <figure className="shown-video">
      <video
        ref={ref} src={src} muted playsInline autoPlay preload="auto" onClick={toggle}
        onLoadedMetadata={(e) => setDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onDurationChange={(e) => setDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={(e) => { setPlaying(false); setT(e.currentTarget.duration); }}
        onSeeked={(e) => setT(e.currentTarget.currentTime)}
      />
      <figcaption className="vid-bar">
        <button className="btn-icon" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <input
          className="vid-line" type="range" min={0} max={dur || 1} step={0.01} value={Math.min(t, dur || 1)} aria-label="Timeline"
          style={{ '--at': `${dur ? (t / dur) * 100 : 0}%` } as React.CSSProperties}
          onChange={(e) => seek(Number(e.target.value))} onPointerUp={(e) => e.currentTarget.blur()}
        />
        <span className="rec vid-time">{t.toFixed(1)} / {dur.toFixed(1)}s</span>
        <button className="btn-icon" onClick={() => onSound(!sound)} aria-label={sound ? 'Turn sound off' : 'Turn sound on'} aria-pressed={sound}>
          {sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>
      </figcaption>
    </figure>
  );
}
