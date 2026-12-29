// What you have done on an item and not sent is kept with the queue, so closing bateson loses none of it.
import { reset } from './setup.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/server.ts';
import store from '../lib/store.ts';
import { accessKey } from '../lib/key.ts';
import type { State } from '../lib/types.ts';

beforeEach(reset);

const headers = { host: 'localhost:4848', authorization: `Bearer ${accessKey()}`, 'content-type': 'application/json' };
const { app } = createApp({ dist: null });
const plan = (itemId?: string) => {
  const { id, n } = store.send({ itemId, kind: 'review', bodyType: 'markdown', title: 'Copy', note: 'n', body: 'Hello', source: {} });
  return { id, n, at: store.currentVersion(store.getItem(id)!).createdAt };
};
const keep = async (v: { id: string; n: number; at: string }, savedAt: number, values: unknown = { draft: 'half a thought' }) => {
  const res = await app.request(`/api/items/${v.id}/kept`, { method: 'PUT', headers, body: JSON.stringify({ n: v.n, at: v.at, savedAt, values }) });
  return { status: res.status, ok: ((await res.json()) as { ok?: boolean }).ok };
};
const current = async () => ((await (await app.request('/api/state', { headers })).json()) as State).current;

test('what a page kept comes back with the item, to a page that has none of it', async () => {
  const v = plan();
  assert.equal((await current())?.kept, undefined, 'nothing at first');
  assert.deepEqual(await keep(v, 10), { status: 200, ok: true });
  assert.deepEqual((await current())?.kept, { savedAt: 10, values: { draft: 'half a thought' } });
});

test('Later leaves it where it is', async () => {
  const v = plan();
  await keep(v, 10);
  store.later(v.id);
  assert.deepEqual((await current())?.kept?.values, { draft: 'half a thought' });
});

test('an older save that arrives last does not replace a newer one', async () => {
  const v = plan();
  await keep(v, 20, { draft: 'the whole thought' });
  assert.equal((await keep(v, 10)).ok, false);
  assert.deepEqual((await current())?.kept?.values, { draft: 'the whole thought' });
});

test('it goes when the item is decided, and one that arrives after that is let go', async () => {
  const v = plan();
  await keep(v, 10);
  store.decide(v.id, v.n, { decision: 'approve' });
  assert.equal(store.readKept(store.getItem(v.id)!), null);
  assert.equal((await keep(v, 20)).ok, false);
  assert.equal(store.readKept(store.getItem(v.id)!), null);
});

test('a version replaced before you sent anything takes it along: it was about text that is gone', async () => {
  const v = plan();
  await keep(v, 10);
  const next = plan(v.id);
  assert.equal(next.n, v.n, 'replaced in place');
  assert.equal((await current())?.kept, undefined);
  assert.equal((await keep(v, 20)).ok, false, 'nor is it taken for the new one');
});

test('something of the wrong shape, or far too long, is refused', async () => {
  const v = plan();
  for (const values of [null, 'words', ['a'], undefined]) {
    const res = await app.request(`/api/items/${v.id}/kept`, { method: 'PUT', headers, body: JSON.stringify({ n: v.n, at: v.at, savedAt: 1, values }) });
    assert.equal(res.status, 400);
  }
  assert.equal((await app.request(`/api/items/${v.id}/kept`, { method: 'PUT', headers, body: 'not json' })).status, 400);
  assert.equal((await keep(v, 10, { draft: 'x'.repeat(1_000_001) })).status, 413);
  assert.equal((await current())?.kept, undefined);
});
