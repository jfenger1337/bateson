// The bateson app as Chrome or Edge installed it (Install, in the address bar), found on disk. On Windows a send
// opens that app's own window, so it lands under its pinned taskbar button with its own icon. A bare --app window
// of the address is another program to Windows: a button of its own at the end of the taskbar, with the favicon.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Chromium's id for an installed web app, from its manifest id (the manifest's "id" resolved against its origin,
 * without a fragment): SHA-256 of the id, SHA-256 of that, its first 16 bytes in hex, each digit 0-f written a-p.
 * As chrome/browser/web_applications/app_id_helpers.cc and components/crx_file/id_util.cc make it.
 */
export function webAppId(manifestId: string): string {
  const once = crypto.createHash('sha256').update(manifestId).digest();
  const hex = crypto.createHash('sha256').update(once).digest('hex').slice(0, 32);
  return [...hex].map((d) => String.fromCharCode(97 + parseInt(d, 16))).join('');
}

// Chrome first, as for the --app window: where it is installed it is likely theirs.
const BROWSERS = [
  { data: ['Google', 'Chrome', 'User Data'], exe: ['Google', 'Chrome', 'Application', 'chrome.exe'] },
  { data: ['Microsoft', 'Edge', 'User Data'], exe: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] },
];

export type InstalledApp = { exe: string; profile: string; id: string; origin: string };

/**
 * The installed app: the browser, its profile and the app's id, for `--profile-directory=… --app-id=…`. `local`:
 * the AppData\Local folders the browsers keep their profiles in. `programs`: where their programs may be (a per-user
 * Chrome is under AppData\Local too, so those are tried as well). `origins`: the addresses bateson is served at, as
 * the app may have been installed from any of them. An app is installed in a profile while Chrome keeps its icons
 * there, in Web Applications\Manifest Resources\<id>: uninstalling it takes them away.
 */
export function installedApp({ local, programs, origins }: { local: string[]; programs: string[]; origins: string[] }): InstalledApp | null {
  for (const browser of BROWSERS) {
    for (const root of local) {
      const data = path.join(root, ...browser.data);
      let profiles: string[];
      try { profiles = fs.readdirSync(data, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { continue; }
      // Default first, then Profile 1, Profile 2…, as Chrome numbers them.
      profiles.sort((a, b) => (a === 'Default' ? -1 : b === 'Default' ? 1 : a.localeCompare(b, 'en', { numeric: true })));
      for (const profile of profiles) {
        for (const origin of origins) {
          const id = webAppId(`${origin}/`);
          if (!fs.existsSync(path.join(data, profile, 'Web Applications', 'Manifest Resources', id))) continue;
          const exe = [...programs, root].map((r) => path.join(r, ...browser.exe)).find((e) => fs.existsSync(e));
          if (exe) return { exe, profile, id, origin };
        }
      }
    }
  }
  return null;
}

/**
 * The command line that opens it at `url` (a ticket address, which signs it in), moved to the origin it was installed
 * from: a launch address outside the app's scope is not taken. Without `url`, it opens at its start page.
 */
export function appArgs(app: InstalledApp, url: string): string[] {
  const args = [`--profile-directory=${app.profile}`, `--app-id=${app.id}`];
  if (url) {
    const to = new URL(url);
    to.host = new URL(app.origin).host;
    args.push(`--app-launch-url-for-shortcuts-menu-item=${to.href}`);
  }
  return args;
}
