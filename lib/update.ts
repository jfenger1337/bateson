// Updating bateson from the app. bateson runs from its git checkout (the skills are links into it, the hooks and
// the command run from it), so an update is: fetch, fast-forward, install what changed, build, run the installer,
// and let the server quit so whatever keeps it running (launchd on a Mac, scripts/keepalive.ts on Windows) starts
// the new one (or, under `bateson serve`, the command does). A server nothing restarts says so, and the page's
// Restart starts its replacement. A checkout with changed files is never touched. Commits of its own that are
// nowhere on GitHub are kept: the update moves them onto the new version (a rebase), unless the two change the same
// lines. A failed update goes back to the commit it started from. What happened is kept in ~/.bateson/update.json, so the page can say it after a restart.
//
// The checkout can also move without an update: a `git pull` by hand, or an agent that commits in the folder bateson
// runs from. Then what runs is older than what is there, so the server builds it and starts again (sync, below).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import store from './store.ts';
import type { UpdateView } from './types.ts';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
/** Linux inside WSL, where Windows starts the server at login as on native Windows (scripts/install.ts). */
export const WSL = process.platform === 'linux' && (!!process.env.WSL_DISTRO_NAME || /microsoft/i.test(os.release()));
const DAY = 24 * 3600 * 1000;
const MAX_CHANGES = 30;
const MAC_APP = path.join(os.homedir(), 'Applications', 'bateson.app');
// What goes into the Mac app (mac/build.sh): an update that changes any of it rebuilds the app.
const MAC_APP_FILES = ['web/public/waiting.html', 'web/public/fonts/schibstedgrotesk-normal.woff2', 'web/public/fonts/LICENSE-SchibstedGrotesk.txt'];
const inMacApp = (f: string) => f.startsWith('mac/') || MAC_APP_FILES.includes(f);

/** Runs a command in the checkout; resolves with its output, or rejects with it on `output`. */
export type Run = (cmd: string, args: string[], opts?: { timeout?: number }) => Promise<string>;

/** The exit code that asks for the server to be started again. `bateson serve` restarts only on this one. */
export const RESTART = 75;

const NONE: UpdateView = { state: 'current', changes: [], more: 0 };
const home = (p: string) => p.replace(os.homedir(), '~');

export function readUpdate(file = path.join(store.ROOT, 'update.json')): UpdateView {
  let v: UpdateView;
  try { v = { ...NONE, ...JSON.parse(fs.readFileSync(file, 'utf8')) as UpdateView }; } catch { v = NONE; }
  return { ...v, version: running() };
}

/**
 * The commit this server runs, read once: an update restarts the server, so it cannot change underneath. Undefined
 * where the folder is not a git checkout.
 */
let ran: UpdateView['version'] | null = null;
function running() {
  if (ran !== null) return ran;
  try {
    const [hash, date] = execFileSync('git', ['log', '-1', '--format=%h%x09%cI'], { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim().split('\t');
    ran = hash && date ? { hash, date } : undefined;
  } catch { ran = undefined; }
  return ran;
}

/** Whether a check is due: on, and none in the last day. */
export function due(v: UpdateView, now = Date.now()) {
  return !v.checkedAt || now - Date.parse(v.checkedAt) > DAY - 3600 * 1000;
}

/**
 * Commands in `cwd`, with this Node's folder first on PATH: launchd starts the server with a bare PATH, and npm
 * lives next to node. Git never stops to ask for a password.
 */
export function runner(cwd: string): Run {
  return (cmd, args, { timeout = 10 * 60_000 } = {}) => new Promise((resolve, reject) => {
    const env = { ...process.env, PATH: [path.dirname(process.execPath), process.env.PATH].join(path.delimiter), GIT_TERMINAL_PROMPT: '0' };
    // npm is npm.cmd on Windows, which Node only starts through a shell.
    const child = spawn(cmd, args, { cwd, env, windowsHide: true, shell: WIN && cmd === 'npm' });
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', (e) => { clearTimeout(timer); reject(Object.assign(e, { output: out })); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(Object.assign(new Error(`${cmd} ${args.join(' ')} stopped with code ${code}`), { output: out }));
    });
  });
}

/**
 * Whether something starts the server again when it quits. `bateson serve` does; on a Mac launchd is its parent (the
 * login item has KeepAlive); on Windows and in WSL scripts/keepalive.ts is, and its pid is in server.pid. Started some other way
 * (npm start), nothing is.
 */
export function supervised() {
  // `bateson serve` names itself, so a server it did not start (its child's child) does not count on it.
  if (process.env.BATESON_SERVE_PID && process.env.BATESON_SERVE_PID === String(process.ppid)) return true;
  // The login item starts the server with --login (scripts/install.ts). A parent of pid 1 says nothing: a server
  // relaunched after an update, or left by a `bateson serve` that was killed, is handed to launchd too, and one that
  // quit to be restarted would stay down.
  if (process.platform === 'darwin') return process.argv.includes('--login') || (process.env.XPC_SERVICE_NAME || '').includes('com.bateson.server');
  if (WIN || WSL) { try { return fs.readFileSync(path.join(store.ROOT, 'server.pid'), 'utf8').trim() === String(process.ppid); } catch { return false; } }
  return false;
}

/**
 * The oldest Node a version of bateson runs on, from its package.json's engines.node, as [major, minor, patch]: null
 * when it names none, or in another form than ">=x.y.z" (a range this does not read is no reason to stop an update).
 */
export function needsNode(pkg: string): number[] | null {
  let range: unknown;
  try { range = (JSON.parse(pkg) as { engines?: { node?: unknown } })?.engines?.node; } catch { return null; }
  const m = typeof range === 'string' ? /^\s*>=\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/.exec(range) : null;
  return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : null;
}
const older = (a: number[], b: number[]) => (a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2]);
/** 24, 22.18 or 22.18.1, as people write a Node version. */
const version = (v: number[]) => (v[2] ? v.join('.') : v[1] ? `${v[0]}.${v[1]}` : String(v[0]));

/**
 * For a server nothing restarts: start the new one on its own, in the background with its output in server.log. It
 * waits for this one to quit and free the port (server/server.ts reads BATESON_REPLACES).
 */
export function relaunch(repo = REPO) {
  store.ensureRoot();
  const log = fs.openSync(path.join(store.ROOT, 'server.log'), 'a');
  spawn(process.execPath, [path.join(repo, 'server', 'server.mjs')], {
    cwd: repo, detached: true, windowsHide: true, stdio: ['ignore', log, log],
    env: { ...process.env, BATESON_REPLACES: String(process.pid), BATESON_SERVE_PID: '' },
  }).unref();
  fs.closeSync(log);
}

/** The last lines a failed command printed, for the page. */
function tail(e: unknown) {
  const out = String((e as { output?: string }).output || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const last = out.slice(-3).join(' ') || (e as Error).message || String(e);
  return last.length > 300 ? `...${last.slice(-297)}` : last;
}

export function openUpdater({
  repo = REPO, file = path.join(store.ROOT, 'update.json'), run = runner(repo), restartable = supervised,
  exit = () => process.exit(RESTART), replace = () => relaunch(repo), onChange = () => {}, macApp = MAC_APP, node = process.versions.node,
  quitAfter = 300, started = running()?.hash,
}: { repo?: string; file?: string; run?: Run; restartable?: () => boolean; exit?: () => void; replace?: () => void; onChange?: () => void; macApp?: string; node?: string; quitAfter?: number; started?: string } = {}) {
  let busy = false;
  let quitting = false; // the server is on its way out: nothing new is begun
  const quit = () => { quitting = true; setTimeout(exit, quitAfter); }; // after the response, so the page hears of it
  const read = () => readUpdate(file);
  function save(v: UpdateView) {
    if (path.dirname(file) === store.ROOT) store.ensureRoot(); else fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    // The running version is read live (readUpdate), not kept: after an update the kept one would be the old one.
    fs.writeFileSync(tmp, JSON.stringify({ ...v, version: undefined }, null, 2));
    fs.renameSync(tmp, file);
    onChange();
    return v;
  }
  const git = async (...args: string[]) => (await run('git', args)).trim();
  const where = home(repo);

  /** What a new commit in the checkout needs before it can run: its dependencies if they changed, the build, the installer. */
  async function setUp(files: string[], step: (s: string) => void) {
    if (files.some((f) => f === 'package.json' || f === 'package-lock.json')) { step('Installing what it needs'); await run('npm', ['ci', '--no-audit', '--no-fund']); }
    step('Building'); await run('npm', ['run', 'build']);
    // --updating: the installer leaves the server to quit by itself; restarting it from here would stop this.
    step('Setting it up'); await run(process.execPath, [path.join(repo, 'scripts', 'install.ts'), '--updating']);
  }

  /** The Mac window is its own small app, rebuilt only when it changed and only if it is installed. Returns what to say if that failed. */
  async function rebuildMacApp(files: string[], step: (s: string) => void): Promise<string | undefined> {
    if (process.platform !== 'darwin' || !files.some(inMacApp) || !fs.existsSync(macApp)) return undefined;
    step('Rebuilding the Mac app');
    try { await run('bash', [path.join(repo, 'mac', 'build.sh'), '--install']); await run('open', [macApp]); return undefined; }
    catch { return `The Mac app could not be rebuilt. Run mac/build.sh --install in ${where}.`; }
  }

  /** Fetch, and say whether there is a new version and whether it can be installed from here. */
  async function check(): Promise<UpdateView> {
    if (busy) return read();
    busy = true;
    try { return save(await look()); } finally { busy = false; }
  }

  async function look(): Promise<UpdateView> {
    const prev = read();
    const kept = { updatedAt: prev.updatedAt, note: prev.note };
    const checkedAt = new Date().toISOString();
    let upstream: string;
    try { upstream = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'); } catch {
      return { ...NONE, ...kept, checkedAt, state: 'blocked', reason: `${where} does not follow a branch on GitHub, so bateson cannot update it. Update it there by hand with git.` };
    }
    try { await run('git', ['fetch', '--quiet', upstream.split('/')[0]], { timeout: 60_000 }); } catch {
      return { ...prev, checkedAt, error: 'GitHub could not be reached. bateson tries again tomorrow.' };
    }
    // Installed, but this server is still the old one: a check keeps saying so until it is restarted (recover()
    // clears it when the new one starts).
    if (!Number(await git('rev-list', '--count', 'HEAD..@{u}'))) return prev.state === 'restart' ? { ...prev, checkedAt } : { ...NONE, ...kept, checkedAt };
    // The changes are said by what they do: a merge says only which branch came in, so merges are left out.
    const behind = (await git('log', '--no-merges', '--format=%h%x09%s', 'HEAD..@{u}')).split('\n').filter(Boolean)
      .map((l) => { const [hash, ...s] = l.split('\t'); return { hash, subject: s.join('\t') }; });
    const changes = behind.slice(0, MAX_CHANGES);
    const more = behind.length - changes.length;
    const ahead = Number(await git('rev-list', '--count', '@{u}..HEAD'));
    // Porcelain lines are "XY path": not trimmed, or the first loses a column. An npm install that rewrote the
    // lockfile is not a change of yours; the update puts it back.
    const changed = (await run('git', ['status', '--porcelain', '--untracked-files=no'])).split('\n').filter(Boolean)
      .map((l) => l.slice(3)).filter((f) => f !== 'package-lock.json');
    // A new version that needs a newer Node than the one bateson runs on would install, then fail to start (the
    // server, the hooks and the command all run on it): say so now, and touch nothing.
    const need = needsNode(await git('show', '@{u}:package.json').catch(() => ''));
    const own = !ahead || changed.length ? '' : await ownCommits(ahead);
    const blocked = own
      || (changed.length ? `You have changed ${changed.length === 1 ? 'a file' : `${changed.length} files`} in ${where} (${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ', ...' : ''}), so bateson leaves it alone. Commit or undo ${changed.length === 1 ? 'it' : 'them'}, then check again.`
        : need && older(node.split('.').map(Number), need) ? `The new version needs Node ${version(need)} or newer, and bateson runs on Node ${node} (${home(process.execPath)}). Install a newer Node, run node ${path.join(repo, 'scripts', 'install.mjs')} --login with it, then check again.`
          : '');
    return { ...kept, checkedAt, changes, more, state: blocked ? 'blocked' : 'available', ...(blocked ? { reason: blocked } : ahead ? { own: ahead } : {}) };
  }

  /**
   * Why the checkout's own commits cannot be moved onto the new version, or '' when they can. Commits that are also
   * on another branch on GitHub are not rewritten. A conflict is found by merging the two without touching the
   * folder (git merge-tree, which prints the tree it made and then the files in conflict); a git too old for that
   * says nothing here, and the update finds out when it tries.
   */
  async function ownCommits(ahead: number): Promise<string> {
    const them = ahead === 1 ? 'a commit' : `${ahead} commits`;
    if (Number(await git('rev-list', '--count', 'HEAD', '--not', '--remotes')) < ahead) {
      return `${where} has ${them} of your own that ${ahead === 1 ? 'is' : 'are'} also on another branch on GitHub, so bateson leaves it alone. Merge the new version there with git pull.`;
    }
    try { await git('merge-tree', '--write-tree', '--name-only', 'HEAD', '@{u}'); return ''; } catch (e) {
      const [tree, ...rest] = String((e as { output?: string }).output || '').split('\n');
      if (!/^[0-9a-f]{40,64}$/.test(tree.trim())) return '';
      const files = rest.slice(0, rest.indexOf('')).filter(Boolean);
      return `${where} has ${them} of your own, and the new version changes the same lines (${files.slice(0, 3).join(', ')}${files.length > 3 ? ', ...' : ''}). Bring the two together there with git pull --rebase, then check again.`;
    }
  }

  /** Install the new version. Resolves once it is in place (or undone); the server quits right after. */
  async function apply(): Promise<UpdateView> {
    if (busy || quitting) return read();
    busy = true;
    let v: UpdateView = read();
    const step = (s: string) => { save({ ...v, state: 'updating', step: s, reason: undefined, error: undefined }); };
    try {
      v = save(await look());
      if (v.state !== 'available') return v;
      const old = await git('rev-parse', 'HEAD');
      step('Getting the new version');
      await run('git', ['checkout', '--', 'package-lock.json']).catch(() => {});
      if (!v.own) await git('merge', '--ff-only', '--quiet', '@{u}');
      else {
        // Their own commits go on top of the new version. One that does not fit is not forced: the folder goes
        // back to how it was, commits and all.
        try { await git('rebase', '--quiet', '@{u}'); } catch (e) {
          await git('rebase', '--abort').catch(() => {});
          await git('reset', '--keep', old).catch(() => {});
          return save({ ...v, state: 'failed', step: undefined, reason: `Your ${v.own === 1 ? 'commit' : 'commits'} in ${where} could not be moved onto the new version, so bateson left the folder as it was. Bring the two together there with git pull --rebase. ${tail(e)}` });
        }
      }
      const files = (await git('diff', '--name-only', old, 'HEAD')).split('\n');
      const deps = files.some((f) => f === 'package.json' || f === 'package-lock.json');
      try { await setUp(files, step); } catch (e) {
        step('Going back to the version you had');
        let back = true;
        try {
          await git('reset', '--keep', old);
          if (deps) await run('npm', ['ci', '--no-audit', '--no-fund']);
          await run('npm', ['run', 'build']);
          // The new installer may have got as far as changing the hooks: the old one puts its own back.
          await run(process.execPath, [path.join(repo, 'scripts', 'install.ts'), '--updating']);
        } catch { back = false; /* the old code is still what is running, but it may not start again */ }
        const reason = back
          ? `The update did not go through, so bateson went back to the version you had. ${tail(e)}`
          : `The update did not go through, and going back to the version you had did not finish either, so bateson may not start next time. In ${where}, run npm ci, npm run build and node scripts/install.mjs --login. ${tail(e)}`;
        return save({ ...v, state: 'failed', step: undefined, reason });
      }
      const note = await rebuildMacApp(files, step);
      const updatedAt = new Date().toISOString();
      if (!restartable()) return save({ ...NONE, checkedAt: v.checkedAt, updatedAt, note, state: 'restart', reason: 'The server running now is still the old one: restart it to finish.' });
      save({ ...NONE, checkedAt: v.checkedAt, updatedAt, note });
      quit();
      return read();
    } catch (e) {
      return save({ ...v, state: 'failed', step: undefined, reason: `The update did not start. ${tail(e)}` });
    } finally { busy = false; }
  }

  let startedAt = ''; // `started` in full, worked out once
  let tried = ''; // the commit sync last built, or could not: it is not built again until the checkout moves on

  /**
   * Build what the checkout has moved to, when that is another commit than this server started on, and start again,
   * as an update does. Asked every minute (server/server.ts). Nothing is undone when the build fails: the commit is
   * theirs, so it says what to run, and the next commit is tried afresh. Not in the middle of a rebase or a bisect,
   * where HEAD is on no branch and passes through commits nobody means to run.
   */
  async function sync(): Promise<UpdateView> {
    if (busy || quitting || !started) return read();
    busy = true;
    const v = read();
    try {
      const head = await git('rev-parse', 'HEAD');
      startedAt ||= await git('rev-parse', started);
      if (head === startedAt || head === tried) return v;
      if (!await git('symbolic-ref', '-q', 'HEAD').catch(() => '')) return v;
      tried = head;
      // A new version on GitHub that it knew of is still there afterwards.
      const kept: UpdateView = v.state === 'available' || v.state === 'blocked' ? v : { ...NONE, checkedAt: v.checkedAt, updatedAt: v.updatedAt };
      const step = (s: string) => { save({ ...kept, state: 'updating', step: s, reason: undefined, error: undefined }); };
      const files = (await git('diff', '--name-only', startedAt, head)).split('\n');
      try { await setUp(files, step); } catch (e) {
        return save({ ...kept, state: 'failed', step: undefined, reason: `${where} has moved on from the version that is running, and the new one could not be built. Run npm run build there. ${tail(e)}` });
      }
      const note = await rebuildMacApp(files, step);
      const updatedAt = new Date().toISOString();
      if (!restartable()) return save({ ...kept, updatedAt, note, step: undefined, state: 'restart', reason: 'The server running now is still the old one: restart it to finish.' });
      save({ ...kept, updatedAt, note, step: undefined });
      quit();
      return read();
    } catch { return v; } finally { busy = false; }
  }

  /**
   * Quit, for the new version to start: whatever keeps the server running starts it again, and when nothing does,
   * its replacement is started first. Not while an update is under way.
   */
  function restart() {
    if (busy || quitting) return false;
    busy = true;
    if (!restartable()) replace();
    quit();
    return true;
  }

  /** At start: an update the last server never finished (it was stopped partway) is said as failed. */
  function recover() {
    const v = read();
    // Waiting for a restart, and this is it: done.
    if (v.state === 'restart') { save({ ...v, state: 'current', reason: undefined }); return; }
    if (v.state === 'updating') save({ ...v, state: 'failed', step: undefined, reason: `The update stopped partway, when bateson was closed. Check ${where} with git status, then update again.` });
  }

  return { read, check, apply, sync, restart, recover };
}
