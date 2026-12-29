// A revision answers each comment on the version before: changed it (--done), kept it (--not), or, for a comment
// that asked a question, answered it (--answered). The app shows which, and the agent is told it can.
import { REPO, reset, childEnv } from './setup.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import store from '../lib/store.ts';
import { checkDecision, formatDecision, kindOf, previousOf, toAnswer } from '../lib/kinds.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
beforeEach(reset);

function cli(args: string[]) {
  return spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), ...args], { env: childEnv({ BATESON_NO_OPEN: '1' }), cwd: REPO, encoding: 'utf8' });
}

function sentBack(bodyType: 'markdown' | 'findings' = 'markdown') {
  const body = bodyType === 'markdown' ? 'One. Two. Three.' : { findings: [{ id: 'F1', title: 'A', severity: 'high' as const, body: '' }] };
  const res = store.send({ kind: 'review', bodyType, title: 'Plan', note: 'n', body, source: { cwd: REPO } });
  if (bodyType === 'markdown') {
    const q = (quote: string) => ({ kind: 'text' as const, quote });
    store.decide(res.id, 1, { decision: 'send-back', comments: [
      { id: 'a', anchor: q('One.'), text: 'shorter' }, { id: 'b', anchor: q('Two.'), text: 'drop it' }, { id: 'c', anchor: q('Three.'), text: 'is this legal?' },
    ] });
  } else store.decide(res.id, 1, { decision: 'findings', marks: [{ id: 'F1', mark: 'keep' }] });
  return res.id;
}

test('a question comment is answered: stored as answered, nothing changed, and the agent is told it may', () => {
  const id = sentBack();
  assert.match(formatDecision(store.getItem(id)!, 1)!, /--answered "3: the answer"/);
  fs.writeFileSync(path.join(REPO, 'v2.md'), 'One. Two. Three.');
  const r = cli(['send', '--item', id, '--note', 'n', '--file', 'v2.md', '--done', '1: Shorter.', '--not', '2: Kept, it is needed.', '--answered', '3: Yes, FAQ 3.8.']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(store.readReplies(store.getItem(id)!, 2), [
    { comment: 1, addressed: true, text: 'Shorter.' },
    { comment: 2, addressed: false, text: 'Kept, it is needed.' },
    { comment: 3, addressed: false, answered: true, text: 'Yes, FAQ 3.8.' },
  ]);
});

test('a missing answer names --answered, and a finding cannot be answered', () => {
  const id = sentBack();
  fs.writeFileSync(path.join(REPO, 'v2.md'), 'One.');
  const r = cli(['send', '--item', id, '--note', 'n', '--file', 'v2.md', '--done', '1: x', '--done', '2: y']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--answered "<n>: the answer" for a question\) for 3/);
  const f = sentBack('findings');
  const r2 = cli(['send', '--item', f, '--note', 'n', '--file', 'v2.md', '--answered', 'F1: it is fine']);
  assert.notEqual(r2.status, 0);
  assert.match(r2.stderr, /fixed or not: answer it with --done or --not/);
});

// A comment on an interview round's words is answered by whatever comes next on the interview, as a review comment
// is: the next round or the summary. The app shows each with the question it was in.
function commentedRound() {
  const opt = (label: string) => ({ label });
  const res = store.send({ kind: 'decision', bodyType: 'questions', title: 'Skills', source: { cwd: REPO }, body: { questions: [
    { id: 'Q1', title: 'What is it for?', options: [opt('A POC'), opt('A demo')], recommended: 0 },
    { id: 'Q2', title: 'Where should the skill live?', body: 'In the PO Kit (branch feature/po-plugin).', options: [opt('PO Kit'), opt('rest')], recommended: 0 },
  ] } });
  store.decide(res.id, 1, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 0 }],
    comments: [{ id: 'k', anchor: { kind: 'text', quote: 'branch feature/po-plugin', question: 'Q2' }, text: 'It is on main now.' }] });
  return res.id;
}

test('a comment on a round is answered by the next round, and comes along with it for the app', () => {
  const id = commentedRound();
  assert.match(formatDecision(store.getItem(id)!, 1)!, /answers each comment by its number[\s\S]*--done "1: what you changed"/);
  const next = JSON.stringify({ questions: [
    { id: 'Q3', title: 'Should the PO Kit on main hold it?', options: [{ label: 'Yes' }], recommended: 0 },
    { id: 'Q4', title: 'Should it work in Codex too?', options: [{ label: 'Yes' }], recommended: 0 },
  ] });
  const bare = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), 'send', '--item', id, '--questions', '-'], { env: childEnv({ BATESON_NO_OPEN: '1' }), cwd: REPO, encoding: 'utf8', input: next });
  assert.notEqual(bare.status, 0);
  assert.match(bare.stderr, /answer every comment/);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), 'send', '--item', id, '--questions', '-', '--done', '1: Q2 asked again as Q3, on main.'], { env: childEnv({ BATESON_NO_OPEN: '1' }), cwd: REPO, encoding: 'utf8', input: next });
  assert.equal(r.status, 0, r.stderr);
  const item = store.getItem(id)!;
  const prev = previousOf(item, store.currentVersion(item))!;
  assert.equal(prev.bodyType, 'questions');
  assert.equal(prev.comments.length, 1);
  assert.equal(prev.comments[0].title, 'Q2 Where should the skill live?');
  assert.deepEqual(prev.comments[0].reply, { comment: 1, addressed: true, text: 'Q2 asked again as Q3, on main.' });
});

test('a round without comments asks nothing of the next one', () => {
  const opt = (label: string) => ({ label });
  const res = store.send({ kind: 'decision', bodyType: 'questions', title: 'T', source: { cwd: REPO }, body: { questions: [
    { id: 'Q1', title: 'One?', options: [opt('a'), opt('b')] }, { id: 'Q2', title: 'Two?', options: [opt('a'), opt('b')] },
  ] } });
  store.decide(res.id, 1, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 1 }] });
  const item = store.getItem(res.id)!;
  assert.deepEqual(toAnswer(item).keys, []);
  assert.doesNotMatch(formatDecision(item, 1)!, /answers each comment/);
});

test('a reply to an answer reaches the agent with the answer and the comment it goes on from', () => {
  const id = sentBack();
  fs.writeFileSync(path.join(REPO, 'v2.md'), 'One. Two. Three.');
  const r = cli(['send', '--item', id, '--note', 'n', '--file', 'v2.md', '--done', '1: Shorter.', '--not', '2: Kept, it is needed.', '--answered', '3: Yes, FAQ 3.8.']);
  assert.equal(r.status, 0, r.stderr);
  const item = store.getItem(id)!;
  const sent = checkDecision(kindOf(item), { decision: 'send-back', comments: [
    { id: 'x', anchor: { kind: 'text', quote: 'Two.' }, text: 'then say why in the text', replyTo: 'b' }, { id: 'y', anchor: { kind: 'item' }, text: 'add a title' },
  ] });
  store.decide(id, 2, sent);
  const told = formatDecision(store.getItem(id)!, 2)!;
  assert.match(told, /1\. On "Two\.":\n   They are replying to your answer "Kept, it is needed\.", on their earlier "drop it":\n   then say why in the text\n2\. On the whole piece:\n   add a title\n/);
  assert.throws(() => checkDecision(kindOf(item), { decision: 'send-back', comments: [{ id: 'x', anchor: { kind: 'item' }, text: 't', replyTo: 3 }] }), /right shape/);
});

// An interview's summary sent back with a comment that opens a decision is followed by a round, not a new summary.
// The round answers the comments on the summary, and the app shows the answers before its first question.
test('a round after a summary sent back comes with the comments on the summary and their replies', () => {
  const id = sentBack();
  const round = JSON.stringify({ questions: [
    { id: 'Q7', title: 'Is it legal in Denmark?', options: [{ label: 'Yes' }], recommended: 0 },
    { id: 'Q8', title: 'Should Two go?', options: [{ label: 'Yes' }], recommended: 0 },
  ] });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), 'send', '--item', id, '--questions', '-', '--done', '1: Shorter.', '--not', '2: Asked below.', '--not', '3: Asked below.'], { env: childEnv({ BATESON_NO_OPEN: '1' }), cwd: REPO, encoding: 'utf8', input: round });
  assert.equal(r.status, 0, r.stderr);
  const item = store.getItem(id)!;
  const prev = previousOf(item, store.currentVersion(item))!;
  assert.equal(prev.body, '', 'the summary itself is not shown again');
  assert.deepEqual(prev.comments.map((c) => [c.text, c.reply?.text]), [['shorter', 'Shorter.'], ['drop it', 'Asked below.'], ['is this legal?', 'Asked below.']]);
  // Findings ask for fixes, not answers on a round.
  const f = sentBack('findings');
  const r2 = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bateson.ts'), 'send', '--item', f, '--questions', '-', '--done', 'F1: Fixed.'], { env: childEnv({ BATESON_NO_OPEN: '1' }), cwd: REPO, encoding: 'utf8', input: round });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(previousOf(store.getItem(f)!, store.currentVersion(store.getItem(f)!)), null);
});
