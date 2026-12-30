// What an agent is waiting on you for in its own terminal, in a few words: a permission prompt, a question form, a
// plan to approve, or a question its last message ended on. bateson cannot answer any of these; it only says that
// they are there (lib/store.ts stuck). Pure, so the hooks can use it and the tests can read it.
import path from 'node:path';
import type { StuckKind } from './types.ts';

/** What the hooks write down about it, in the session's record. */
export interface Ask { kind: StuckKind; what: string }

type Loose = { [key: string]: unknown };
const MAX = 140;
const clip = (s: string, n = MAX) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** A file as you would name it: from the folder the session works in, or its last two parts when it is elsewhere. */
function named(file: string, cwd: string | undefined) {
  const rel = cwd ? path.relative(cwd, file) : '';
  const inside = rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  return (inside ? rel : file.split(/[\\/]/).filter(Boolean).slice(-2).join('/')).split(path.sep).join('/');
}

/** What a permission prompt is about, from the tool it is for. It reads on from the agent's name: "wants to run ...". */
export function askOfTool(tool: string | undefined, input: Loose = {}, cwd?: string): Ask {
  if (tool === 'AskUserQuestion') {
    const qs = (Array.isArray(input.questions) ? input.questions as Loose[] : []).map((q) => str(q?.question)).filter(Boolean);
    return { kind: 'question', what: qs.length ? `asks: ${clip(qs[0])}${qs.length > 1 ? ` (and ${qs.length - 1} more)` : ''}` : 'asks you a question' };
  }
  if (tool === 'ExitPlanMode') return { kind: 'plan', what: 'has a plan for you to approve' };
  const file = str(input.file_path) || str(input.notebook_path) || str(input.path);
  const what = (() => {
    if (str(input.command)) return `wants to run: ${clip(str(input.command))}`;
    if (tool && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) && file) return `wants to change ${clip(named(file, cwd))}`;
    if (tool && ['Read', 'Glob', 'Grep'].includes(tool) && file) return `wants to read ${clip(named(file, cwd))}`;
    if (tool === 'WebFetch') { try { return `wants to open ${new URL(str(input.url)).host}`; } catch { /* no address: said below */ } }
    if (tool === 'WebSearch' && str(input.query)) return `wants to search the web for: ${clip(str(input.query))}`;
    const mcp = /^mcp__(.+?)__(.+)$/.exec(tool || '');
    if (mcp) return `wants to use ${mcp[2].replaceAll('_', ' ')} (${mcp[1].replaceAll('_', ' ')})`;
    return tool ? `wants to use ${tool}` : 'needs your permission';
  })();
  return { kind: 'permission', what };
}

/** A line of a list, or a recommendation: what may stand between a question and the end of the message asking it. */
const CHOICE = /^\s*(?:[-*•]|➡️|\(?[A-Za-z0-9]{1,2}[.):])\s/;

/** A line that opens a letter to someone ("Hi Sam,"), and one that closes it ("Thanks,"). */
const GREETS = /^(?:hi|hey|hello|dear|good (?:morning|afternoon|evening)|hej|hejsa|kære|godmorgen)(?: [^\s,.!?:]+){0,4} ?[,!]?$/i;
const SIGNS = /^(?:(?:many )?thanks|thank you|cheers|best|(?:best|kind|warm) regards|regards|sincerely|tak|(?:mange|på forhånd) tak|mvh|(?:med )?venlig hilsen|(?:de bedste |bedste )?hilsner)[,.!]?(?: [^\s,.!?:]+){0,2}$/i;
/** What an agent asks you about a draft it has just shown, which may follow it with nothing in between. */
const OFFERS = /^(?:want me to|do you want|would you like|should i|shall i|ok(?:ay)? to|does (?:this|that|it)|skal jeg|vil du have)\b/i;

/**
 * A message without the words it drafted for someone else: what it quotes, and a letter from its greeting to its
 * sign-off. A question in there is for whoever it is sent to.
 */
function withoutDrafts(text: string) {
  let letter = false, signed = false;
  return text.split('\n').map((line) => {
    if (/^\s*>/.test(line)) return '';
    const l = line.replace(/[*_`#]+/g, '').trim();
    if (GREETS.test(l)) { letter = true; signed = false; return ''; }
    if (!letter) return line;
    // The name under a sign-off is still the letter; the paragraph after it is not.
    if ((signed && !l) || /^-{3,}$/.test(line.trim()) || OFFERS.test(l)) { letter = false; return line; }
    if (SIGNS.test(l)) signed = true;
    return '';
  }).join('\n');
}

/**
 * The question a message ends on, or null when it does not end on one. "Ends on": in its last paragraph, or with
 * nothing after it but the choices and one more paragraph (which is where an agent says what it would pick). A
 * question in a message it drafted for someone else is not one to you.
 */
export function questionOf(message: string | undefined): Ask | null {
  const text = withoutDrafts((message || '').replace(/```[\s\S]*?(```|$)/g, '\n\n'));
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  let others = 0;
  for (const p of paragraphs.reverse()) {
    const plain = p.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>❓]+/g, '');
    const asked = [...plain.matchAll(/[^.!?\n]*(?:\.\w[^.!?\n]*)*\?(?=[\s)"'”’:]|$)/g)].map((m) => m[0].trim()).filter((q) => /\p{L}.*\s.*\p{L}|\p{L}{3,}/u.test(q)).pop();
    if (asked) return { kind: 'chat', what: `asks: ${clip(asked)}` };
    if (!p.split('\n').every((l) => CHOICE.test(l) || !l.trim()) && ++others > 1) return null;
  }
  return null;
}
