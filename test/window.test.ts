// The window bateson opens on Windows (lib/window.ts): Chrome's or Edge's app mode, on a browser profile of its own.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { pageOpener, windowProfile, WINDOW_FLAGS } from '../lib/window.ts';

const URL = 'http://localhost:4848/?ticket=abc';
const WIN_ENV = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local', SystemRoot: 'C:\\Windows' };
const only = (...files: string[]) => (p: string) => files.includes(p);

test('on Windows the page opens in Chrome, as an app, on a profile of its own, outside the queue', () => {
  const how = pageOpener(URL, { env: WIN_ENV, platform: 'win32', exists: only('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'), installed: () => null });
  assert.equal(how?.exe, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  assert.deepEqual(how?.args, [`--app=${URL}`, `--user-data-dir=${windowProfile()}`, ...WINDOW_FLAGS]);
  assert.ok(how.args.includes('--disable-extensions'));
  assert.ok(how.args.includes('--disable-backgrounding-occluded-windows'));
  assert.equal(windowProfile('C:\\Users\\sam'), 'C:\\Users\\sam\\AppData\\Local\\bateson\\window');
  assert.ok(!windowProfile().includes('.bateson'), 'the server watches ~/.bateson, and a browser writes to its profile all the time');
});

test('on Windows without Chrome, Edge; without either, the default browser', () => {
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  assert.equal(pageOpener(URL, { env: WIN_ENV, platform: 'win32', exists: only(edge), installed: () => null })?.exe, edge);
  assert.deepEqual(pageOpener(URL, { env: WIN_ENV, platform: 'win32', exists: only('C:\\Windows\\explorer.exe'), installed: () => null }), { exe: 'C:\\Windows\\explorer.exe', args: [URL] });
});

test('an app Chrome or Edge installed opens in its own profile, under its pinned button, before any window of bateson\'s own', () => {
  const app = { exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', profile: 'Default', id: 'abcdefghijklmnopabcdefghijklmnop', origin: 'http://localhost:4848' };
  let asked: string[] = [];
  const how = pageOpener(URL, { env: WIN_ENV, platform: 'win32', exists: () => true, installed: ({ origins }) => { asked = origins; return app; } });
  assert.equal(how?.exe, app.exe);
  assert.ok(how.args.includes('--app-id=abcdefghijklmnopabcdefghijklmnop'));
  assert.ok(!how.args.some((a) => a.startsWith('--user-data-dir')), 'the app stays in the profile it was installed in');
  assert.deepEqual(asked, ['http://localhost:4848', 'http://127.0.0.1:4848', 'http://[::1]:4848']);
});

test('BATESON_OPEN_WITH and BATESON_NO_OPEN win over the browser; a Mac and plain Linux open nothing', () => {
  const chrome = only('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  assert.deepEqual(pageOpener(URL, { env: { ...WIN_ENV, BATESON_OPEN_WITH: 'firefox' }, platform: 'win32', exists: chrome }), { exe: 'firefox', args: [URL] });
  assert.equal(pageOpener(URL, { env: { ...WIN_ENV, BATESON_NO_OPEN: '1' }, platform: 'win32', exists: chrome }), null);
  assert.equal(pageOpener(URL, { env: {}, platform: 'darwin', exists: () => true }), null);
  if (!/microsoft/i.test(os.release())) assert.equal(pageOpener(URL, { env: {}, platform: 'linux', exists: () => true }), null);
});

test('in WSL the Windows browser opens the page in its own profile, which cannot be named from here', () => {
  const how = pageOpener(URL, { env: { WSL_DISTRO_NAME: 'Ubuntu' }, platform: 'linux', exists: only('/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe'), installed: () => null });
  assert.deepEqual(how, { exe: '/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe', args: [`--app=${URL}`] });
});
