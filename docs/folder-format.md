# The folder format

The queue is plain files in `~/.bateson/` (or `$BATESON_HOME`). This is the contract: any producer can write an item, and the app, the hooks and the CLI all read the same files. `lib/store.ts` is the reference implementation.

```
~/.bateson/
  items/<id>/                 waiting, or decided but not yet received by an agent
    item.json                 written by the producer
    session.json              the agent session that sent it: { agent, sessionId, cwd, transcriptPath } (written by
                              `bateson send` and the rewake hook). While that session runs, only it gets the decision.
    waiter.json               a live hook waiting on it: { pid, sessionId, n }. The hook touches it every 2 seconds;
                              one untouched for 15 seconds counts as gone.
    later.json                put off with Later: { at }
    withdrawn.json            its agent cancelled it (`bateson cancel`), because you called it off in chat: { at, by, n }.
                              The item is filed under done, the app refuses a decision on it, and an answer given
                              before it was cancelled is marked delivered so nothing hands it on. A next version
                              sent with `--item` removes it and puts the item back in the queue.
    v<N>/
      body.md | body.txt | body.diff | body.json
      files/                  attachments
      kept.json               what the reviewer has done on this version and not sent: { at, savedAt, values }, the page's
                              own (web/src/lib/kept.ts). Gone once it is decided, or the version is replaced
      replies.json            on a revision: the agent's answer to each comment on the version before
      decision.json           written by the reviewer
      delivered.json          written when an agent was handed the decision: { at, by, sessionId?, transcript? }
      confirmed.json          a wake-up's delivery was found in its session's transcript
      redelivered.json        a wake-up's delivery was not, and the decision was handed over again (once)
  done/<id>/                  the same layout, once delivered
  pasted/<id>/v<N>/<name>     screenshots pasted or dropped into your own answer. Kept outside the item's folder, so
                              the path the agent is given still holds once the item is filed under done.
  recent/<id>.json            { at }: the item's decision was handed to an agent at that time, or its agent cancelled it.
                              Removed after a day. The hooks look only at these for a wake-up that was lost, and the
                              server for who is writing a next round and what was just cancelled, instead of at every
                              item (lib/store.ts)
  cache/overrides.json        what new sessions are told of your overrides, per checkout, kept until a decision is
                              added (lib/recall.ts). Worked out again when it is missing: safe to delete
  cache/decisions.json        every decision on record as `bateson recall` reads them, kept the same way, so a recall
                              reads one file and not every item. Safe to delete
  key                         the server's key (lib/key.ts): who sends it is answered. Yours alone to read
  hue.json                    { last }: the colour the newest item was given, so the next one takes the next in turn
  hooks.log                   one line per hook error (the hooks never stop a session to report one)
  server.log                  the server's output, when it runs at login
  server.error                why the server cannot start (a Node too old for it), for the Mac app; gone once it starts
  server.pid                  on Windows, scripts/keepalive.ts while it keeps the server running
  update.json                 where updating bateson stands: the new version's changes, a step, or why it cannot (lib/update.ts)
```

`<id>` matches `q_[a-z0-9]+`.

## item.json

```json
{
  "id": "q_8ni4c25ade7",
  "kind": "decision",
  "title": "Auth for the admin area",
  "createdAt": "2026-11-08T19:41:47.821Z",
  "updatedAt": "2026-11-08T19:41:47.821Z",
  "source": { "agent": "claude-code", "cwd": "/Users/you/Documents/app", "repo": "app", "branch": "main" },
  "versions": [
    { "n": 1, "bodyType": "questions", "title": "Auth for the admin area", "note": "Q1 is the real one.", "createdAt": "..." }
  ]
}
```

- `kind` is `review` or `decision`.
- `source.agent` is the agent that sent it: `claude-code`, or `unknown` when the command cannot tell. Other producers write their own name.
- `bodyType` is `markdown`, `text`, `diff`, `questions` or `findings`. The body file's extension follows from it (`md`, `txt`, `diff`, `json`, `json`).
- A new version appends to `versions`. If the last version has no `decision.json`, it is replaced in place instead, and `replaced: true` is set on the new one.

## body.json (questions)

```json
{ "questions": [ { "id": "Q1", "title": "...", "body": "markdown", "options": [ { "label": "...", "description": "..." } ], "recommended": 0 } ] }
```

An answer that goes against the recommendation (another option, or your own) reaches the agent as you go past it. With `"opens": true` on the question, so does any other answer to it. One with `added` (a time) was put in the round while it waited, by `bateson add`; those added together share it. Adding rewrites `body.json` and leaves an `added-<id>.json` beside it, which tells the app to look: the version keeps its number and its `createdAt`, so your answers so far, and a decision on it, still count. A question that came as you sent the round has no answer, and the agent is told it may not have been seen.

## body.json (findings)

```json
{ "findings": [ { "id": "F1", "title": "...", "severity": "high" | "medium" | "low", "body": "markdown", "fix": "optional markdown",
                  "file": "src/a.ts", "line": 42, "excerpt": { "start": 36, "lines": ["...", "..."] } } ] }
```

Sorted highest severity first and numbered by the CLI, which also captures `excerpt`, the lines around `line` as they were when sent.

## decision.json

```json
{ "decision": "approve" | "send-back" | "drop" | "answer" | "findings", "decidedAt": "...", "versionAt": "...",
  "comments": [ { "id": "...", "text": "...", "anchor": { "kind": "text" | "item", "quote": "...", "prefix": "...", "suffix": "...", "start": 0, "end": 10, "file": "src/a.ts", "line": 42, "side": "new", "question": "Q2" }, "replyTo": "..." } ],
  "answers":  [ { "id": "Q1", "choice": 0, "accepted": true }, { "id": "Q2", "choice": null, "other": "free text", "images": ["mwkr151s469fe0.png"] } ] }
```

An answer's `images` name screenshots in `pasted/<id>/v<N>/`; the agent is told each one's full path and opens it. Your own answer can be a screenshot alone, with `other` empty.

`versionAt` is the `createdAt` of the version the reviewer decided. A version replaced in place keeps its number, so a decision whose `versionAt` is not the version's `createdAt` was made on the text it replaced, and does not count (a decision without `versionAt` is taken as it is). `comments` come with `send-back`, and may come with `answer`: there each is on a passage of a question's words (its title and body), and its anchor's `question` names it; the agent is told to ask again any question a comment undermines. A comment with `replyTo` is a reply to the agent's answer to a comment on the version before: it holds that comment's `id` (a kept finding's id after findings), and the agent is told both with it. `answers` come with `answer` (a round sent with Send now leaves out the questions not answered yet; the agent asks them again), and with `findings` the marks: `"marks": [ { "id": "F1", "mark": "keep", "comment": "..." }, { "id": "F2", "mark": "dismiss", "reason": "..." } ]`. A finding with no mark counts as kept. The version after it answers each kept finding by id in `replies.json`.

## Writing an item without the CLI

1. Make `items/<id>/v1/`.
2. Write the body.
3. Write `item.json` last, atomically: write a temp file, then rename it. The app ignores a folder until `item.json` exists.

## replies.json

A version sent after a send-back answers every comment on the version before it, numbered in the order the agent was told them (1-based). So does whatever an agent sends after an interview round that came with comments (the next round, or the summary): `--done` there means the comment changed the round, `--not` that it changed nothing.

```json
[ { "comment": 1, "addressed": true, "text": "Moved to Tuesday." },
  { "comment": 2, "addressed": false, "text": "Kept out: passkeys need the new auth library." },
  { "comment": 3, "addressed": false, "answered": true, "text": "Yes, the FAQ says so in section 3.8." } ]
```

The CLI writes it from `--done "1: ..."`, `--not "2: ..."` and `--answered "3: ..."` (a comment that asked a question: answered, nothing changed), and refuses a revision that leaves a comment unanswered. The app shows the revision with what is new since the version before marked, and each comment with its answer in the margin beside it (one line under its passage on a narrow window or a diff), where you can reply to it. What changed has a bar beside it, strong for the open comment's change; a sentence changed inside a paragraph is underlined too. An answer that changed nothing against the comment says so. After a round, the comments and their answers are a page of their own before the first question of the next round, or show under the summary, each with the question it was in.

## config.json

Settings, written by the app's settings page (⌘, or Ctrl+,) and read by the app, the Mac shell and the hooks. Agents may change it too. Missing keys take these defaults:

```json
{
  "name": "",                     // what agents call you ("Sam reviews it first"); empty: "the user". BATESON_REVIEWER overrides it
  "blocked": "notify",            // when a session is blocked on you: "notify" | "notify-forward" | "none"
  "sound": true,                  // notification sound
  "hotkey": "ctrl+option+space",  // "ctrl+option+space" | "option+q" | "cmd+shift+space" | "off" (Mac app only)
  "undoSeconds": 4,               // how long a decision can be undone before the agent hears it
  "stopCheck": true,              // remind agents, on turns you did not start, that your calls go to the queue (hooks/remind.ts)
  "terminalQuestions": true,      // two or more questions an agent asks with Claude Code's own form (AskUserQuestion) come to the queue instead (hooks/ask.ts)
  "terminalWaits": true,          // say when an agent is waiting on you in its own terminal: a permission prompt, a question (hooks/stuck.ts)
  "bring": { "decisions": true, "plans": false, "findings": false, "code": false }, // what agents send you (Settings or /setup-bateson)
  "theme": "system",              // "system" | "light" | "dark"
  "motion": "system",             // "system" | "full" | "reduced"; full plays the animations even when the system asks for reduced motion
  "preview": false,               // the panel beside a question for its `show`; off, questions are centred and `bateson send` refuses pictures on them
  "updates": true                 // once a day, ask GitHub whether there is a newer version; nothing is installed until you press Update
}
```

## sessions/

`sessions/<session id>.json`: `{ sessionId, cwd, repo, state: "working" | "idle", at, since, heard }`. Written by the hooks, so the empty queue can show which agents are at work. `heard` is the `bring` setting the session was last told; when it changes, the session hears what changed on its next prompt (`hooks/catchup.ts`). `asks`, `{ kind, what, at }`, is what the session last asked you in its own terminal: a `permission`, a `question` form, a `plan` to approve, or a question its turn ended on (`chat`). It counts only while Claude Code says the session is waiting or, for `chat`, between turns, and goes with the session's next prompt or turn.

`sessions/<session id>.tree`: the repository's HEAD and every changed or untracked file with its status, modified time and size, recorded when a session starts and when a turn ends (`lib/worktree.ts`). The reminder (`hooks/remind.ts`) compares against it, so edits made through the shell count as much as the Edit tool's. Removed after a day.
