// What the installer leaves of yours in ~/.claude: a skill of your own linked under a name bateson uses, and a hook
// of yours added to one of bateson's entries in settings.json. Run against a home of its own.
import { TMP, childEnv } from './setup.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skip = process.platform === 'win32' && 'a symlink needs Developer Mode on Windows';

function home() {
  const dir = fs.mkdtempSync(path.join(TMP, 'home-'));
  fs.mkdirSync(path.join(dir, '.claude', 'skills'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{}\n');
  const env = childEnv({ HOME: dir, USERPROFILE: dir, BATESON_HOME: path.join(dir, '.bateson') });
  const install = (...args: string[]) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'install.ts'), ...args], { env, encoding: 'utf8' });
  return { dir, install, settings: path.join(dir, '.claude', 'settings.json'), ama: path.join(dir, '.claude', 'skills', 'ama') };
}

function ownSkill(dir: string) {
  const mine = path.join(dir, 'dotfiles', 'ama');
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, 'SKILL.md'), '# mine\n');
  return mine;
}

test('a skill of yours linked under a name bateson uses is never replaced, nor removed on uninstall', { skip }, () => {
  const { dir, install, ama } = home();
  const mine = ownSkill(dir);
  fs.symlinkSync(mine, ama);
  const r = install();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /skills\/ama exists and is not bateson's link/);
  assert.equal(fs.readlinkSync(ama), mine, 'nothing was changed');
  // Installed without it, then yours put back in its place: uninstall leaves it.
  fs.rmSync(ama);
  assert.equal(install().status, 0);
  assert.equal(fs.readlinkSync(ama), path.join(ROOT, 'skill', 'ama'));
  fs.rmSync(ama);
  fs.symlinkSync(mine, ama);
  const u = install('--uninstall');
  assert.equal(u.status, 0, u.stderr);
  assert.match(u.stdout, /left ~\/\.claude\/skills\/ama: it is not bateson's/);
  assert.equal(fs.readlinkSync(ama), mine);
  assert.equal(fs.lstatSync(path.join(dir, '.claude', 'skills', 'bateson'), { throwIfNoEntry: false }), undefined, 'bateson\'s own links go');
});

test('a hook of yours in one of bateson\'s entries stays through a reinstall and an uninstall', { skip }, () => {
  const { install, settings } = home();
  assert.equal(install().status, 0);
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  s.hooks.PostToolUse.find((e: { _bateson?: boolean }) => e._bateson).hooks.push({ type: 'command', command: 'echo my-own-hook' });
  fs.writeFileSync(settings, JSON.stringify(s, null, 2));
  assert.equal(install().status, 0);
  assert.equal(fs.readFileSync(settings, 'utf8').match(/my-own-hook/g)?.length, 1, 'kept, once');
  assert.equal(install('--uninstall').status, 0);
  const after = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(after.hooks.PostToolUse, [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo my-own-hook' }] }]);
});

test('the queue\'s folder is yours alone from the install on, and from a session\'s first hook', { skip: process.platform === 'win32' && 'Windows keeps a profile\'s folders to their owner' }, async () => {
  const { dir, install } = home();
  assert.equal(install().status, 0);
  assert.equal(fs.statSync(path.join(dir, '.bateson')).mode & 0o077, 0, 'after an install');
  // A session's hook before anything else: the folder it makes is closed, and one made open before is closed too.
  const { openStore } = await import('../lib/store.ts');
  for (const made of [false, true]) {
    const root = fs.mkdtempSync(path.join(TMP, 'queue-'));
    if (made) fs.chmodSync(root, 0o755); else fs.rmSync(root, { recursive: true });
    openStore(root, { claudeDir: null }).touchSession('S', TMP, 'working');
    assert.equal(fs.statSync(root).mode & 0o077, 0, made ? 'one made open before' : 'one the hook made');
  }
});

test('the copies of settings.json bateson keeps do not pile up, and uninstall leaves none it does not need', () => {
  const { dir, install, settings } = home();
  const copies = () => fs.readdirSync(path.join(dir, '.claude')).filter((n) => n.startsWith('settings.json.bak-bateson-'));
  assert.equal(install().status, 0);
  // Each time the hooks have to be put back, a copy is kept first: only the first and the newest stay.
  for (let i = 0; i < 3; i++) {
    const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
    delete s.hooks;
    fs.writeFileSync(settings, JSON.stringify(s, null, 2) + '\n');
    assert.equal(install().status, 0);
  }
  assert.equal(copies().length, 2);
  // Uninstall puts the file from before bateson back exactly, so no copy is needed any more.
  const u = install('--uninstall');
  assert.equal(u.status, 0, u.stderr);
  assert.equal(fs.readFileSync(settings, 'utf8'), '{}\n');
  assert.deepEqual(copies(), []);
  assert.match(u.stdout, /removed .*older cop.* of settings\.json/);
  // Settings changed since the install: uninstall keeps the one copy it made, of the file as it was before it.
  assert.equal(install().status, 0);
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  fs.writeFileSync(settings, JSON.stringify({ ...s, theme: 'dark' }, null, 2) + '\n');
  assert.equal(install('--uninstall').status, 0);
  assert.equal(copies().length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.claude', copies()[0]), 'utf8')).theme, 'dark');
});
