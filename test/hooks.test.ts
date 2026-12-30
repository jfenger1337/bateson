// The wake-up hook and the CLI, run as Claude Code runs them: a child process with the hook's JSON on stdin.
// This test process stands in for Claude Code: its pid is in the scratch list of running sessions.
import { REPO, TMP, sessionOpen, reset, childEnv } from './setup.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import store from '../lib/store.ts';
import { own, checkoutOf, collect } from '../lib/delivery.ts';
import { stableNode, missingHooks, writeHooks, quoted } from '../lib/claude-settings.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

beforeEach(reset);

function item(owner?: string) {
  const res = store.send({ kind: 'review', bodyType: 'markdown', title: 'Plan for billing', note: 'Step 3.', body: 'Plan', source: { agent: 'claude-code', cwd: REPO, top: checkoutOf(REPO)!, repo: 'repo' } });
  const it = store.getItem(res.id)!;
  if (owner) own(it, { sessionId: owner, cwd: REPO });
  return it;
}

/** Run hooks/rewake.mjs (which runs rewake.ts) after a Bash call; resolves with how it exited and what it said. */
function rewake(stdout: string, command = 'bateson send --title "Plan" --file plan.md', env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, 'hooks', 'rewake.mjs')], { env: childEnv(env), cwd: REPO });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdin.end(JSON.stringify({
    hook_event_name: 'PostToolUse', session_id: 'S', cwd: REPO, transcript_path: path.join(TMP, 's.jsonl'),
    tool_name: 'Bash', tool_input: { command }, tool_response: { stdout },
  }));
  const done = new Promise<{ code: number | null; err: string }>((r) => child.on('exit', (code) => r({ code, err })));
  return { child, done };
}

async function until(fn: () => boolean, ms = 10_000) {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await sleep(100); }
}

test('the wake-up hook waits, then wakes its session with the answer', async () => {
  sessionOpen(process.pid, 'S');
  const it = item();
  const { done } = rewake(`queued ${it.id} v1\nThe user will see it in bateson.`);
  await until(() => !!store.waiter(store.getItem(it.id)!));
  assert.equal(store.readSession(store.getItem(it.id)!)?.sessionId, 'S', 'the item is tied to the session');
  store.decide(it.id, 1, { decision: 'approve' });
  const { code, err } = await done;
  assert.equal(code, 2);
  assert.match(err, new RegExp(`\\(${it.id}, v1\\)`));
});

test('with the output piped away, the hook finds what its session just sent', async () => {
  sessionOpen(process.pid, 'S');
  const it = item('S');
  const { done } = rewake('', 'bateson send --title "Plan" --file plan.md | tail -1');
  await until(() => !!store.waiter(store.getItem(it.id)!));
  store.decide(it.id, 1, { decision: 'approve' });
  assert.equal((await done).code, 2);
});

test('when its session moves on, the hook lets go and leaves the answer for whoever may take it', async () => {
  sessionOpen(process.pid, 'S');
  const it = item();
  // The hook looks at its session every tenth of a second here, not every two: it lets go after three misses.
  const { done } = rewake(`queued ${it.id} v1`, undefined, { BATESON_LOOK_EVERY: '0.1' });
  await until(() => !!store.waiter(store.getItem(it.id)!));
  sessionOpen(process.pid, 'S-after-clear'); // a /clear: same process, another conversation
  assert.equal((await done).code, 0);
  assert.equal(store.readWaiter(store.getItem(it.id)!), null, 'no waiter left behind');
  store.decide(it.id, 1, { decision: 'approve' });
  assert.equal(collect({ sessionId: 'S-after-clear', cwd: REPO }, 'test').length, 1);
});

/** The wait runs out after 0.3 s instead of hours, and the hook looks every tenth of a second, not every two, so it sees that at once. */
const QUICK_RENEWAL = { BATESON_REARM_AFTER: '0.3', BATESON_LOOK_EVERY: '0.1' };

test('before its time runs out, the hook wakes its session to renew the wait', async () => {
  sessionOpen(process.pid, 'S');
  const it = item();
  const { code, err } = await rewake(`queued ${it.id} v1`, undefined, QUICK_RENEWAL).done;
  assert.equal(code, 2);
  assert.match(err, new RegExp(`bateson rearm ${it.id}`));
  assert.equal(store.readWaiter(store.getItem(it.id)!), null, 'it let go before waking the session');

  // The session does as it is told; the hook starts again on that command and is woken by the answer.
  const out = cli(['rearm', it.id], { CLAUDE_CODE_SESSION_ID: 'S' });
  assert.equal(out[0], `waiting ${it.id} v1`);
  const again = rewake(out.join('\n'), `bateson rearm ${it.id}`);
  await until(() => !!store.waiter(store.getItem(it.id)!));
  store.decide(it.id, 1, { decision: 'approve' });
  const woken = await again.done;
  assert.equal(woken.code, 2);
  assert.match(woken.err, new RegExp(`\\(${it.id}, v1\\)`));
});

test('a question more than a day old is not renewed: the hook lets go quietly', async () => {
  sessionOpen(process.pid, 'S');
  const it = item();
  const file = path.join(it.dir, 'item.json');
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  json.versions[0].createdAt = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  fs.writeFileSync(file, JSON.stringify(json));
  const { code, err } = await rewake(`queued ${it.id} v1`, undefined, QUICK_RENEWAL).done;
  assert.equal(code, 0);
  assert.equal(err, '');
});

function cli(args: string[], env: Record<string, string>, input = '') {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), ...args], { env: childEnv(env), cwd: REPO, input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n');
}

test('bateson send ties the item to its session, from CLAUDE_CODE_SESSION_ID', () => {
  const out = cli(['send', '--title', 'Plan', '--note', 'n', '--stdin'], { CLAUDE_CODE_SESSION_ID: 'S1' }, 'body');
  const id = /queued (q_[a-z0-9]+)/.exec(out[0])![1];
  assert.equal(store.readSession(store.getItem(id)!)?.sessionId, 'S1');
  assert.match(out.at(-1)!, /bateson wait|End your turn/, 'what to do next is the last line');
});

test('an interview\'s summary goes without a note, anything else still needs one', () => {
  const q = (id: string) => ({ id, title: `${id}?`, body: 'b', options: [{ label: 'yes' }, { label: 'no' }], recommended: 0, recommendation: 'r' });
  const round = cli(['send', '--title', 'Plan', '--questions', '-'], {}, JSON.stringify({ questions: [q('Q1'), q('Q2')] }));
  const id = /queued (q_[a-z0-9]+)/.exec(round[0])![1];
  const summary = cli(['send', '--item', id, '--title', 'What we decided', '--stdin', '--type', 'markdown'], {}, '1. Yes.');
  assert.match(summary[0], new RegExp(`queued ${id} `));
  const plain = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), 'send', '--title', 'Plan', '--stdin'], { env: childEnv({}), cwd: REPO, input: 'body', encoding: 'utf8' });
  assert.notEqual(plain.status, 0);
  assert.match(plain.stderr, /--note is required/);
});

test('bateson send finds its session from the Claude Code process above it', () => {
  sessionOpen(process.pid, 'P');
  const out = cli(['send', '--title', 'Plan', '--note', 'n', '--stdin'], {}, 'body');
  const id = /queued (q_[a-z0-9]+)/.exec(out[0])![1];
  assert.equal(store.readSession(store.getItem(id)!)?.sessionId, 'P');
});

test('bateson inbox does not hand over another open session\'s answer', () => {
  sessionOpen(process.pid, 'P');
  const it = item('P');
  store.decide(it.id, 1, { decision: 'approve' });
  assert.match(cli(['inbox'], { CLAUDE_CODE_SESSION_ID: 'Q' }).join('\n'), /no responses/);
  assert.match(cli(['inbox'], { CLAUDE_CODE_SESSION_ID: 'P' }).join('\n'), new RegExp(it.id));
});

/** Run hooks/catchup.mjs (which runs catchup.ts) for session `sessionId` in REPO; what it tells the session ('' for nothing). */
function catchup(event: 'SessionStart' | 'UserPromptSubmit', sessionId: string, extra: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'catchup.mjs')], {
    env: childEnv(), cwd: REPO, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: event, session_id: sessionId, cwd: REPO, transcript_path: path.join(TMP, `${sessionId}.jsonl`), ...extra }),
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('a session starting in the repo never gets the answer of another session, even one that has ended', () => {
  const it = item('A'); // A is not in Claude Code's list of running sessions: it has ended
  store.decide(it.id, 1, { decision: 'approve' });
  for (const source of ['startup', 'resume', 'clear', 'compact']) {
    assert.doesNotMatch(catchup('SessionStart', 'B', { source }), new RegExp(it.id), `not on ${source}`);
  }
  assert.doesNotMatch(catchup('UserPromptSubmit', 'B', { prompt: 'carry on' }), new RegExp(it.id));
  assert.match(catchup('SessionStart', 'A', { source: 'resume' }), new RegExp(`\\(${it.id}, v1\\)`), 'resuming the session that asked gets it');
});

test('the session that asked gets its answer on its next prompt', () => {
  sessionOpen(process.pid, 'A');
  const it = item('A');
  store.decide(it.id, 1, { decision: 'approve' });
  assert.doesNotMatch(catchup('UserPromptSubmit', 'B', { prompt: 'hi' }), new RegExp(it.id));
  assert.match(catchup('UserPromptSubmit', 'A', { prompt: 'hi' }), new RegExp(`\\(${it.id}, v1\\)`));
  assert.doesNotMatch(catchup('UserPromptSubmit', 'A', { prompt: 'hi' }), new RegExp(it.id), 'once');
});

test('naming another open session\'s item does not make it this session\'s: the hook does not wait on it', async () => {
  sessionOpen(process.pid, 'P');
  const waiting = item('P');
  const out = cli(['rearm', waiting.id], { CLAUDE_CODE_SESSION_ID: 'S' }).join('\n');
  for (const command of [`bateson rearm ${waiting.id}`, `bateson draft ${waiting.id} --show`]) {
    const { code, err } = await rewake(out, command).done;
    assert.equal(code, 0, command);
    assert.equal(err, '');
    const now = store.getItem(waiting.id)!;
    assert.equal(store.readSession(now)?.sessionId, 'P', 'still the session that sent it');
    assert.equal(store.waiter(now), null);
  }
  // Answered: not handed to the session that named it either.
  const answered = item('P');
  store.decide(answered.id, 1, { decision: 'approve' });
  const { code, err } = await rewake('', `bateson rearm ${answered.id}`).done;
  assert.equal(code, 0);
  assert.equal(err, '');
  assert.equal(store.isDelivered(store.getItem(answered.id)!, 1), false);
});

test('bateson wait does not take another open session\'s answer', () => {
  sessionOpen(process.pid, 'P');
  const it = item('P');
  store.decide(it.id, 1, { decision: 'approve' });
  assert.match(cli(['wait', it.id, '--timeout', '1'], { CLAUDE_CODE_SESSION_ID: 'Q' }).join('\n'), /another session that is still open/);
  assert.equal(store.isDelivered(store.getItem(it.id)!, 1), false);
  assert.match(cli(['wait', it.id, '--timeout', '1'], { CLAUDE_CODE_SESSION_ID: 'P' }).join('\n'), new RegExp(`\\(${it.id}, v1\\)`));
});

test('bateson rearm hands over an answer that arrived meanwhile, but only to the session that asked', () => {
  sessionOpen(process.pid, 'P');
  const it = item('P');
  store.decide(it.id, 1, { decision: 'approve' });
  assert.match(cli(['rearm', it.id], { CLAUDE_CODE_SESSION_ID: 'Q' }).join('\n'), /not this session's to take/);
  assert.match(cli(['rearm', it.id], { CLAUDE_CODE_SESSION_ID: 'P' }).join('\n'), new RegExp(`\\(${it.id}, v1\\)`));
});

test('a hook whose Node is gone counts as missing', () => {
  const file = path.join(TMP, 'settings.json');
  writeHooks({ file });
  assert.deepEqual(missingHooks(file), []);
  const text = fs.readFileSync(file, 'utf8').replace(/"command": "\\"[^"\\]+\\"/g, '"command": "\\"/no/such/node\\"');
  fs.writeFileSync(file, text);
  assert.ok(missingHooks(file).includes('PostToolUse'));
});

test('hooks an install wrote before the launchers, pointing at the .ts files, still count as there', () => {
  const file = path.join(TMP, 'settings-legacy.json');
  writeHooks({ file });
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('.mjs\\"', '.ts\\"'));
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\.mjs/);
  assert.deepEqual(missingHooks(file), []);
  writeHooks({ file });
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /rewake\.mjs/, 'an install puts the launchers in their place');
  assert.doesNotMatch(text, /hooks\/\w+\.ts/, 'and leaves none of the old entries');
});

test('a reinstall from a checkout that moved takes the old checkout\'s hooks out, and leaves yours', () => {
  const file = path.join(TMP, 'settings-moved.json');
  writeHooks({ file });
  // The same install, made from a folder that is not this one any more, with a hook of yours added to one entry.
  const moved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const here = `${ROOT.replaceAll('\\', '/')}/hooks`;
  for (const entries of Object.values(moved.hooks) as { hooks: { command: string }[] }[][]) {
    for (const e of entries) for (const h of e.hooks) h.command = h.command.replace(here, '/old/place/bateson/hooks');
  }
  moved.hooks.Stop[0].hooks.push({ type: 'command', command: 'echo mine' });
  fs.writeFileSync(file, JSON.stringify(moved, null, 2));
  writeHooks({ file });
  const text = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /old\/place/);
  assert.match(text, /echo mine/);
  writeHooks({ file, uninstall: true });
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /hooks[\\/]\w+\.mjs/);
});

test('the hooks use a link to Node that survives an upgrade, where there is one', { skip: process.platform === 'win32' && 'a symlink needs Developer Mode on Windows' }, () => {
  const bin = path.join(TMP, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  assert.equal(stableNode(process.execPath, [bin]), path.join(bin, 'node'));
  assert.equal(stableNode(process.execPath, [path.join(TMP, 'nothing')]), process.execPath);
});

test('a hook that fails lets the session carry on, and writes it down', () => {
  // A queue where the sessions folder cannot be made (a file is in its way): the hook throws on the first write.
  const queue = path.join(TMP, 'broken-queue');
  fs.mkdirSync(queue, { recursive: true });
  fs.writeFileSync(path.join(queue, 'sessions'), '');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'catchup.mjs')], {
    env: childEnv({ BATESON_HOME: queue }), input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'x', cwd: REPO }), encoding: 'utf8',
  });
  assert.equal(r.status, 0, 'the session carries on');
  assert.equal(r.stdout, '', 'and is told nothing');
  assert.match(fs.readFileSync(path.join(queue, 'hooks.log'), 'utf8'), /catchup\.ts .*EEXIST|catchup\.ts .*ENOTDIR/);
});

/** Run hooks/ask.mjs before an AskUserQuestion call; what it printed, parsed, or null when it said nothing. */
function ask(questions: unknown, env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'ask.mjs')], {
    env: childEnv({ BATESON_DEBUG: '1', ...env }), cwd: REPO, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'S', cwd: REPO, tool_name: 'AskUserQuestion', tool_input: { questions } }),
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput as { permissionDecision: string; permissionDecisionReason: string } : null;
}
const asked = (question: string, header: string, multiSelect = false) => ({ question, header, multiSelect, options: [{ label: 'Sessions (Recommended)', description: 'Cookies.' }, { label: 'Tokens', description: 'JWT.' }] });
/** bateson's hooks are in Claude Code's settings, so a response can wake the session (lib/agent.ts canWake). */
function hooksInstalled() { writeHooks({ file: path.join(TMP, '.claude', 'settings.json') }); }

test('a round asked with Claude Code\'s own form goes to the queue, and the agent is told to wait for it', async () => {
  hooksInstalled();
  sessionOpen(process.pid, 'S');
  const out = ask([asked('Which auth should it use?', 'Auth'), asked('Where do sessions live', 'Storage')]);
  assert.equal(out?.permissionDecision, 'deny');
  const id = /bateson rearm (q_[a-z0-9]+)/.exec(out!.permissionDecisionReason)![1];
  const it = store.getItem(id)!;
  assert.equal(it.title, 'Auth, Storage');
  assert.equal(store.readSession(it)?.sessionId, 'S', 'the item is tied to the session that asked');
  const qs = store.readQuestions(it, store.currentVersion(it));
  assert.deepEqual(qs.map((q) => q.title), ['Which auth should it use?', 'Where do sessions live?']);
  // Claude Code has the agent put its pick first: here it stands in another place from one question to the next.
  assert.deepEqual(qs.map((q) => q.recommended), [1, 0]);
  assert.deepEqual(qs.map((q) => q.options[q.recommended!]), Array(2).fill({ label: 'Sessions', description: 'Cookies.' }), 'and is still the one it picked');
  // The command it is told to run starts the wake-up hook, which hands over the answers.
  const { done } = rewake(cli(['rearm', id], { CLAUDE_CODE_SESSION_ID: 'S' }).join('\n'), `bateson rearm ${id}`);
  await until(() => !!store.waiter(store.getItem(id)!));
  store.decide(id, 1, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 0 }] });
  const { code, err } = await done;
  assert.equal(code, 2);
  assert.match(err, /Q1 Which auth should it use\?: .*Tokens/);
});

test('the terminal keeps its form for one question, for pick-several, and when the setting is off', () => {
  hooksInstalled();
  sessionOpen(process.pid, 'S');
  assert.equal(ask([asked('Which auth should it use?', 'Auth')]), null, 'one question is asked in chat');
  assert.equal(ask([asked('Which auth should it use?', 'Auth'), asked('Which stores?', 'Stores', true)]), null, 'a round cannot show pick-several');
  store.writeConfig({ terminalQuestions: false });
  try { assert.equal(ask([asked('A?', 'A'), asked('B?', 'B')]), null); } finally { store.writeConfig({ terminalQuestions: true }); }
  assert.equal(ask([asked('A?', 'A'), asked('B?', 'B')], { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), null, 'nothing can wake a headless run');
  assert.equal(store.allQueued().length, 0);
});

test('settings kept elsewhere behind a link: the file it points to is changed, the link stays, and so does who may read it', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'linked-'));
  const real = path.join(dir, 'dotfiles-settings.json');
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(real, '{}\n', { mode: 0o600 });
  fs.chmodSync(real, 0o600);
  fs.symlinkSync(real, file);
  writeHooks({ file });
  assert.ok(fs.lstatSync(file).isSymbolicLink(), 'still a link');
  assert.match(fs.readFileSync(real, 'utf8'), /rewake/);
  assert.equal(fs.statSync(real).mode & 0o777, 0o600);
  writeHooks({ file, uninstall: true });
  assert.ok(fs.lstatSync(file).isSymbolicLink(), 'still a link after uninstall');
  assert.doesNotMatch(fs.readFileSync(real, 'utf8'), /rewake/);
});

test('a path with $, ` or " in it reaches a hook command as written, not run by the shell', { skip: process.platform === 'win32' }, () => {
  const odd = '/tmp/a $HOME `id` "q" \\x';
  const out = spawnSync('sh', ['-c', `printf %s ${quoted(odd)}`], { encoding: 'utf8' }).stdout;
  assert.equal(out, odd);
  assert.equal(quoted('/plain/path'), '"/plain/path"', 'a plain path is quoted as before');
});
