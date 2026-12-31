import { useEffect, useState } from 'react';
import { api } from './lib/api';
import { Spinner } from './components/ui/spinner';
import type { UpdateView } from '@lib/types';

// Settings › Updates: where a new version stands, what is in it, and the one button to install it
// (lib/update.ts does the work). It follows the server's update.json, which the page reads with the rest of the state.

/**
 * Restart, for a server that was updated but nothing restarts: it quits for the new one, which the page then hears
 * from as it reconnects (the update's state goes back to 'current'). Until then the button says it is restarting.
 */
export function RestartButton({ className = 'btn-pill', state, label = 'Restart' }: { className?: string; state: UpdateView['state']; label?: string }) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'lost'>('idle');
  useEffect(() => { if (state !== 'restart') setPhase('idle'); }, [state]);
  const restart = async () => {
    setPhase('asking');
    try {
      const res = await api('/api/restart', { method: 'POST', headers: { 'content-type': 'application/json' } });
      if (!res.ok) setPhase('lost');
    } catch { setPhase('lost'); }
  };
  return (
    <button type="button" className={className} disabled={phase === 'asking'} onClick={restart}>
      {phase === 'asking' ? 'Restarting…' : phase === 'lost' ? 'Try again' : label}
    </button>
  );
}

/**
 * Update: installs the new version (lib/update.ts), the one dark button wherever it shows. The server's update.json
 * then says 'updating', and the page follows it; until it does the button says it is starting.
 */
export function UpdateButton({ className = 'btn-primary sm', label = 'Update' }: { className?: string; label?: string }) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'lost'>('idle');
  const install = async () => {
    setPhase('asking');
    try {
      const res = await api('/api/update', { method: 'POST', headers: { 'content-type': 'application/json' } });
      setPhase(res.ok ? 'idle' : 'lost');
    } catch { setPhase('lost'); }
  };
  return (
    <button type="button" className={className} disabled={phase === 'asking'} onClick={install}>
      {phase === 'asking' ? 'Starting…' : phase === 'lost' ? 'Try again' : label}
    </button>
  );
}

/** With `line`, the panel is one line over Settings: what happened and the button, the rest behind "See what is new". */
export function UpdatePanel({ update, line }: { update: UpdateView; line?: boolean }) {
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState<'check' | 'install' | null>(null);
  const [lost, setLost] = useState(false);

  const check = async () => {
    setAsking('check');
    try { await api('/api/update/check', { method: 'POST', headers: { 'content-type': 'application/json' } }); setLost(false); } catch { setLost(true); }
    setAsking(null);
  };
  const install = async () => {
    setAsking('install');
    try { await api('/api/update', { method: 'POST', headers: { 'content-type': 'application/json' } }); setLost(false); } catch { setLost(true); }
    setAsking(null);
  };

  const u = update;
  const n = u.changes.length + u.more;
  const changes = n > 0 && (
    <ul className="set-changes">
      {u.changes.map((c) => <li key={c.hash}>{c.subject}</li>)}
      {u.more > 0 && <li className="more">and {u.more} more</li>}
    </ul>
  );
  const checked = u.checkedAt ? `Checked ${ago(u.checkedAt)}.` : 'Not checked yet.';
  const version = u.version ? `Version ${u.version.hash}, from ${day(u.version.date)}.` : '';
  const recently = u.updatedAt && Date.now() - Date.parse(u.updatedAt) < 24 * 3600 * 1000 ? `Updated ${ago(u.updatedAt)}.` : '';

  let title: string, hint: string, action: React.ReactNode = null;
  switch (u.state) {
    case 'available':
      title = n === 1 ? 'A new version is ready, with one change' : `A new version is ready, with ${n} changes`;
      hint = `${u.own ? `Your ${u.own === 1 ? 'commit is' : `${u.own} commits are`} kept, on top of the new version. ` : ''}bateson restarts by itself afterwards. Agents waiting on you keep waiting.`;
      action = <button type="button" className="btn-primary sm" disabled={!!asking} onClick={install}>{asking === 'install' ? 'Starting…' : 'Update'}</button>;
      break;
    case 'updating':
      title = 'Updating';
      hint = `${u.step || 'Starting'}…`;
      action = <Spinner variant="ellipsis" size={16} aria-hidden />;
      break;
    case 'blocked':
      title = n ? 'A new version is out, but bateson cannot install it' : 'bateson cannot update itself';
      hint = u.reason || '';
      action = <button type="button" className="btn-pill" disabled={!!asking} onClick={check}>{asking === 'check' ? 'Checking…' : 'Check again'}</button>;
      break;
    case 'failed':
      title = 'The update did not go through';
      hint = u.reason || '';
      action = <button type="button" className="btn-primary sm" disabled={!!asking} onClick={install}>{asking === 'install' ? 'Starting…' : 'Try again'}</button>;
      break;
    case 'restart':
      title = 'Updated: restart to finish';
      hint = u.reason || '';
      action = <RestartButton className="btn-primary sm" state={u.state} />;
      break;
    default:
      title = 'bateson is up to date';
      hint = [version, recently, u.note, checked, u.error].filter(Boolean).join(' ');
      action = <button type="button" className="btn-pill" disabled={!!asking} onClick={check}>{asking === 'check' ? 'Checking…' : 'Check now'}</button>;
  }
  if (lost) hint = `${hint} bateson’s server did not answer. Try again in a moment.`.trim();

  if (line) {
    // A new version waits behind its link. Anything that went wrong, or is going on, says why without being asked.
    const folded = u.state === 'available';
    const open = !folded || more;
    return (
      <div className={`set-line${u.state === 'failed' || u.state === 'blocked' ? ' warn' : ''}`}>
        <div className="set-head-row">
          <p className="set-line-text">
            <span className="set-title">{title}.</span>
            {folded && <button type="button" className="btn-link inline" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Hide' : 'See what is new'}</button>}
          </p>
          <div className="set-control">{action}</div>
        </div>
        {open && hint && <p className="set-hint">{hint}</p>}
        {open && u.state !== 'restart' && changes}
      </div>
    );
  }

  return (
    <div className={`set-row set-update${u.state === 'failed' || u.state === 'blocked' ? ' warn' : ''}`}>
      <div className="set-head-row">
        <div className="set-text">
          <p className="set-title">{title}</p>
          {hint && <p className="set-hint">{hint}</p>}
        </div>
        <div className="set-control">{action}</div>
      </div>
      {u.state !== 'current' && u.state !== 'restart' && changes}
    </div>
  );
}

/** "1 Dec", or "1 Dec 2025" when it is not this year. */
function day(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

/** "3 min ago", "2 h ago", "yesterday", or a date. */
export function ago(iso: string) {
  const ms = Date.now() - Date.parse(iso);
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  if (h < 48) return 'yesterday';
  return `on ${new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}
