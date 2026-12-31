import { useEffect, useRef, useState } from 'react';
import { api } from './lib/api';
import { toast } from 'sonner';
import { ArrowLeft } from 'lucide-react';
import { Loading } from './Loading';
import { Pixel } from './Pixel';
import { setTheme } from '@/lib/theme';
import { setMotion } from '@/lib/motion';
import { MAC } from './lib/keys';
import { askPermission, permission } from '@/lib/notify';
import { UpdatePanel } from './Update';
import type { Config, UpdateView } from '@lib/types';

// ⌘, : a short list of settings, saved to ~/.bateson/config.json as you change them. Agents can read and
// change the same file (docs/folder-format.md).

type Bring = Config['bring'];
type Extra = 'plans' | 'findings' | 'code';
/** Besides the calls an agent is stuck on: the three ways to set the rest of `bring`. */
const ALSO: Record<'none' | 'plans' | 'all', Pick<Bring, Extra>> = {
  none: { plans: false, findings: false, code: false },
  plans: { plans: true, findings: false, code: false },
  all: { plans: true, findings: true, code: true },
};
type Also = keyof typeof ALSO;
const EXTRA_NAMES: Record<Extra, string> = { plans: 'plans', findings: 'review findings', code: 'code changes' };
/** Which of the three `bring` matches, or null for a mix that only config.json or /setup-bateson can make. */
const alsoOf = (b: Bring) => (Object.keys(ALSO) as Also[]).find((k) => (Object.keys(EXTRA_NAMES) as Extra[]).every((x) => ALSO[k][x] === b[x])) ?? null;

function sendHint(b: Bring, also: Also | null) {
  const asked = b.decisions ? '' : 'Stuck calls are asked in chat. ';
  if (also) return `${asked}The rest, agents handle and report.`;
  const set = (Object.keys(EXTRA_NAMES) as Extra[]).filter((x) => b[x]).map((x) => EXTRA_NAMES[x]);
  const list = set.length > 1 ? `${set.slice(0, -1).join(', ')} and ${set.at(-1)}` : set[0];
  return `${asked}Now set to ${list}. Pick one to change it.`;
}

/** bateson's hooks in Claude Code's settings: without them no answer reaches an agent. */
type Hooks = { state: 'ok' } | { state: 'missing'; busy: boolean; error?: string; only?: 'stuck' } | { state: 'fixed'; only?: 'stuck' };
/** Missing alone, the hook that says what an agent is stuck on costs you that and no answers (an install from before it). */
const onlyStuck = (missing: string[]) => (missing.length === 1 && missing[0] === 'PermissionRequest' ? 'stuck' as const : undefined);

/** `away`: a swipe back is showing what is behind it. It stays as it was, out of sight, in case you change your mind. */
export function Settings({ onClose, onChange, update, theme, away }: { away: boolean; onClose: () => void; onChange: (c: Config) => void; update?: UpdateView; theme?: Config['theme'] }) {
  const [c, setC] = useState<Config | null>(null);
  // The appearance changed elsewhere (the right-click menu) while Settings is open: shown here too.
  useEffect(() => { if (theme) setC((x) => (x && x.theme !== theme ? { ...x, theme } : x)); }, [theme]);
  const [hooks, setHooks] = useState<Hooks>({ state: 'ok' });
  const [errors, setErrors] = useState<{ count: number; last: string | null }>({ count: 0, last: null });
  // Whether the browser lets bateson notify: it asks once, from the button below.
  const [allowed, setAllowed] = useState(permission);

  useEffect(() => { api('/api/config').then((r) => r.json()).then(setC).catch(() => {}); }, []);
  useEffect(() => {
    api('/api/hooks').then((r) => r.json()).then((h: { missing: string[]; errors?: { count: number; last: string | null } }) => {
      if (h.missing.length) setHooks({ state: 'missing', busy: false, only: onlyStuck(h.missing) });
      if (h.errors) setErrors(h.errors);
    }).catch(() => {});
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Shown at once, then as the server kept it. Only the newest save's answer counts: two quick changes can come back
  // in either order. One that does not go through is put back as it was, and said.
  const saving = useRef(0);
  const save = async (patch: Partial<Config>) => {
    if (!c) return;
    const was = c;
    const mine = ++saving.current;
    setC({ ...c, ...patch });
    if (patch.theme) setTheme(patch.theme);
    if (patch.motion) setMotion(patch.motion);
    try {
      const res = await api('/api/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
      if (!res.ok) throw new Error(String(res.status));
      const next: Config = await res.json();
      if (mine !== saving.current) return;
      setC(next);
      onChange(next);
    } catch {
      if (mine !== saving.current) return;
      setC(was);
      if (patch.theme) setTheme(was.theme);
      if (patch.motion) setMotion(was.motion);
      toast('That setting was not saved: bateson’s server did not take it. Try again in a moment.');
    }
  };

  const reconnect = async () => {
    const only = hooks.state === 'missing' ? hooks.only : undefined;
    setHooks({ state: 'missing', busy: true, only });
    try {
      const res = await api('/api/hooks', { method: 'POST', headers: { 'content-type': 'application/json' } });
      const body: { missing?: string[]; error?: string; code?: string } = await res.json();
      if (res.ok && !body.missing?.length) return setHooks({ state: 'fixed', only });
      setHooks({ state: 'missing', busy: false, error: body.code === 'invalid'
        ? '~/.claude/settings.json is not valid JSON, so nothing was changed. Fix the file, then try again.'
        : `That did not work${body.error ? ` (${body.error})` : ''}. Running the installer again puts it right.` });
    } catch {
      setHooks({ state: 'missing', busy: false, error: 'bateson’s server did not answer. Try again in a moment.' });
    }
  };

  if (!c) return away ? null : <Loading />;
  const also = alsoOf(c.bring);

  return (
    <article className="page settings arrive" hidden={away}>
      <header className="set-head">
        <button type="button" className="btn-icon set-back" aria-label="Back" title="Back  esc" onClick={onClose}>
          <ArrowLeft size={18} strokeWidth={1.75} aria-hidden />
        </button>
        <h1 className="iv-title">Settings</h1>
      </header>

      {hooks.state !== 'ok' && (
        <div className={`set-warn${hooks.state === 'fixed' ? ' fixed' : ''}`} role="status">
          <Pixel name={hooks.state === 'fixed' ? 'link' : 'unlink'} scale={2} />
          <div className="set-text">
            <p className="set-title">{hooks.state === 'fixed' ? (hooks.only ? 'bateson sees what they wait for.' : 'Answers reach agents again.')
              : hooks.only ? 'bateson cannot see what agents wait for in a terminal.' : 'Answers cannot reach agents.'}</p>
            <p className="set-hint">
              {hooks.state === 'fixed' ? 'bateson is back in Claude Code’s settings. A copy of the old file sits next to it.'
                : hooks.error ?? (hooks.only ? 'One of its hooks is missing from Claude Code’s settings. Reconnecting adds it and keeps a copy of the old file.'
                : 'bateson has dropped out of Claude Code’s settings. Reconnecting puts it back and keeps a copy of the old file.')}
            </p>
          </div>
          {hooks.state === 'missing' && (
            <button type="button" className="btn-pill" disabled={hooks.busy} onClick={reconnect}>{hooks.busy ? 'Reconnecting…' : 'Reconnect'}</button>
          )}
        </div>
      )}

      {errors.count > 0 && (
        <div className="set-warn" role="status">
          <div className="set-text">
            <p className="set-title">{errors.count === 1 ? 'A hook failed in the last day.' : `Hooks failed ${errors.count} times in the last day.`}</p>
            <p className="set-hint">
              An answer may not have reached its agent. The details are in <span className="rec">~/.bateson/hooks.log</span>
              {errors.last ? <>; the latest: <span className="rec">{errors.last.slice(0, 160)}</span></> : null}.
            </p>
          </div>
        </div>
      )}

      {/* A new version, or one that needs you to finish it, is said first and in one line, so what you came to
          change is still on the first screen. With nothing to do about it, the version is with Updates, below. */}
      {update && update.state !== 'current' && <UpdatePanel update={update} line />}

      <section className="set-section">
      <h2 className="set-group">You</h2>
      <div className="set-rows">
      <Row title="Your name" hint="What agents call you. Empty: “the user”.">
        <NameField value={c.name} onSave={(name) => save({ name })} />
      </Row>
      <Row title="Appearance">
        <Seg value={c.theme} onChange={(v) => save({ theme: v })} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} />
      </Row>
      <Row title="Motion" hint="System follows your computer’s reduce motion.">
        <Seg value={c.motion} onChange={(v) => save({ motion: v })} options={[['system', 'System'], ['full', 'Full'], ['reduced', 'Reduced']]} />
      </Row>
      {/* The hotkey comes from the Mac app. Elsewhere bateson is this page in a browser, which notifies itself (lib/notify.ts). */}
      {(MAC || allowed !== 'unsupported') && <Row title="Notification sound">
        <Switch on={c.sound} onChange={(v) => save({ sound: v })} />
      </Row>}
      {MAC && <Row title="Hotkey" hint="Shows and hides bateson.">
        <Seg value={c.hotkey} onChange={(v) => save({ hotkey: v })} options={[['ctrl+option+space', '⌃⌥Space'], ['option+q', '⌥Q'], ['cmd+shift+space', '⌘⇧Space'], ['off', 'Off']]} />
      </Row>}
      <Row title="Time to undo" hint="Before the agent hears your answer.">
        <Seg value={String(c.undoSeconds)} onChange={(v) => save({ undoSeconds: Number(v) })} options={undoOptions(c.undoSeconds)} />
      </Row>

      </div>
      </section>

      <section className="set-section">
      <h2 className="set-group">Agents</h2>
      <div className="set-rows">
      {MAC && <Row title="When a session is waiting on you">
        <Seg value={c.blocked} onChange={(v) => save({ blocked: v })} options={[['notify', 'Notify me'], ['notify-forward', 'Notify and open bateson'], ['none', 'Nothing']]} />
      </Row>}
      {/* A page cannot bring its window forward, so here it is notify or nothing. */}
      {!MAC && <Row title="When a session is waiting on you" hint={c.blocked === 'none' ? undefined : NOTIFY_HINT[allowed]}>
        <Seg value={c.blocked === 'none' ? 'none' : 'notify'} onChange={(v) => save({ blocked: v })} options={[['notify', 'Notify me'], ['none', 'Nothing']]} />
        {c.blocked !== 'none' && allowed === 'default' && <button type="button" className="btn-pill" onClick={() => askPermission().then(setAllowed)}>Allow notifications</button>}
      </Row>}
      <Row title="Say when an agent waits in its terminal" hint="A permission prompt or a single question. You answer it there.">
        <Switch label="Say when an agent waits in its terminal" on={c.terminalWaits} onChange={(v) => save({ terminalWaits: v })} />
      </Row>
      <div className="set-row set-send">
        <div className="set-text">
          <p className="set-title">What agents send you</p>
          <p className="set-hint">{sendHint(c.bring, also)}</p>
        </div>
        <div className="set-sub">
          <span>Calls an agent is stuck on</span>
          <Switch label="Calls an agent is stuck on" on={c.bring.decisions} onChange={(v) => save({ bring: { ...c.bring, decisions: v } })} />
        </div>
        {/* Rides on the switch above: with stuck calls off, the hook leaves every question in its terminal (hooks/ask.ts). */}
        <div className="set-sub">
          <span>Questions asked in the terminal<span className="set-sub-hint">Two or more at once. A single one stays there.</span></span>
          <Switch label="Questions asked in the terminal" disabled={!c.bring.decisions} on={c.terminalQuestions} onChange={(v) => save({ terminalQuestions: v })} />
        </div>
        <div className="set-sub">
          <span>Also</span>
          <Seg value={also} onChange={(v) => save({ bring: { ...c.bring, ...ALSO[v] } })} options={[['none', 'Nothing more'], ['plans', 'Plans'], ['all', 'Plans and code review']]} />
        </div>
      </div>
      <Row title="Remind agents to ask you" hint="On turns you did not start, an agent that edits files is quietly reminded to send you your calls.">
        <Switch on={c.stopCheck} onChange={(v) => save({ stopCheck: v })} />
      </Row>
      </div>
      </section>

      <section className="set-section">
      <h2 className="set-group">Updates</h2>
      <div className="set-rows">
      {update && update.state === 'current' && <UpdatePanel update={update} />}
      <Row title="Check for new versions" hint="Asks GitHub once a day. Nothing of yours is sent, and nothing installs until you press Update.">
        <Switch on={c.updates} onChange={(v) => save({ updates: v })} />
      </Row>
      </div>
      </section>

      <button type="button" className="set-file rec" title={REVEAL} onClick={reveal}>~/.bateson/config.json</button>
    </article>
  );
}

/** What the browser allows, said under the choice. */
const NOTIFY_HINT: Record<ReturnType<typeof permission>, string> = {
  granted: 'A notification, and the count on bateson’s taskbar button once it is installed as an app.',
  default: 'Your browser asks first.',
  denied: 'Your browser blocks them for bateson. Allow them in its site settings: the icon at the left of the address, or the app’s menu.',
  unsupported: 'This browser cannot notify.',
};

const REVEAL = MAC ? 'Show in Finder' : /Win/.test(navigator.platform || navigator.userAgent) ? 'Show in Explorer' : 'Open its folder';

/** The file in Finder: bateson's server runs on this computer, so it opens it there (server.ts showFile). */
async function reveal() {
  try {
    const res = await api('/api/reveal', { method: 'POST', headers: { 'content-type': 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
  } catch {
    toast('bateson could not show the file. It is ~/.bateson/config.json.');
  }
}

/** The usual choices, plus whatever config.json says if it is something else (it allows 0 to 10). */
function undoOptions(current: number): [string, string][] {
  const opts: [string, string][] = [['0', 'No undo'], ['2', '2 s'], ['4', '4 s'], ['8', '8 s']];
  if (!opts.some(([v]) => v === String(current))) opts.push([String(current), `${current} s`]);
  return opts.sort((a, b) => Number(a[0]) - Number(b[0]));
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <p className="set-title">{title}</p>
        {hint && <p className="set-hint">{hint}</p>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

/** `value` null: config.json holds something none of the options is, so none is picked. */
function Seg<T extends string>({ value, options, onChange }: { value: T | null; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} role="radio" aria-checked={value === v} className={`seg-item${value === v ? ' on' : ''}`} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  );
}

/** Saved when you leave the field or press Return, not on every keystroke. */
function NameField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { if (v.trim() !== value) onSave(v.trim()); };
  return (
    <input
      className="set-input" value={v} placeholder="the user" maxLength={40} spellCheck={false} aria-label="Your name"
      onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.nativeEvent.stopPropagation(); setV(value); } }}
    />
  );
}

function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}
