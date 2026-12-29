// `bateson send --diff`: the app and the agent read a plain unified diff, so what is sent is one whatever the
// repository's or the person's git settings make `git diff` print.
import { REPO, reset, childEnv } from './setup.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import store from '../lib/store.ts';

const CLI = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'cli', 'bateson.ts');
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: REPO });

beforeEach(reset);

fs.writeFileSync(path.join(REPO, 'kept.txt'), 'one\ntwo\n');
git('add', '.');
git('commit', '-qm', 'first');
fs.writeFileSync(path.join(REPO, 'kept.txt'), 'one\n2\n');
fs.writeFileSync(path.join(REPO, 'new.txt'), 'new\n');

for (const [setting, value] of [['diff.external', 'echo'], ['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true']]) {
  test(`with ${setting} set, a plain diff is sent`, () => {
    git('config', setting, value);
    try {
      const r = spawnSync(process.execPath, [CLI, 'send', '--title', 'T', '--note', 'n', '--diff'], { env: childEnv(), cwd: REPO, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const item = store.getItem(/^queued (q_\w+)/.exec(r.stdout)![1])!;
      const body = String(store.readBody(item, store.currentVersion(item)));
      assert.match(body, /^diff --git a\/kept\.txt b\/kept\.txt$/m);
      assert.match(body, /^-two\n\+2$/m);
      assert.match(body, /^diff --git a\/new\.txt b\/new\.txt$/m, 'an untracked file too');
      assert.match(body, /^\+new$/m);
    } finally { git('config', '--unset', setting); }
  });
}
