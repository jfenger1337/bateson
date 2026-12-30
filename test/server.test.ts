// What the server tells `bateson send` about open pages, so a send opens a window only when none is open.
import { reset, TMP, HOME } from './setup.ts';
import fs from 'node:fs';
import path from 'node:path';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, watchQueue } from '../server/server.ts';
import store, { openStore } from '../lib/store.ts';
import { accessKey, serverProof } from '../lib/key.ts';

beforeEach(reset);

// As the command and the Mac app ask: with the key (lib/key.ts).
const KEY = { authorization: `Bearer ${accessKey()}` };
const HOST = { headers: { host: 'localhost:4848', ...KEY } };
const pages = async (app: ReturnType<typeof createApp>['app']) =>
  ((await (await app.request('/api/health', HOST)).json()) as { pages: number }).pages;

test('a page that just loaded the queue counts as open, even without live updates', async () => {
  const { app } = createApp({ dist: null });
  assert.equal(await pages(app), 0, 'no page yet');
  assert.equal((await app.request('/api/state', HOST)).status, 200);
  assert.equal(await pages(app), 1);
});

test('Settings shows config.json in Finder, writing it first when there is none yet', async () => {
  const shown: string[] = [];
  const { app } = createApp({ dist: null, reveal: (file) => { shown.push(file); return true; } });
  const file = path.join(store.ROOT, 'config.json');
  fs.rmSync(file, { force: true });
  assert.equal((await app.request('/api/reveal', { method: 'POST', headers: { ...HOST.headers, 'content-type': 'application/json' } })).status, 200);
  assert.deepEqual(shown, [file]);
  assert.ok(fs.existsSync(file), 'there is a file to show');
  const { app: none } = createApp({ dist: null, reveal: () => false });
  assert.equal((await none.request('/api/reveal', { method: 'POST', headers: { ...HOST.headers, 'content-type': 'application/json' } })).status, 501, 'and says so when nothing can show it');
});

// ---- What a decision may be: decision.json is written once, so one the agent cannot be told would be stuck for good.

const decide = (app: ReturnType<typeof createApp>['app'], id: string, body: unknown) =>
  app.request(`/api/items/${id}/decide`, { method: 'POST', headers: { host: 'localhost:4848', ...KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) });

function sent() {
  return store.send({ kind: 'review', bodyType: 'markdown', title: 'Copy', note: 'n', body: 'Hello', source: {} });
}

test('only the kind\'s own decisions are taken, not a name every object has', async () => {
  const { app } = createApp({ dist: null });
  for (const decision of ['constructor', 'toString', '__proto__', 'answer']) {
    const { id } = sent();
    assert.equal((await decide(app, id, { n: 1, decision })).status, 400, decision);
    assert.equal(store.readDecision(store.getItem(id)!, 1), null, decision);
  }
  const { id } = sent();
  assert.equal((await decide(app, id, { n: 1, decision: 'approve' })).status, 200);
});

test('comments, answers and marks of the wrong shape are refused before anything is written', async () => {
  const { app } = createApp({ dist: null });
  const bad = [
    { decision: 'send-back', comments: 'x' },
    { decision: 'send-back', comments: [] },
    { decision: 'send-back', comments: [{ id: 'c', text: 'Why?', anchor: { kind: 'text', quote: 7 } }] },
    { decision: 'approve', answers: { id: 'Q1' } },
    { decision: 'approve', marks: [{ id: 'F1', mark: 'maybe' }] },
  ];
  for (const body of bad) {
    const { id } = sent();
    assert.equal((await decide(app, id, { n: 1, ...body })).status, 400, JSON.stringify(body));
    assert.equal(store.readDecision(store.getItem(id)!, 1), null);
  }
  const { id } = sent();
  const comment = { id: 'c1', text: 'Shorter.', anchor: { kind: 'text', quote: 'Hello', start: 0, end: 5, file: null, line: null } };
  assert.equal((await decide(app, id, { n: 1, decision: 'send-back', comments: [comment] })).status, 200);
  assert.deepEqual(store.readDecision(store.getItem(id)!, 1)?.comments, [comment]);
});

test('a pasted screenshot is saved, served back, and named in the answer; a name that is not one is refused', async () => {
  const { app } = createApp({ dist: null });
  const { id } = store.send({ kind: 'decision', bodyType: 'questions', title: 'Q', body: { questions: [{ id: 'Q1', title: 'Which?', options: [{ label: 'A' }] }] }, source: {} });
  const post = (body: unknown) => app.request(`/api/items/${id}/pasted`, { method: 'POST', headers: { host: 'localhost:4848', ...KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = await post({ n: 1, type: 'image/png', data: Buffer.from('png bytes').toString('base64') });
  assert.equal(res.status, 200);
  const { name } = (await res.json()) as { name: string };
  const got = await app.request(`/api/items/${id}/pasted/1/${name}`, HOST);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal(await got.text(), 'png bytes');
  assert.equal((await post({ n: 1, type: 'text/html', data: 'eA==' })).status, 409);
  assert.equal((await decide(app, id, { n: 1, decision: 'answer', answers: [{ id: 'Q1', choice: null, images: ['../../config.json'] }] })).status, 400);
  assert.equal((await decide(app, id, { n: 1, decision: 'answer', answers: [{ id: 'Q1', choice: null, other: '', images: [name] }] })).status, 200);
});

// ---- Framing: another website must not put bateson in a frame and steer clicks into it.

test('no other website may frame the app, and a file keeps its own sandboxing policy', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bateson-dist-'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>bateson</title>');
  const { app } = createApp({ dist });
  for (const url of ['/', '/api/state']) {
    const res = await app.request(url, HOST);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN', url);
    assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'self'/, url);
  }
  const { id } = sent();
  const item = store.getItem(id)!;
  fs.mkdirSync(path.join(item.dir, 'v1', 'files'), { recursive: true });
  fs.writeFileSync(path.join(item.dir, 'v1', 'files', 'notes.html'), '<script>alert(1)</script>');
  const file = await app.request(`/api/items/${id}/files/1/notes.html`, HOST);
  assert.match(file.headers.get('content-security-policy') || '', /sandbox/);
  assert.equal(file.headers.get('cross-origin-resource-policy'), 'same-origin');
  // A PDF keeps out of the sandbox (a browser's viewer may not show it there), and still loads nothing.
  fs.writeFileSync(path.join(item.dir, 'v1', 'files', 'spec.pdf'), '%PDF-1.1');
  const pdf = await app.request(`/api/items/${id}/files/1/spec.pdf`, HOST);
  assert.match(pdf.headers.get('content-security-policy') || '', /default-src 'none'/);
  assert.doesNotMatch(pdf.headers.get('content-security-policy') || '', /sandbox/);
  // Settings keeps only the keys it knows, not ones every object has.
  await app.request('/api/config', { ...HOST, method: 'PUT', headers: { ...HOST.headers, 'content-type': 'application/json' }, body: JSON.stringify({ bring: { toString: true } }) });
  assert.ok(!Object.hasOwn(store.readConfig().bring, 'toString'));
  // The queue's folder is the user's alone.
  if (process.platform !== 'win32') assert.equal(fs.statSync(store.ROOT).mode & 0o077, 0);
  fs.rmSync(dist, { recursive: true, force: true });
});

test('the app page runs no script but its own: its files, and its inline scripts by their hashes', async () => {
  const crypto = await import('node:crypto');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bateson-dist-'));
  const inline = 'document.documentElement.dataset.theme = "dark";';
  fs.writeFileSync(path.join(dist, 'index.html'), `<!doctype html><head><script>${inline}</script><script type="module" src="/assets/x.js"></script></head>`);
  const { app } = createApp({ dist });
  const policy = (await app.request('/anything', HOST)).headers.get('content-security-policy') || '';
  const script = /script-src ([^;]*)/.exec(policy)?.[1] || '';
  assert.match(script, /'self'/);
  assert.ok(script.includes(`'sha256-${crypto.createHash('sha256').update(inline).digest('base64')}'`), script);
  assert.doesNotMatch(script, /unsafe-inline|unsafe-eval|\*/);
  for (const d of ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "connect-src 'self'", "frame-ancestors 'self'"]) assert.ok(policy.includes(d), d);
  fs.rmSync(dist, { recursive: true, force: true });
});

test('a folder given as an attachment is refused before the unread version it would replace is touched', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { id } = sent();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bateson-attach-'));
  assert.throws(() => store.send({ itemId: id, kind: 'review', bodyType: 'markdown', title: 'Copy', body: 'Again', attachments: [folder], source: {} }), /not a file/);
  const item = store.getItem(id)!;
  assert.equal(item.versions.length, 1);
  assert.equal(store.readBody(item, store.currentVersion(item)), 'Hello', 'the version is still there, body and all');
  fs.rmSync(folder, { recursive: true, force: true });
});

test('a form cannot post, even empty and from bateson\'s own page: only JSON changes anything', async () => {
  const { app } = createApp({ dist: null });
  const { id } = sent();
  const own = { host: 'localhost:4848', ...KEY, origin: 'http://localhost:4848', 'sec-fetch-site': 'same-origin' };
  for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain']) {
    const res = await app.request(`/api/items/${id}/later`, { method: 'POST', headers: { ...own, 'content-type': type, 'content-length': '0' } });
    assert.equal(res.status, 415, type);
  }
  assert.equal((await app.request(`/api/items/${id}/later`, { method: 'POST', headers: own })).status, 415, 'no type at all');
  assert.equal((await app.request(`/api/items/${id}/later`, { method: 'POST', headers: { ...own, 'content-type': 'application/json' } })).status, 200);
});

// ---- The service worker that answers a load while the server is down (web/public/sw.js).

test('the service worker and its waiting page are served as themselves and never cached, so new ones are picked up at once', async () => {
  const dist = fs.mkdtempSync(path.join(TMP, 'dist-'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><p>app');
  fs.writeFileSync(path.join(dist, 'sw.js'), '// sw');
  fs.writeFileSync(path.join(dist, 'waiting.html'), '<!doctype html><p>waiting');
  const { app } = createApp({ dist });
  for (const [file, type, body] of [['/sw.js', /javascript/, '// sw'], ['/waiting.html', /html/, '<!doctype html><p>waiting']] as const) {
    const res = await app.request(file, HOST);
    assert.equal(res.status, 200, file);
    assert.match(res.headers.get('content-type') || '', type, file);
    assert.equal(res.headers.get('cache-control'), 'no-cache', file);
    assert.equal(await res.text(), body, file);
  }
});

test('while a build has taken the page away, a load is asked again shortly instead of a bare server error', async () => {
  const dist = fs.mkdtempSync(path.join(TMP, 'dist-'));
  const { app } = createApp({ dist });
  const res = await app.request('/', HOST);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '1');
  assert.match(await res.text(), /http-equiv="refresh"/);
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><p>app');
  const back = await app.request('/', HOST);
  assert.equal(back.status, 200);
  assert.equal(await back.text(), '<!doctype html><p>app');
});

// ---- What the server watches and keeps. A waiting agent touches its waiter.json every few seconds; that used to
// have every page read the whole queue again each time.

const quiet = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a waiter coming and going, and a decision, reach the pages; its heartbeat and the logs do not', async () => {
  const { id } = sent();
  const item = store.getItem(id)!;
  let calls = 0;
  // How many times the pages were told, once nothing has been for 600 ms. A real change is waited for first, however
  // late a busy machine says so; that it is told once is the next test's, where the time is not the machine's.
  const settled = async (change = false) => {
    for (let i = 0; change && !calls && i < 100; i++) await quiet(50);
    for (let seen = -1; seen !== calls;) { seen = calls; await quiet(600); }
    const c = calls; calls = 0; return c;
  };
  const watch = watchQueue(HOME, () => calls++);
  try {
    await settled();
    store.writeWaiter(item, { pid: process.pid, n: 1 });
    assert.ok(await settled(true), 'a waiter arrives');
    for (let i = 0; i < 3; i++) { store.beat(item, process.pid); await quiet(150); }
    assert.equal(await settled(), 0, 'its heartbeat');
    fs.appendFileSync(path.join(HOME, 'hooks.log'), 'x\n');
    fs.appendFileSync(path.join(HOME, 'server.log'), 'x\n');
    assert.equal(await settled(), 0, 'the logs');
    store.decide(id, 1, { decision: 'approve' });
    assert.ok(await settled(true), 'a decision');
    store.clearWaiter(item);
    assert.ok(await settled(true), 'the waiter goes');
  } finally { watch.close(); }
});

test('one change is told once, also where the system hands over its events in two goes, as macOS does', (t) => {
  let event = (_event: string, _name: string) => {};
  t.mock.method(fs, 'watch', (_root: string, _options: unknown, fn: typeof event) => { event = fn; return { on() {}, close() {} }; });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const decision = path.join('items', 'q_1', 'v1', 'decision.json');
  let calls = 0;
  const told = () => { const c = calls; calls = 0; return c; };
  // The file made, and what was written to it 50 ms later, or a little more.
  const mac = watchQueue(HOME, () => calls++, { twoGoes: true });
  for (const later of [50, 60]) {
    event('rename', decision);
    t.mock.timers.tick(later);
    assert.equal(told(), 0, `not before the rest, ${later} ms later`);
    event('change', decision);
    t.mock.timers.tick(1000);
    assert.equal(told(), 1, `once for both, ${later} ms apart`);
  }
  mac.close();
  // Elsewhere they come together, and nothing more is waited for.
  const other = watchQueue(HOME, () => calls++, { twoGoes: false });
  event('rename', decision);
  event('change', decision);
  t.mock.timers.tick(40);
  assert.equal(told(), 1);
  t.mock.timers.tick(1000);
  assert.equal(told(), 0);
  other.close();
});

test('a stream of changes reaches the pages while it goes on, not only once it stops', async () => {
  const root = fs.mkdtempSync(path.join(TMP, 'stream-'));
  const told: number[] = [];
  const start = Date.now();
  const watch = watchQueue(root, () => told.push(Date.now() - start), { settle: 40, most: 200 });
  try {
    // A change every 20 ms for most of a second: never 40 ms quiet.
    for (let i = 0; i < 40; i++) { fs.writeFileSync(path.join(root, `f${i}.json`), '{}'); await quiet(20); }
    await quiet(300);
    assert.ok(told.length >= 3, `told ${told.length} times: ${told}`);
    assert.ok(told[0] < 500, `first told after ${told[0]} ms`);
  } finally { watch.close(); }
});

test('a done item the server kept is read again once it is told the item changed', () => {
  const root = fs.mkdtempSync(path.join(TMP, 'kept-'));
  const s = openStore(root, { claudeDir: null });
  s.keepDone();
  const send = (itemId?: string) => s.send({ itemId, kind: 'review', bodyType: 'markdown', title: 'Copy', note: 'n', body: 'Hello', source: {} });
  const { id } = send();
  s.decide(id, 1, { decision: 'approve' });
  s.fileAway(s.getItem(id)!);
  const done = s.getItem(id)!;
  assert.equal(s.isQueued(done), false);
  assert.equal(s.readWithdrawn(done), null);
  // Another process (an agent's `bateson cancel`) writes to it: kept as it was until the watcher says so.
  const file = path.join(done.dir, 'withdrawn.json');
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), n: 1 }));
  assert.equal(s.readWithdrawn(done), null);
  s.forget(file);
  assert.equal(s.readWithdrawn(s.getItem(id)!)?.n, 1);
  // What it does itself needs no telling: another round takes it back into the queue, and it is filed again.
  fs.rmSync(file);
  s.forget(null);
  send(id);
  s.decide(id, 2, { decision: 'approve' });
  s.fileAway(s.getItem(id)!);
  const again = s.getItem(id)!;
  assert.equal(again.versions.length, 2);
  assert.equal(s.readDecision(again, 2)?.decision, 'approve');
  assert.deepEqual(s.allDone().map((it) => it.versions.length), [2]);
});

test('a settings change naming something every object has ("constructor") is ignored, like any unknown key', async () => {
  const { app } = createApp({ dist: null });
  const res = await app.request('/api/config', { method: 'PUT', headers: { host: 'localhost:4848', ...KEY, 'content-type': 'application/json' }, body: '{"constructor":{"a":1},"__proto__":{"b":2},"toString":"x","sound":false}' });
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as { sound: boolean }).sound, false);
});

test('an address under /api that is not one is said so as JSON, not answered with the page', async () => {
  const { app } = createApp();
  const res = await app.request('/api/nope', HOST);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Not found' });
});

test('answers that do not fit the round are refused: another question, the same one twice, an option it has not', async () => {
  const { app } = createApp({ dist: null });
  const opt = (label: string) => ({ label });
  const { id, n } = store.send({ kind: 'decision', bodyType: 'questions', title: 'Round', source: {}, body: { questions: [
    { id: 'Q1', title: 'One?', options: [opt('A'), opt('B')] }, { id: 'Q2', title: 'Two?', options: [opt('A'), opt('B')] },
  ] } });
  for (const answers of [[{ id: 'Q9', choice: 0 }], [{ id: 'Q1', choice: 0 }, { id: 'Q1', choice: 1 }], [{ id: 'Q1', choice: 2 }], [{ id: 'Q1', choice: -1 }]]) {
    assert.equal((await decide(app, id, { n, decision: 'answer', answers })).status, 400, JSON.stringify(answers));
  }
  assert.equal(store.readDecision(store.getItem(id)!, n), null, 'nothing was written');
  assert.equal((await decide(app, id, { n, decision: 'answer', answers: [{ id: 'Q1', choice: 1 }, { id: 'Q2', choice: null, other: 'Neither' }] })).status, 200);
});

test('the live updates say how many changes were told when they connect, and the queue says the same, so a page asks once', async () => {
  const { app, changed } = createApp({ dist: null });
  const told = async () => Number((await app.request('/api/state', HOST)).headers.get('x-bateson-told'));
  const hello = async () => {
    const res = await app.request('/api/events', HOST);
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return new TextDecoder().decode(value);
  };
  assert.equal(await told(), 0);
  assert.match(await hello(), /^data: hello 0\n/);
  changed();
  assert.equal(await told(), 1, 'a look after the change says so');
  assert.match(await hello(), /^data: hello 1\n/, 'and updates connecting after an older look say there is something newer');
});

test('the server keeps done items as read, finds the cancelled and the next round being written among those noted lately, and sees a new one', () => {
  const kept = openStore(HOME, { claudeDir: null });
  const round = () => kept.send({ kind: 'decision', bodyType: 'questions', title: 'Round', source: {}, body: { questions: [
    { id: 'Q1', title: 'One?', options: [{ label: 'A' }, { label: 'B' }] }, { id: 'Q2', title: 'Two?', options: [{ label: 'A' }, { label: 'B' }] } ] } });
  const answered = round();
  kept.decide(answered.id, 1, { decision: 'answer', answers: [{ id: 'Q1', choice: 0 }, { id: 'Q2', choice: 1 }] });
  kept.claimDelivery(kept.getItem(answered.id)!, 1, 'test');
  kept.fileAway(kept.getItem(answered.id)!);
  kept.keepDone();
  const first = kept.doneKept();
  assert.deepEqual(first.map((it) => it.id), [answered.id]);
  assert.equal(kept.doneKept()[0], first[0], 'the same object, not read and parsed again');
  assert.deepEqual(kept.writing(kept.lately(kept.doneKept()), null).map((w) => w.id), [answered.id], 'its next round is being written');
  // Cancelled before any answer: nothing was handed over, and it is still found without looking at every done item.
  const called = round();
  assert.equal(kept.withdraw(kept.getItem(called.id)!, 'test'), 'waiting');
  const done = kept.doneKept();
  assert.deepEqual(done.map((it) => it.id).sort(), [answered.id, called.id].sort(), 'the folder is listed again once an item is filed');
  assert.deepEqual(kept.withdrawnSince(Date.now() - 60_000, kept.lately(done)).map((x) => x.item.id), [called.id]);
  // A note gone (a day old): the item is no longer among the recent ones, once the store is told.
  fs.rmSync(path.join(HOME, 'recent', `${called.id}.json`));
  kept.forget(path.join(HOME, 'recent', `${called.id}.json`));
  assert.deepEqual(kept.lately(kept.doneKept()).map((it) => it.id), [answered.id]);
});

test('the queue is answered only to who has the key: the command, the Mac app, a page opened with a ticket', async () => {
  const dist = fs.mkdtempSync(path.join(TMP, 'dist-'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><html><head><title>bateson</title></head></html>');
  const { app } = createApp({ dist });
  const bare = { headers: { host: 'localhost:4848' } };
  const json = { 'content-type': 'application/json' };
  // Another account on this machine: the page and whether the server is up, nothing of the queue.
  assert.equal((await app.request('/', bare)).status, 200);
  assert.equal((await app.request('/api/health', bare)).status, 200);
  for (const url of ['/api/state', '/api/summary', '/api/config', '/api/events', '/api/update', '/api/items/q_x/files/1/a.png']) assert.equal((await app.request(url, bare)).status, 401, url);
  for (const url of ['/api/update', '/api/restart', '/api/ticket', '/api/hooks', '/api/reveal']) assert.equal((await app.request(url, { method: 'POST', headers: { ...bare.headers, ...json } })).status, 401, url);
  assert.equal((await app.request('/api/config', { method: 'PUT', headers: { ...bare.headers, ...json }, body: '{"name":"x"}' })).status, 401);
  assert.equal((await app.request('/api/state', { headers: { ...bare.headers, authorization: 'Bearer nope' } })).status, 401);
  // A cookie is not how a page signs in: a browser sends one for localhost to every port on it. Not even with the
  // key in it, and the one pages had before is ended.
  const cookied = await app.request('/api/state', { headers: { ...bare.headers, cookie: `bateson-4848=${accessKey()}` } });
  assert.equal(cookied.status, 401);
  assert.match(cookied.headers.get('set-cookie') || '', /^bateson-4848=;.*Max-Age=0/);
  // A ticket, from who has the key, is traded by the page for its token: once.
  const { ticket } = await (await app.request('/api/ticket', { method: 'POST', headers: { ...HOST.headers, ...json } })).json() as { ticket: string };
  const opened = await app.request(`/?ticket=${ticket}`, bare);
  assert.equal(opened.status, 200, 'the page itself trades it');
  assert.equal(opened.headers.get('set-cookie'), null);
  const trade = (t: string) => app.request('/api/session', { method: 'POST', headers: { ...bare.headers, ...json }, body: JSON.stringify({ ticket: t }) });
  const traded = await trade(ticket);
  assert.equal(traded.status, 200);
  const { token } = await traded.json() as { token: string };
  assert.notEqual(token, accessKey(), 'the page is never given the key itself');
  const page = { headers: { ...bare.headers, authorization: `Bearer ${token}` } };
  assert.equal((await app.request('/api/state', page)).status, 200);
  assert.equal((await app.request('/api/config', { method: 'PUT', headers: { ...page.headers, ...json }, body: '{}' })).status, 200);
  assert.equal((await trade(ticket)).status, 401, 'a ticket works once');
  assert.equal((await trade('made-up')).status, 401);
  // Live updates carry no header: the page's token in their address opens them, and nothing else.
  const events = await app.request(`/api/events?t=${token}`, bare);
  assert.equal(events.status, 200);
  await events.body?.cancel();
  assert.equal((await app.request(`/api/state?t=${token}`, bare)).status, 401);
  // The Mac app's window asks with the key, and its page is given its token in itself. A browser never is.
  assert.match(await (await app.request('/', HOST)).text(), new RegExp(`<meta name="bateson-token" content="${token}">`));
  assert.doesNotMatch(await (await app.request('/', bare)).text(), /bateson-token/);
  assert.doesNotMatch(await (await app.request('/', page)).text(), /bateson-token/, 'nor to who has only the token');
  // The key is the user's alone to read.
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(HOME, 'key')).mode & 0o077, 0);
  fs.rmSync(dist, { recursive: true, force: true });
});

test('an item\'s files open by the token in their address, for that item only', async () => {
  const { app } = createApp({ dist: null });
  const pic = path.join(TMP, 'shot.png');
  fs.writeFileSync(pic, 'png');
  const mine = store.send({ kind: 'review', bodyType: 'markdown', title: 'A', note: 'n', body: 'x', attachments: [pic], source: {} });
  const other = store.send({ kind: 'review', bodyType: 'markdown', title: 'B', note: 'n', body: 'x', attachments: [pic], source: {} });
  const state = await (await app.request(`/api/state?prefer=${mine.id}`, HOST)).json() as { current: { id: string; fileToken: string } };
  assert.equal(state.current.id, mine.id);
  const t = state.current.fileToken;
  const bare = { headers: { host: 'localhost:4848' } };
  assert.equal((await app.request(`/api/items/${mine.id}/t/${t}/files/1/shot.png`, bare)).status, 200);
  assert.equal((await app.request(`/api/items/${other.id}/t/${t}/files/1/shot.png`, bare)).status, 401, 'not another item\'s');
  assert.equal((await app.request(`/api/items/${mine.id}/t/0/files/1/shot.png`, bare)).status, 401);
  assert.equal((await app.request(`/api/items/${mine.id}/t/${t}/pasted/1/x.png`, bare)).status, 404, 'its pasted pictures too (none here)');
  assert.equal((await app.request('/api/state', { headers: { ...bare.headers, authorization: `Bearer ${t}` } })).status, 401, 'and nothing else');
});

test('the server shows it holds the key, for a nonce, without saying it', async () => {
  const { app } = createApp({ dist: null });
  const bare = { headers: { host: 'localhost:4848' } };
  const nonce = 'n'.repeat(32);
  const { proof } = await (await app.request(`/api/hello?nonce=${nonce}`, bare)).json() as { proof: string };
  assert.equal(proof, serverProof(accessKey(), nonce));
  assert.ok(!proof.includes(accessKey()));
  assert.equal((await app.request('/api/hello?nonce=short', bare)).status, 400);
  assert.equal((await app.request('/api/hello', bare)).status, 400);
});

test('an item.json without versions is left out of the queue, and the queue still reads', async () => {
  const { app } = createApp({ dist: null });
  const { id } = sent();
  const bad = path.join(HOME, 'items', 'q_broken');
  fs.mkdirSync(bad, { recursive: true });
  fs.writeFileSync(path.join(bad, 'item.json'), JSON.stringify({ id: 'q_broken', kind: 'review', title: 'x', versions: [] }));
  assert.equal(store.getItem('q_broken'), null);
  const res = await app.request('/api/state', HOST);
  assert.equal(res.status, 200);
  assert.ok(JSON.stringify(await res.json()).includes(id));
});

test('a setting of the wrong type in config.json reads as its default', () => {
  fs.mkdirSync(HOME, { recursive: true });
  const file = path.join(HOME, 'config.json');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  try {
    fs.writeFileSync(file, JSON.stringify({ name: 5, sound: 'yes' }));
    const c = store.readConfig();
    assert.equal(c.name, '');
    assert.equal(c.sound, true);
  } finally { if (before == null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, before); }
});

test('a delivery that lands while a send is writing the next version leaves the item whole, in the queue', () => {
  const { id } = sent();
  store.decide(id, 1, { decision: 'approve' } as never);
  const item = store.getItem(id)!;
  fs.writeFileSync(path.join(item.dir, 'replacing.json'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  store.fileAway(item);
  assert.ok(fs.existsSync(path.join(HOME, 'items', id, 'item.json')), 'not moved while a send is writing');
  fs.rmSync(path.join(item.dir, 'replacing.json'));
  store.fileAway(store.getItem(id)!);
  assert.ok(fs.existsSync(path.join(HOME, 'done', id, 'item.json')), 'moved once the send is done');
});

test('a recording is sent in the ranges asked for, read from disk as it goes', async () => {
  const { app } = createApp({ dist: null });
  const { id } = sent();
  const item = store.getItem(id)!;
  fs.mkdirSync(path.join(item.dir, 'v1', 'files'), { recursive: true });
  const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
  fs.writeFileSync(path.join(item.dir, 'v1', 'files', 'clip.mp4'), bytes);
  const url = `/api/items/${id}/files/1/clip.mp4`;
  const part = await app.request(url, { headers: { ...HOST.headers, range: 'bytes=10-19' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 10-19/1000');
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(10, 20));
  const end = await app.request(url, { headers: { ...HOST.headers, range: 'bytes=-5' } });
  assert.deepEqual(Buffer.from(await end.arrayBuffer()), bytes.subarray(995));
  const whole = await app.request(url, HOST);
  assert.equal(whole.status, 200);
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), bytes);
  assert.equal((await app.request(url, { headers: { ...HOST.headers, range: 'bytes=2000-' } })).status, 416);
  fs.writeFileSync(path.join(item.dir, 'v1', 'files', 'empty.txt'), '');
  assert.equal(await (await app.request(`/api/items/${id}/files/1/empty.txt`, HOST)).text(), '');
});

test('a key file left empty (a crash while it was written) is replaced, not a lock-out', () => {
  const file = path.join(store.ROOT, 'key');
  const before = fs.readFileSync(file, 'utf8');
  try {
    fs.writeFileSync(file, '');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(file, old, old);
    const key = accessKey();
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.equal(accessKey(), key, 'the same key the next time');
  } finally { fs.writeFileSync(file, before); }
});

test('the command sends the key only to a server that shows it holds it', async () => {
  const http = await import('node:http');
  const { isOurServer } = await import('../lib/key.ts');
  const { app } = createApp({ dist: null });
  // Something else on the port: it answers, but cannot work the proof out. And bateson's own server, which can.
  const impostor = http.createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ proof: serverProof('another key', 'x'.repeat(48)) })); });
  const ours = http.createServer(async (req, res) => {
    const r = await app.request(req.url!, { headers: { host: 'localhost:4848' } });
    res.statusCode = r.status; res.end(await r.text());
  });
  const listen = (s: import('node:http').Server) => new Promise<number>((resolve) => s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port)));
  try {
    assert.equal(await isOurServer(accessKey(), `http://127.0.0.1:${await listen(impostor)}`), false);
    assert.equal(await isOurServer(accessKey(), `http://127.0.0.1:${await listen(ours)}`), true);
    assert.equal(await isOurServer(accessKey(), 'http://127.0.0.1:1'), false, 'nothing there');
  } finally { impostor.close(); ours.close(); }
});
