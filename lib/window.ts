// The window bateson opens on Windows and in WSL, which have no bateson app, by `bateson open` and by a send when no
// page is open: the app Chrome or Edge installed, where it is installed (lib/installed-app.ts: its own window, under
// its pinned taskbar button); else the page in Chrome's or Edge's app mode (--app: no tabs, no address bar); else
// the default browser.
//
// The app mode window runs, on Windows, on a browser profile of bateson's own, in AppData\Local\bateson\window,
// and not in yours:
// - its own browser process, so a browser busy with your other tabs does not hold up its keys and paints;
// - no extensions, which otherwise run in every page, bateson's included, and watch each change it makes;
// - a browser that was not running starts with bateson alone, not with every tab of your last session restored
//   first;
// - never slowed down behind other windows, so a question that arrives while it is covered is there, drawn, the
//   moment you look.
// An app you installed stays in your profile, where you installed it and pinned it. The profile is outside
// ~/.bateson, which the server watches: a browser writes to its profile all the time. In WSL the browser is a
// Windows program that cannot be given a profile path from here without asking Windows, so it opens in your own
// profile, as before. BATESON_OPEN_WITH opens the address with another program instead (any
// system, for trying it), and BATESON_NO_OPEN turns opening off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installedApp, appArgs, type InstalledApp } from './installed-app.ts';

export interface Opener { exe: string; args: string[] }

const WSL = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => platform === 'linux' && (!!env.WSL_DISTRO_NAME || /microsoft/i.test(os.release()));

/**
 * The browser profile bateson's window runs on, on Windows: in the home folder's AppData\Local (where LOCALAPPDATA
 * is unless moved), found from the home folder, so an install or uninstall run with a scratch home leaves yours alone.
 */
export function windowProfile(home = os.homedir()): string {
  return path.win32.join(home, 'AppData', 'Local', 'bateson', 'window');
}

/** What the window is opened with, on a profile of its own: the flags for what the top of this file says. */
export const WINDOW_FLAGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];

/** How to open `url` as bateson's window here, or null where nothing should (a Mac, plain Linux, BATESON_NO_OPEN). */
export function pageOpener(url: string, { env = process.env, platform = process.platform, exists = fs.existsSync, port = 4848, installed = installedApp }: {
  env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; exists?: (p: string) => boolean; port?: number | string; installed?: typeof installedApp;
} = {}): Opener | null {
  if (env.BATESON_NO_OPEN) return null;
  if (env.BATESON_OPEN_WITH) return { exe: env.BATESON_OPEN_WITH, args: [url] };
  const win = platform === 'win32';
  let roots: string[], local: string[], windir: string;
  if (win) {
    local = [env.LOCALAPPDATA].filter((r): r is string => !!r);
    roots = [env.ProgramFiles, env['ProgramFiles(x86)'], ...local].filter((r): r is string => !!r);
    windir = env.SystemRoot || 'C:\\Windows';
  } else if (WSL(env, platform)) {
    local = windowsLocalAppData();
    roots = ['/mnt/c/Program Files', '/mnt/c/Program Files (x86)', ...local];
    windir = '/mnt/c/Windows';
  } else return null;
  const app: InstalledApp | null = installed({ local, programs: roots, origins: [`http://localhost:${port}`, `http://127.0.0.1:${port}`, `http://[::1]:${port}`] });
  if (app) return { exe: app.exe, args: appArgs(app, url) };
  // Chrome first, where it is installed (it is likely theirs), then Edge, which every Windows machine has. Joined
  // with the separator of the system the browser runs on, which in WSL is not this one's.
  const join = win ? path.win32.join : path.posix.join;
  for (const browser of [['Google', 'Chrome', 'Application', 'chrome.exe'], ['Microsoft', 'Edge', 'Application', 'msedge.exe']]) {
    for (const root of roots) {
      const exe = join(root, ...browser);
      if (exists(exe)) return { exe, args: win ? [`--app=${url}`, `--user-data-dir=${windowProfile()}`, ...WINDOW_FLAGS] : [`--app=${url}`] };
    }
  }
  const explorer = join(windir, 'explorer.exe');
  return exists(explorer) ? { exe: explorer, args: [url] } : null;
}

/** In WSL, the Windows accounts' AppData\Local folders, where Chrome and Edge keep their profiles. */
function windowsLocalAppData(): string[] {
  const users = '/mnt/c/Users';
  try {
    return fs.readdirSync(users).filter((u) => !['Public', 'Default', 'Default User', 'All Users'].includes(u))
      .map((u) => path.join(users, u, 'AppData', 'Local')).filter((d) => fs.existsSync(d));
  } catch { return []; }
}
