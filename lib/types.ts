// What the server sends the app: the one contract. lib/view.ts builds it and web/src reads it; `npm run typecheck`
// checks both sides against it.

export type BodyType = 'markdown' | 'text' | 'diff' | 'questions' | 'findings';
export type KindName = 'review' | 'interview' | 'findings';
export type DecisionName = 'approve' | 'send-back' | 'drop' | 'answer' | 'findings';

/** The thing a question is about, shown with it or with an option: an attached image, recording or sound, lines of
 * code, a live local page, copy as text or markdown, or a component as HTML (rendered in a sandbox). */
export type Show =
  | { image: string } | { video: string } | { audio: string } | { file: string; start: number; lines: string[] } | { url: string }
  | { text: string } | { markdown: string } | { html: string };
export interface Option { label: string; description?: string; show?: Show[] }
/** `added`: when it was added to a round already waiting (`bateson add`); the questions added together share it. */
export interface Question { id: string; title: string; body?: string; options: Option[]; recommended?: number; recommendation?: string; opens?: boolean; show?: Show[]; added?: string }
export interface Round { questions: Question[] }

/** `images`: screenshots pasted into your own answer, by name (lib/store.ts savePasted). */
export interface Answer { id: string; choice: number | null; other?: string; images?: string[]; accepted?: boolean }

export interface Anchor {
  kind: 'text' | 'item';
  quote?: string;
  prefix?: string;
  suffix?: string;
  start?: number;
  end?: number;
  file?: string;
  line?: number;
  side?: 'old' | 'new';
  /** On an interview round: the question whose words the passage is in (its title and body). */
  question?: string;
}
/** `replyTo`: this answers the agent's reply to a comment on the version before, by that comment's id (a kept finding's: "F1"). */
export interface Comment { id: string; anchor: Anchor; text: string; replyTo?: string }
/** `answered`: the comment asked a question, and the reply answers it; nothing needed to change (`addressed` is false). */
export interface Reply { comment: number | string; addressed: boolean; answered?: boolean; text: string }

export interface Finding {
  id: string; title: string; severity: 'high' | 'medium' | 'low'; body: string; fix?: string;
  file?: string; line?: number; excerpt?: { start: number; lines: string[] };
  /** Pictures of what the finding is about (a screenshot of the bug, before and after), by the name they are attached under. */
  images?: string[];
}
export interface Mark { id: string; mark: 'keep' | 'dismiss'; reason?: string; comment?: string }

export interface Decision { decision: DecisionName; comments?: Comment[]; answers?: Answer[]; marks?: Mark[]; decidedAt?: string }


export interface Version {
  n: number;
  bodyType: BodyType;
  note?: string;
  createdAt: string;
  replaced: boolean;
  body: string | Round | { findings: Finding[] };
  files: string[];
}

/** Where an item was sent from: the folder, its checkout, the repository's name and the branch. */
export interface Source { agent?: string; cwd?: string; top?: string; repo?: string; branch?: string }

/** What was asked of the version before, each with the agent's reply in this one. */
export interface Asked { id: string; text: string; anchor: Anchor; title?: string; reply: Reply | null }

/** An item's colour: given once when it arrives, one that no waiting item has, and kept through every round. */
export type Hue = 'slate' | 'terracotta' | 'moss' | 'plum' | 'ochre';

export interface Item {
  id: string;
  hue: Hue;
  /** Which view shows it, and which decisions it takes. */
  kind: KindName;
  /** The decisions this item takes, each with what it is called once made ("Approved"). */
  decisions: Partial<Record<DecisionName, string>>;
  title: string;
  source?: Source;
  createdAt: string;
  version: Version;
  /** On a revision: the version before, and what you asked of it with the agent's replies. */
  previous: { n: number; bodyType: BodyType; body: string; comments: Asked[] } | null;
  history: { n: number; title?: string; note?: string; bodyType: BodyType; body?: Round; decision: Decision | null }[];
  waiting: boolean;
  /**
   * Where your decision goes: 'waiting', an agent is waiting and wakes with it; 'its-session', the session that
   * asked is open but stopped waiting, and gets it when you next write there; 'ended', that session has
   * ended, and gets it only if it is resumed (or an agent in its repository runs `bateson inbox`).
   */
  reach: 'waiting' | 'its-session' | 'ended';
  /** What opens this item's files by their address (lib/key.ts fileToken): the server adds it to the item in front. */
  fileToken?: string;
  /** What you had done on this version without sending it, as a page last saved it: added like fileToken. */
  kept?: Kept;
}

/**
 * What you have done on a version but not sent: answers picked, findings marked, comments written, each under the
 * page's own name for it (web/src/lib/kept.ts). `savedAt` is when the page saved it, so the newest copy wins.
 */
export interface Kept { savedAt: number; values: Record<string, unknown> }

/**
 * An item in the queue, as the list of what is next shows it. `what`: what it is, in a word or two ("4 questions").
 * `at`: when its version arrived. `later`: you put it off.
 */
export interface QueueRow {
  id: string; n: number; title: string; kind: KindName; repo?: string; waiting: boolean;
  hue: Hue; what: string; at: string; reach: Item['reach']; later: boolean;
}

/** How an agent waits on you in its own terminal: a permission prompt, its question form, a plan to approve, or a question its turn ended on. */
export type StuckKind = 'permission' | 'question' | 'plan' | 'chat';
/** An agent waiting on you in its own terminal. bateson only says so: the answer is given there. `what` reads on from its name. */
export interface Stuck { sessionId: string; repo: string; title?: string; kind: StuckKind; what: string; since: string }

export interface Config {
  name: string;
  blocked: 'notify' | 'notify-forward' | 'none';
  sound: boolean;
  hotkey: 'ctrl+option+space' | 'option+q' | 'cmd+shift+space' | 'off';
  undoSeconds: number;
  stopCheck: boolean;
  /** Two or more questions an agent asks with Claude Code's own form (AskUserQuestion) come to the queue instead (hooks/ask.ts). */
  terminalQuestions: boolean;
  /** Say when an agent is waiting on you in its own terminal (lib/store.ts stuck). */
  terminalWaits: boolean;
  theme: 'system' | 'light' | 'dark';
  /** Full or reduced motion, or the system's. Full plays the animations even when the system asks for reduced motion. */
  motion: 'system' | 'full' | 'reduced';
  /** The panel beside a question, for what it shows. Off, every question is centred and asked in words only. */
  preview: boolean;
  bring: { decisions: boolean; plans: boolean; findings: boolean; code: boolean };
  /** Once a day, ask GitHub whether there is a newer version (lib/update.ts). Nothing of theirs is sent. */
  updates: boolean;
}

/**
 * Where updating bateson stands (lib/update.ts, ~/.bateson/update.json). 'available': a new version that can be
 * installed from the app; 'blocked': one that cannot, because the checkout has changed files, or commits of its own
 * that do not fit on the new version (`reason`); 'updating' (`step`); 'failed': it went back to the version before (`reason`); 'restart': updated,
 * but the server was started by hand and has to be started again.
 */
export interface UpdateView {
  state: 'current' | 'available' | 'blocked' | 'updating' | 'failed' | 'restart';
  checkedAt?: string;
  /** The new commits, newest first, at most 30, and how many more there are. */
  changes: { hash: string; subject: string }[];
  more: number;
  /** With 'available': how many commits of its own the checkout has, which the update moves onto the new version. */
  own?: number;
  reason?: string;
  step?: string;
  /** The last check could not reach GitHub. */
  error?: string;
  updatedAt?: string;
  /** Said after an update: what did not work, such as rebuilding the Mac app. */
  note?: string;
  /** The commit this server runs and when it was made: none where bateson is not a git checkout. */
  version?: { hash: string; date: string };
}

export interface State {
  reviewer: string;
  queue: QueueRow[];
  current: Item | null;
  config: Config;
  writing: { id: string; title: string; next: number; sessionId?: string }[];
  /** Items their agent cancelled in the last ten minutes, because you called them off in its terminal. */
  cancelled: { id: string; title: string; at: string }[];
  agents: { sessionId: string; repo: string; title?: string; since: string }[];
  /** Agents waiting on you in their own terminals, the longest wait first. */
  stuck: Stuck[];
  /** Interviews (/ama) you have answered, newest first, and when the last round was answered. */
  amas: { id: string; title: string; repo?: string; at: string }[];
  update: UpdateView;
}

export interface Summary {
  count: number;
  config: Config;
  waiting: { id: string; n: number; title: string; repo?: string }[];
  stuck: Stuck[];
}
