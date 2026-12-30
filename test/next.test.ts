// The list of what is next: what each row says, and the order when you picked one from it.
import { reset, sessionOpen } from './setup.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/server.ts';
import store from '../lib/store.ts';
import type { BodyType, State } from '../lib/types.ts';
import { accessKey } from '../lib/key.ts';

beforeEach(reset);

const { app } = createApp({ dist: null });
const state = async (query = '') => (await (await app.request(`/api/state${query}`, { headers: { host: 'localhost:4848', authorization: `Bearer ${accessKey()}` } })).json()) as State;
const titles = (s: State) => s.queue.map((r) => r.title).join(' ');
/** Each a moment after the one before: the queue is in the order things came, and two in one millisecond have none. */
const send = (title: string, bodyType: BodyType = 'markdown', body: unknown = 'x', kind: 'review' | 'decision' = 'review') => {
  for (const t = Date.now(); Date.now() <= t;);
  return store.send({ kind, bodyType, title, note: 'n', body: body as string, source: { repo: 'shop' } }).id;
};
const q = (id: string) => ({ id, title: `${id}?`, options: [{ label: 'Yes' }, { label: 'No' }] });

test('the ones asked for come first, in the order asked, and the rest as they were', async () => {
  const [a, b, c] = ['A', 'B', 'C', 'D'].map((t) => send(t));
  assert.equal(titles(await state()), 'A B C D');
  // C picked from the list while A was in front.
  const picked = await state(`?prefer=${c},${a}`);
  assert.equal(picked.current?.id, c);
  assert.equal(titles(picked), 'C A B D');
  // C decided, and held while Undo is offered: A is back.
  const after = await state(`?prefer=${c},${a}&skip=${c}`);
  assert.equal(after.current?.id, a);
  assert.equal(titles(after), 'A B D');
  assert.equal(titles(await state(`?prefer=q_gone,${b}`)), 'B A C D', 'one that is no longer waiting is passed over');
});

test('one you put off can be picked, and goes back to the end when it is not', async () => {
  const [a] = ['A', 'B'].map((t) => send(t));
  store.later(a);
  const s = await state();
  assert.deepEqual(s.queue.map((r) => [r.title, r.later]), [['B', false], ['A', true]]);
  assert.equal((await state(`?prefer=${a}`)).current?.id, a);
});

test('a row says what the item is', async () => {
  send('Auth', 'questions', { questions: [q('Q1'), q('Q2')] }, 'decision');
  send('What we decided', 'markdown', '- One', 'decision');
  send('Review', 'findings', { findings: [{ id: 'F1', title: 'x', severity: 'low', body: 'y' }] });
  send('Layout', 'diff', 'diff --git a/a b/a');
  send('Plan: move billing');
  send('Planet names');
  assert.deepEqual((await state()).queue.map((r) => r.what), ['2 questions', 'Summary', '1 finding', 'Code changes', 'Plan', 'To review']);
});

test('and whether anyone waits for the answer', async () => {
  const [waiting, open, ended] = ['A', 'B', 'C'].map((t) => send(t));
  sessionOpen(process.pid, 's1');
  for (const [id, sessionId] of [[waiting, 's1'], [open, 's1'], [ended, 's2']]) store.writeSession(store.getItem(id)!, { sessionId });
  store.writeWaiter(store.getItem(waiting)!, { pid: process.pid, sessionId: 's1', n: 1 });
  const rows = Object.fromEntries((await state()).queue.map((r) => [r.id, r]));
  assert.deepEqual([waiting, open, ended].map((id) => rows[id].reach), ['waiting', 'its-session', 'ended']);
  assert.equal(rows[waiting].at, store.currentVersion(store.getItem(waiting)!).createdAt);
});
