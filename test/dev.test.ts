// The page `npm run dev` serves reaches the server through Vite's proxy (web/vite.config.ts). It must get through the
// server's check of who is asking, and another website must not get through it that way.
import { TMP, childEnv } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
});
/** A post as a page on `origin` sends it (fetch will not send an Origin or a Host of its own choosing). */
const post = (port: number, url: string, origin: string, body: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; body: any }>((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path: url, method: 'POST', headers: { host: `localhost:${port}`, origin, 'content-type': 'application/json', ...headers } }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
  }).on('error', reject).end(JSON.stringify(body));
});

test('the dev page signs in and answers an item through the proxy, and another website does not', async () => {
  const [api, dev] = [await freePort(), await freePort()];
  const home = path.join(TMP, 'dev-queue');
  fs.mkdirSync(home, { recursive: true });
  const env = childEnv({ BATESON_HOME: home, BATESON_PORT: String(api) });
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.mjs')], { env, cwd: ROOT, stdio: 'ignore' });
  // The config reads the server's port as it is loaded.
  const had = process.env.BATESON_PORT;
  process.env.BATESON_PORT = String(api);
  const vite = await createServer({ configFile: path.join(ROOT, 'web', 'vite.config.ts'), logLevel: 'silent', cacheDir: path.join(TMP, 'vite'), server: { host: '127.0.0.1', port: dev, strictPort: true } })
    .finally(() => { process.env.BATESON_PORT = had; });
  try {
    await vite.listen();
    let ok = false;
    for (let i = 0; i < 100 && !ok; i++) {
      try { ok = (await fetch(`http://127.0.0.1:${api}/api/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(ok, 'the server answers');
    const page = `http://localhost:${dev}`;
    const key = { authorization: `Bearer ${fs.readFileSync(path.join(home, 'key'), 'utf8').trim()}` };
    const { ticket } = (await post(api, '/api/ticket', `http://localhost:${api}`, {}, key)).body;

    // Refused before the ticket is looked at, so it is still good after.
    for (const [port, origin] of [[dev, 'http://evil.example'], [dev, 'http://localhost:3000'], [api, 'http://evil.example'], [api, page]] as const) {
      assert.equal((await post(port, '/api/session', origin, { ticket })).status, 403, `${origin} to ${port === dev ? 'the dev page' : 'the server'}`);
    }

    const session = await post(dev, '/api/session', page, { ticket });
    assert.equal(session.status, 200);
    const signed = { authorization: `Bearer ${session.body.token}` };

    const sent = spawn(process.execPath, [path.join(ROOT, 'cli', 'bateson.mjs'), 'send', '--title', 'Copy', '--note', 'n', '--stdin'], { env, cwd: ROOT, stdio: ['pipe', 'ignore', 'inherit'] });
    sent.stdin.end('Hello');
    assert.equal(await new Promise((r) => sent.on('close', r)), 0);
    const [id] = fs.readdirSync(path.join(home, 'items'));
    assert.equal((await post(dev, `/api/items/${id}/decide`, page, { n: 1, decision: 'approve' }, signed)).status, 200);
  } finally {
    await vite.close();
    server.kill();
  }
});
