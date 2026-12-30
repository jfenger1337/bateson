import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isTyping } from './App';
import { usePaint } from './lib/paint';
import { dur } from './lib/motion';

// A unified diff, file by file. Comments are anchored to its text by their place in it (lib/anchors.ts), so nothing
// but the diff itself is text here: the line numbers, a file's counts and its place among the files are drawn by CSS
// from data attributes, the colours are painted over the code (lib/paint.ts), and the list of files is outside.

export type Line = { t: 'add' | 'del' | 'ctx' | 'note'; text: string; old?: number; new?: number };
export type Hunk = { header: string; lines: Line[] };
export type File = { path: string; status?: string; hunks: Hunk[] };

export function parseDiff(text: string): File[] {
  const files: File[] = [];
  let f: File | null = null;
  let h: Hunk | null = null;
  let o = 0, n = 0;
  // What the hunk header said is still to come on each side. Until both run out, every line is the hunk's,
  // so a removed "-- comment" or an added "++ x" is code, not a file header.
  let oLeft = 0, nLeft = 0;
  for (const raw of text.split('\n')) {
    const inHunk = !!h && (oLeft > 0 || nLeft > 0);
    if (inHunk) {
      if (raw.startsWith('+')) { h!.lines.push({ t: 'add', text: raw.slice(1), new: n++ }); nLeft--; continue; }
      if (raw.startsWith('-')) { h!.lines.push({ t: 'del', text: raw.slice(1), old: o++ }); oLeft--; continue; }
      if (raw.startsWith('\\')) { h!.lines.push({ t: 'note', text: raw.slice(2) }); continue; }
      if (raw.startsWith(' ') || raw === '') { h!.lines.push({ t: 'ctx', text: raw.slice(1), old: o++, new: n++ }); oLeft--; nLeft--; continue; }
      oLeft = nLeft = 0; // a hunk cut short: read the line as what comes after it
    }
    if (raw.startsWith('diff --git ')) {
      const m = / b\/(.+)$/.exec(raw);
      f = { path: m ? m[1] : raw.slice(11), hunks: [] };
      files.push(f);
      h = null;
      continue;
    }
    if (!f) { f = { path: '', hunks: [] }; files.push(f); }
    if (raw.startsWith('new file')) { f.status = 'new'; continue; }
    if (raw.startsWith('deleted file')) { f.status = 'deleted'; continue; }
    if (raw.startsWith('+++ ')) { const p = raw.slice(4).replace(/^b\//, ''); if (p !== '/dev/null') f.path = p; continue; }
    if (raw.startsWith('--- ')) { const p = raw.slice(4).replace(/^a\//, ''); if (!f.path && p !== '/dev/null') f.path = p; continue; }
    if (/^(index |similarity |rename |old mode|new mode)/.test(raw)) continue;
    const hm = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(raw);
    if (hm) {
      o = Number(hm[1]); n = Number(hm[3]);
      oLeft = hm[2] != null ? Number(hm[2]) : 1; nLeft = hm[4] != null ? Number(hm[4]) : 1;
      h = { header: hm[5].trim(), lines: [] }; f.hunks.push(h);
      continue;
    }
    // A "\ No newline at end of file" after the hunk's last line still belongs to it.
    if (h && raw.startsWith('\\')) h.lines.push({ t: 'note', text: raw.slice(2) });
  }
  return files.filter((x) => x.hunks.length || x.path);
}

/** A diff's added and removed lines, in order, each with its marker: what newLines (changes.ts) compares and numbers. */
export function changedLines(text: string): string[] {
  return parseDiff(text).flatMap((f) => f.hunks.flatMap((hk) => hk.lines.filter((l) => l.t === 'add' || l.t === 'del').map((l) => (l.t === 'add' ? '+' : '-') + l.text)));
}

const count = (f: File) => {
  let add = 0, del = 0;
  for (const hk of f.hunks) for (const l of hk.lines) { if (l.t === 'add') add++; if (l.t === 'del') del++; }
  return { add, del };
};
/** The folder and the name, so that short of room it is the folder that is cut. */
const split = (path: string) => { const i = path.lastIndexOf('/') + 1; return [path.slice(0, i), path.slice(i)]; };

/** `fresh`: on a revision, the +/- lines that are new since the previous version, by their place among the diff's
 *  +/- lines (changedLines), tinted. By place and not by text: a new "}" does not make every "}" new.
 *  Drawn again only for another diff, not for every key typed in a note on it. */
export const Diff = memo(function Diff({ text, fresh }: { text: string; fresh?: Set<number> }) {
  const files = useMemo(() => parseDiff(text), [text]);
  const counts = useMemo(() => files.map(count), [files]);
  const root = useRef<HTMLDivElement>(null);
  usePaint(root, files);
  const many = files.length > 1;

  // The list of the files, under what opened it: the line above them all, or the name of the file you are in.
  const [list, setList] = useState<{ from: HTMLElement; back: Element | null; at: number } | null>(null);
  const sections = () => [...(root.current?.querySelectorAll<HTMLElement>('.diff-file') ?? [])];
  /** The file you are in: the last whose name has reached the bar. None while the first is still below it. */
  const inFile = () => {
    const bar = document.querySelector('.bar')?.getBoundingClientRect().bottom ?? 0;
    return sections().findLastIndex((el) => el.getBoundingClientRect().top <= bar + 16);
  };
  const openFrom = (from: HTMLElement) => setList((was) => (was ? null : { from, back: document.activeElement, at: Math.max(0, inFile()) }));
  // Closed with a key, the focus goes back to what had it: with F that is most often nothing, and no ring is left behind.
  const close = useCallback((back = true) => setList((was) => { if (back && was?.back instanceof HTMLElement) was.back.focus({ preventScroll: true }); return null; }), []);
  const go = (i: number) => {
    const el = sections()[i];
    setList(null);
    if (!el) return;
    // At once, not gliding over files you did not ask for. What was never on screen counts as one line high a line
    // until it is (app.css), and gets its real height over the next frames, so the place is taken again until the
    // file has stayed in it for a few (a third of a second at most, and not once you scroll yourself).
    let frames = 20, calm = 0, was = NaN;
    const stop = () => { frames = 0; };
    window.addEventListener('wheel', stop, { once: true, passive: true });
    window.addEventListener('keydown', stop, { once: true });
    const settle = () => {
      if (frames-- <= 0) { window.removeEventListener('wheel', stop); window.removeEventListener('keydown', stop); return; }
      const top = el.getBoundingClientRect().top;
      calm = top === was ? calm + 1 : 0;
      if (calm >= 4) frames = 0;
      else if (!calm) { el.scrollIntoView({ block: 'start' }); was = el.getBoundingClientRect().top; }
      requestAnimationFrame(settle);
    };
    settle();
    const name = el.querySelector<HTMLElement>('.diff-path');
    name?.animate?.([{ backgroundColor: 'var(--highlight)' }, { backgroundColor: 'var(--highlight)', offset: 0.4 }, {}], { duration: dur('--dur-flash', 1400) });
  };
  // F opens it from anywhere in the diff. With words selected it is the first letter of a comment on them.
  useEffect(() => {
    if (!many) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'f' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.repeat || isTyping(e) || document.querySelector('.pick-btn, .keys-sheet')) return;
      const i = inFile();
      const from = i < 0 ? root.current?.querySelector<HTMLElement>('.diff-files') : sections()[i]?.querySelector<HTMLElement>('.diff-nth');
      if (from) { e.preventDefault(); openFrom(from); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const add = counts.reduce((n, c) => n + c.add, 0), del = counts.reduce((n, c) => n + c.del, 0);
  const sum = <>{files.length} file{many ? 's' : ''}, <span className="rec">+{add} −{del}</span></>;
  let changed = 0;
  return (
    <div className="diff" ref={root}>
      <p className="diff-sum">
        {many ? <button type="button" className="diff-files" aria-haspopup="menu" title="Go to a file  F" onClick={(e) => openFrom(e.currentTarget)}>{sum}</button> : sum}
      </p>
      {files.map((f, fi) => (
        <section key={fi} className="diff-file">
          <header className="diff-path rec" title={f.path}>
            <span className="diff-dir">{split(f.path)[0]}</span><span className="diff-name">{split(f.path)[1]}</span>
            {f.status && <span className="diff-status">{f.status}</span>}
            <span className="diff-n" role="img" aria-label={`${counts[fi].add} added, ${counts[fi].del} removed`} data-add={`+${counts[fi].add}`} data-del={`−${counts[fi].del}`} />
            {many && <button type="button" className="diff-nth" aria-haspopup="menu" aria-label={`File ${fi + 1} of ${files.length}. Go to another`} title="Go to a file  F" data-nth={`${fi + 1} of ${files.length}`} onClick={(e) => openFrom(e.currentTarget)} />}
          </header>
          {f.hunks.map((hk, hi) => (
            <div key={hi} className="diff-hunk" style={{ '--lines': hk.lines.length } as React.CSSProperties}>
              {hi > 0 && <div className="diff-gap" aria-hidden />}
              {hk.lines.map((l, li) => {
                const k = l.t === 'add' || l.t === 'del' ? changed++ : -1;
                return (
                <div
                  key={li}
                  className={`dl dl-${l.t}${fresh?.has(k) ? ' dl-fresh' : ''}`}
                  data-file={f.path}
                  data-line={l.new ?? l.old}
                  data-side={l.t === 'del' ? 'old' : 'new'}
                  data-o={l.old ?? ''}
                  data-n={l.new ?? ''}
                >
                  {/* The line break is text too, so a selection over several lines quotes them as lines. */}
                  <code>{l.text || '​'}{'\n'}</code>
                </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      {list && <FileList files={files} counts={counts} from={list.from} at={list.at} onGo={go} onClose={close} />}
    </div>
  );
});

/** The diff's files, to go to one. A menu, so its keys are its own: none decides the work behind it (App.tsx isTyping). */
function FileList({ files, counts, from, at, onGo, onClose }: {
  files: File[]; counts: { add: number; del: number }[]; from: HTMLElement; at: number; onGo: (i: number) => void; onClose: (back?: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place] = useState(() => {
    const r = from.getBoundingClientRect();
    const foot = document.querySelector('.decide')?.getBoundingClientRect().top ?? window.innerHeight;
    const right = from.matches('.diff-nth');
    return { top: r.bottom + 6, maxHeight: Math.max(160, foot - r.bottom - 22), ...(right ? { right: document.documentElement.clientWidth - r.right } : { left: r.left }) };
  });
  const rows = () => [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  useEffect(() => {
    const row = rows()[at];
    row?.focus({ preventScroll: true });
    // Only the list scrolls to it: the page stays where it is.
    if (ref.current && row) ref.current.scrollTop = row.offsetTop - ref.current.clientHeight / 2;
    const away = (e: PointerEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !from.contains(t)) onClose(false); };
    const moved = () => onClose(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('scroll', moved);
    window.addEventListener('resize', moved);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('scroll', moved); window.removeEventListener('resize', moved); };
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const all = rows(), i = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to != null) { e.preventDefault(); all[(to + all.length) % all.length]?.focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab' || e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };
  return createPortal(
    <div ref={ref} role="menu" aria-label="Files" className="files-menu" style={place} onKeyDown={onKeyDown}>
      {files.map((f, i) => (
        <button key={i} type="button" role="menuitem" tabIndex={-1} aria-current={i === at || undefined} className="files-row rec" title={f.path}
          onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })} onClick={(e) => { e.stopPropagation(); onGo(i); }}>
          <span className="diff-dir">{split(f.path)[0]}</span><span className="diff-name">{split(f.path)[1]}</span>
          <span className="files-n">{f.status ?? `+${counts[i].add} −${counts[i].del}`}</span>
        </button>
      ))}
    </div>, document.body);
}
