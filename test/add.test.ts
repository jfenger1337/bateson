// Questions added to a round the reviewer is on (`bateson add`): what they have answered stands, the agent goes on
// waiting, and questions that came too late to be seen are never taken as answered.
import { REPO, TMP, sessionOpen, reset, childEnv } from './setup.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import store from '../lib/store.ts';
import type { Question } from '../lib/types.ts';
import { own, reachOf } from '../lib/delivery.ts';
import { formatDecision, formatEarly } from '../lib/kinds.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
beforeEach(reset);

const q = (id: string, title: string, more: Partial<Question> = {}): Question => ({ id, title, options: [{ label: 'Yes' }, { label: 'No' }], recommended: 0, ...more });
const ids = (id: string) => { const it = store.getItem(id)!; return store.readQuestions(it, store.currentVersion(it)).map((x) => x.id); };

function round(owner?: string) {
  const { id, n } = store.send({ kind: 'decision', bodyType: 'questions', title: 'Team accounts', source: { agent: 'claude-code', cwd: REPO, repo: 'repo' },
    body: { questions: [q('Q1', 'Can members invite?', { opens: true }), q('Q2', 'Is there a seat limit?')] } });
  if (owner) own(store.getItem(id)!, { sessionId: owner, cwd: REPO });
  return { id, n };
}

function add(id: string, questions: unknown, env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), 'add', id, '--questions', '-'], { env: childEnv(env), cwd: REPO, encoding: 'utf8', input: JSON.stringify({ questions }) });
}

test('added questions come after the ones there, and a decision on the round as it was opened still lands', () => {
  const { id, n } = round();
  const before = store.currentVersion(store.getItem(id)!);
  const r = add(id, [q('Q3', 'Do invites expire?', { added: 'made up' })]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^waiting ${id} v${n}\n`), 'the line the wake-up hook reads');
  assert.deepEqual(ids(id), ['Q1', 'Q2', 'Q3']);
  const item = store.getItem(id)!;
  assert.deepEqual(store.currentVersion(item), before, 'the version is the one on screen');
  const added = store.readQuestions(item, before)[2].added!;
  assert.ok(Date.parse(added) > 0, 'marked with when, by bateson');
  store.decide(id, n, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 1 }, { id: 'Q3', choice: 0 }] }, { at: before.createdAt });
  assert.match(formatDecision(store.getItem(id)!, n)!, /Q3 Do invites expire\?: Yes/);
});

test('a question that came as the round was sent is told as unseen, not as accepted or skipped', () => {
  const { id, n } = round();
  store.addQuestions(id, [q('Q3', 'Do invites expire?')]);
  store.decide(id, n, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 1 }] });
  const msg = formatDecision(store.getItem(id)!, n)!;
  assert.match(msg, /Q3 Do invites expire\? went unanswered\. You added it while .* was answering/);
  assert.doesNotMatch(msg, /sent this round early/);
  assert.doesNotMatch(msg, /act on the answers now/);
});

test('added after the round was sent: nothing is added, and the session that asked gets the answers there', () => {
  sessionOpen(process.pid, 'S');
  const { id, n } = round('S');
  store.decide(id, n, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 1 }] });
  const r = add(id, [q('Q3', 'Do invites expire?')], { CLAUDE_CODE_SESSION_ID: 'S' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /sent the round before these questions could be seen/);
  assert.match(r.stdout, /Q1 Can members invite\?: Yes/);
  assert.deepEqual(ids(id), ['Q1', 'Q2']);
});

test('what cannot be added is refused, and leaves the round as it was', () => {
  sessionOpen(process.pid, 'S');
  const { id } = round('S');
  const mine = { CLAUDE_CODE_SESSION_ID: 'S' };
  assert.match(add(id, [q('Q2', 'Again?')], mine).stderr, /already has a question Q2.*it has Q1, Q2/);
  assert.match(add(id, [q('Q3', 'No question mark')], mine).stderr, /ends in a question mark/);
  assert.match(add(id, [q('Q3', 'Fine?')], { CLAUDE_CODE_SESSION_ID: 'T' }).stderr, /not yours to add to/);
  const plan = store.send({ kind: 'review', bodyType: 'markdown', title: 'Plan', note: 'n', body: 'p', source: {} });
  assert.throws(() => store.addQuestions(plan.id, [q('Q1', 'Fine?')]), /not an interview round/);
  assert.deepEqual(ids(id), ['Q1', 'Q2']);
  store.withdraw(store.getItem(id)!);
  assert.throws(() => store.addQuestions(id, [q('Q3', 'Fine?')]), /was cancelled/);
});

test('a drafted follow-up that is added is no longer a draft', () => {
  const { id, n } = round();
  store.saveDraft(id, [q('Q3', 'Do invites expire?'), q('Q4', 'Who pays?')]);
  store.addQuestions(id, [q('Q3', 'Do invites expire?')]);
  assert.deepEqual(store.readDraft(store.getItem(id)!, n)!.questions.map((x) => x.id), ['Q4']);
});

test('files of added questions never take the name of one the round has', () => {
  const { id, n } = round();
  const dir = fs.mkdtempSync(path.join(TMP, 'sounds-'));
  for (const [k, text] of [['Q3', 'first'], ['Q4', 'second']]) {
    fs.writeFileSync(path.join(dir, 'ping.wav'), text);
    const r = add(id, [{ ...q(k, 'This sound?'), show: path.join(dir, 'ping.wav') }]);
    assert.equal(r.status, 0, r.stderr);
  }
  const it = store.getItem(id)!;
  const read = (name: string) => fs.readFileSync(store.attachmentFile(it, n, name)!.file, 'utf8');
  const shown = store.readQuestions(it, store.currentVersion(it)).slice(2).map((x) => (x.show![0] as { audio: string }).audio);
  assert.deepEqual(shown.map(read), ['first', 'second']);
});

test('an early answer names what is still open, and its agent counts as waiting while it writes the follow-ups', () => {
  const { id, n } = round('S');
  const at = (status: string) => fs.writeFileSync(path.join(process.env.BATESON_CLAUDE_DIR!, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'S', status }));
  at('busy');
  assert.equal(reachOf(store.getItem(id)!), 'its-session', 'busy with something else');
  store.saveEarly(id, n, { id: 'Q1', choice: 0 });
  const answers = store.unreportedEarly(store.getItem(id)!, n);
  const msg = formatEarly(store.getItem(id)!, n, answers);
  assert.match(msg, /do not have yet: Q2 Is there a seat limit\?/);
  assert.match(msg, new RegExp(`bateson add ${id} --questions -`));
  assert.match(msg, /ids on from Q2/);
  store.markEarlyReported(store.getItem(id)!, n, ['Q1']);
  assert.equal(reachOf(store.getItem(id)!), 'waiting');
  at('idle');
  assert.equal(reachOf(store.getItem(id)!), 'its-session', 'it ended its turn without taking up the wait');
});

test('after an add the wake-up hook goes on waiting for the whole round, and a git add in a folder called bateson starts none', async () => {
  sessionOpen(process.pid, 'S');
  const { id, n } = round('S');
  const hook = (command: string, stdout: string) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'hooks', 'rewake.mjs')], { env: childEnv(), cwd: REPO });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.stdin.end(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 'S', cwd: REPO, tool_name: 'Bash', tool_input: { command }, tool_response: { stdout } }));
    return new Promise<{ code: number | null; err: string }>((r) => child.on('exit', (code) => r({ code, err })));
  };
  assert.equal((await hook('cd ~/bateson && git add .', '')).code, 0);
  const r = add(id, [q('Q3', 'Do invites expire?')], { CLAUDE_CODE_SESSION_ID: 'S' });
  const done = hook(`bateson add ${id} --questions - <<'EOF'`, r.stdout);
  for (let i = 0; i < 100 && !store.waiter(store.getItem(id)!); i++) await new Promise((ok) => setTimeout(ok, 100));
  store.decide(id, n, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 1 }, { id: 'Q3', choice: 1 }] });
  const { code, err } = await done;
  assert.equal(code, 2);
  assert.match(err, /Q3 Do invites expire\?: No/);
});
