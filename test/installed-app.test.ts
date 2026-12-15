// The installed app a send opens on Windows (lib/installed-app.ts): its id, found in a browser profile, and the
// command line that opens it.
import { TMP } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { webAppId, installedApp, appArgs } from '../lib/installed-app.ts';

test("an app's id is Chromium's, from its manifest id", () => {
  // From Chromium's own tests (chrome/browser/web_applications/web_app_helpers_unittest.cc).
  assert.equal(webAppId('https://www.chromestatus.com/features'), 'fedbieoalmbobgfjapopkghdmhgncnaa');
  assert.equal(webAppId('https://events.google.com/io2016/?utm_source=web_app_manifest'), 'mjgafbdfajpigcjmkgmeokfbodbcfijl');
  assert.equal(webAppId('https://example.com/subapp'), 'ghmpeckcpimfdekfodogbnnpmkppngmo');
});

const ORIGINS = ['http://localhost:4848', 'http://127.0.0.1:4848', 'http://[::1]:4848'];

/** An AppData\Local with Chrome and Edge, their programs, and the app installed in the profiles given. */
function machine(name: string, installs: { browser: 'Chrome' | 'Edge'; profile: string; origin: string }[]) {
  const local = path.join(TMP, name, 'Local');
  const programs = path.join(TMP, name, 'Program Files');
  for (const [vendor, browser, exe] of [['Google', 'Chrome', 'chrome.exe'], ['Microsoft', 'Edge', 'msedge.exe']]) {
    fs.mkdirSync(path.join(programs, vendor, browser, 'Application'), { recursive: true });
    fs.writeFileSync(path.join(programs, vendor, browser, 'Application', exe), '');
    fs.mkdirSync(path.join(local, vendor, browser, 'User Data', 'Default'), { recursive: true });
  }
  for (const { browser, profile, origin } of installs) {
    const data = path.join(local, browser === 'Chrome' ? 'Google' : 'Microsoft', browser, 'User Data');
    fs.mkdirSync(path.join(data, profile, 'Web Applications', 'Manifest Resources', webAppId(`${origin}/`), 'Icons'), { recursive: true });
  }
  return { local: [local], programs: [programs], origins: ORIGINS };
}

test('with no app installed, there is none to open', () => {
  assert.equal(installedApp(machine('none', [])), null);
});

test('the app is found in the profile it was installed in, with that browser', () => {
  const app = installedApp(machine('edge', [{ browser: 'Edge', profile: 'Profile 2', origin: 'http://localhost:4848' }]));
  assert.ok(app);
  assert.equal(path.basename(app.exe), 'msedge.exe');
  assert.equal(app.profile, 'Profile 2');
  assert.equal(app.id, webAppId('http://localhost:4848/'));
});

test("Chrome's install comes before Edge's, and Default before other profiles", () => {
  const app = installedApp(machine('both', [
    { browser: 'Edge', profile: 'Default', origin: 'http://localhost:4848' },
    { browser: 'Chrome', profile: 'Profile 1', origin: 'http://localhost:4848' },
    { browser: 'Chrome', profile: 'Default', origin: 'http://localhost:4848' },
  ]));
  assert.equal(path.basename(app!.exe), 'chrome.exe');
  assert.equal(app!.profile, 'Default');
});

test('an app installed for another port is not bateson', () => {
  assert.equal(installedApp(machine('port', [{ browser: 'Chrome', profile: 'Default', origin: 'http://localhost:5000' }])), null);
});

test('it opens at the ticket address, moved to the origin it was installed from', () => {
  const app = installedApp(machine('ip', [{ browser: 'Chrome', profile: 'Default', origin: 'http://127.0.0.1:4848' }]))!;
  assert.equal(app.origin, 'http://127.0.0.1:4848');
  assert.deepEqual(appArgs(app, 'http://localhost:4848/?ticket=abc'), [
    '--profile-directory=Default',
    `--app-id=${webAppId('http://127.0.0.1:4848/')}`,
    '--app-launch-url-for-shortcuts-menu-item=http://127.0.0.1:4848/?ticket=abc',
  ]);
  // Asked only whether it can open one: no address.
  assert.deepEqual(appArgs(app, ''), ['--profile-directory=Default', `--app-id=${app.id}`]);
});
