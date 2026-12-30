// Agents waiting on you in their own terminals: what the hooks note, and when bateson says so. The shapes of Claude
// Code's session list and hook input here were seen in 2.1.358.
import { reset, childEnv, CLAUDE, REPO } from './setup.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import store from '../lib/store.ts';
import { askOfTool, questionOf } from '../lib/stuck.ts';
import { watchStuck } from '../server/server.ts';

beforeEach(() => { reset(); store.writeConfig({ terminalWaits: true }); });

const HOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks');
const hook = (name: string, body: object, env: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, [path.join(HOOKS, `${name}.mjs`)], { input: JSON.stringify({ session_id: 's1', cwd: REPO, ...body }), env: childEnv(env), cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r;
};
/** Session s1's process (this one, which is alive) stands like this since `ago` ms. */
const claude = (status: string, ago = 0, more: object = {}) =>
  fs.writeFileSync(path.join(CLAUDE, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 's1', cwd: REPO, status, statusUpdatedAt: Date.now() - ago, ...more }));
const permission = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm publish', description: 'Publish' } };

test('a permission prompt is said once it has stood a while, with what it is for', () => {
  claude('waiting', 0, { waitingFor: 'permission prompt' });
  assert.equal(hook('stuck', permission).stdout, '', 'the prompt is not answered or changed');
  const now = store.stuck();
  assert.deepEqual(now.list, [], 'not at once: you may be sitting there');
  assert.ok(now.next && now.next > Date.now(), 'the server is told when to look again');
  const { list } = store.stuck(Date.now() + 11_000);
  assert.deepEqual(list.map(({ sessionId, repo, kind, what }) => ({ sessionId, repo, kind, what })), [{ sessionId: 's1', repo: 'repo', kind: 'permission', what: 'wants to run: npm publish' }]);
});

test('answered, it is gone at once, though no hook of bateson\'s says so', () => {
  claude('waiting', 60_000);
  hook('stuck', permission);
  assert.equal(store.stuck().list.length, 1);
  claude('busy');
  assert.deepEqual(store.stuck(Date.now() + 60_000), { list: [], next: null });
});

test('a prompt the hook said nothing about does not borrow what an earlier one was for', () => {
  hook('stuck', permission);
  claude('waiting', -120_000, { waitingFor: 'permission prompt' }); // opened two minutes after that note
  assert.equal(store.stuck(Date.now() + 200_000).list[0].what, 'needs your permission');
});

test('a turn that ends on a question is waiting too, until you write', () => {
  hook('nudge', { hook_event_name: 'Stop', last_assistant_message: 'It works.\n\nShould I push it?' });
  claude('idle');
  assert.deepEqual(store.stuck(Date.now() + 30_000).list, [], 'a minute to read it');
  assert.equal(store.stuck(Date.now() + 61_000).list[0]?.what, 'asks: Should I push it?');
  hook('catchup', { hook_event_name: 'UserPromptSubmit', prompt: 'yes' });
  assert.deepEqual(store.stuck(Date.now() + 61_000).list, []);
});

test('a turn that ends on anything else is not, nor a headless run, nor one whose question is in the queue', () => {
  claude('idle');
  hook('nudge', { hook_event_name: 'Stop', last_assistant_message: 'Pushed.' });
  assert.deepEqual(store.stuck(Date.now() + 61_000).list, []);
  hook('nudge', { hook_event_name: 'Stop', last_assistant_message: 'Should I push it?' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
  assert.deepEqual(store.stuck(Date.now() + 61_000).list, []);
  hook('nudge', { hook_event_name: 'Stop', last_assistant_message: 'Should I push it?' });
  const { id } = store.send({ kind: 'review', bodyType: 'markdown', title: 'Copy', note: 'n', body: 'Hello', source: {} });
  store.writeSession(store.getItem(id)!, { sessionId: 's1' });
  assert.deepEqual(store.stuck(Date.now() + 61_000).list, []);
});

test('with the setting off nothing is noted and nothing is said', () => {
  store.writeConfig({ terminalWaits: false });
  claude('waiting', 60_000);
  hook('stuck', permission);
  assert.equal(store.sessionRecord('s1'), null);
  assert.deepEqual(store.stuck(), { list: [], next: null });
});

test('a closed terminal is waiting for nobody', () => {
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(path.join(CLAUDE, `${gone}.json`), JSON.stringify({ pid: gone, sessionId: 's1', status: 'waiting', statusUpdatedAt: 1 }));
  assert.deepEqual(store.stuck().list, []);
});

test('the server hears of it from Claude Code\'s own list, and tells pages only when it changes', async () => {
  let told = 0;
  claude('busy');
  const look = watchStuck(() => { told++; });
  const until = async (n: number) => { for (let i = 0; i < 60 && told < n; i++) await new Promise((r) => setTimeout(r, 50)); };
  try {
    claude('idle');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(told, 0, 'a turn ending is no news');
    claude('waiting', 9_700); // 300 ms short of being said
    await until(1);
    assert.equal(told, 1);
    claude('busy');
    await until(2);
    assert.equal(told, 2);
  } finally { look.close(); }
});

test('what a prompt is for, in words', () => {
  const said = (tool: string, input: object) => askOfTool(tool, input as Record<string, unknown>, '/w/app').what;
  assert.equal(said('Edit', { file_path: '/w/app/src/a.ts' }), 'wants to change src/a.ts');
  assert.equal(said('Write', { file_path: '/etc/nginx/nginx.conf' }), 'wants to change nginx/nginx.conf');
  assert.equal(said('WebFetch', { url: 'https://example.com/a?token=1' }), 'wants to open example.com');
  assert.equal(said('WebFetch', { url: 'nonsense' }), 'wants to use WebFetch');
  assert.equal(said('mcp__claude_ai__send_message', {}), 'wants to use send message (claude ai)');
  assert.equal(said('ExitPlanMode', { plan: '...' }), 'has a plan for you to approve');
  assert.equal(said('AskUserQuestion', { questions: [{ question: 'Which colour?' }, { question: 'Which size?' }] }), 'asks: Which colour? (and 1 more)');
  assert.equal(said('AskUserQuestion', { questions: 'odd' }), 'asks you a question');
  assert.equal(said('Bash', { command: `echo ${'x'.repeat(300)}` }).length, 'wants to run: '.length + 140);
});

test('the question a message ends on', () => {
  const asks = (m: string) => questionOf(m)?.what ?? null;
  assert.equal(asks('Done. Should I push it?'), 'asks: Should I push it?');
  assert.equal(asks('**Which one should ship?**\n\n- A: the small one\n- B: the big one\n\nI would pick A.'), 'asks: Which one should ship?');
  assert.equal(asks('❓ **Q1** - **Keep v1.2 or move to v2?**: it matters.\n\n➡️ Keep it.'), 'asks: Q1 - Keep v1.2 or move to v2?');
  assert.equal(asks('Why did it fail? The port was taken.\n\nI freed it.\n\nAll tests pass.'), null, 'answered on the way');
  assert.equal(asks('Fixed.\n\n```\nreally?\n```'), null, 'code is not asking');
  assert.equal(asks('See https://x.test/a?b=1 for it.'), null);
  assert.equal(asks(''), null);
});

test('a question in a message drafted for someone else is not one to you', () => {
  const asks = (m: string) => questionOf(m)?.what ?? null;
  const letter = 'Hi Sam,\ncould you check that the app has the same one on the start page?';
  assert.equal(asks(`Here is a reply:\n\n> Hi Sam,\n> could you check it?`), null, 'quoted');
  assert.equal(asks(`Here is a reply:\n\n${letter}\n\nThanks,\nJo`), null, 'a letter');
  assert.equal(asks(`Here is a reply:\n\n${letter}`), null, 'a letter with no sign-off');
  assert.equal(asks(`**Hej Sam**\n\nKan du tjekke den?\n\nMvh Jo`), null, 'in Danish');
  assert.equal(asks(`> could you check it?\n\nWant me to send it?`), 'asks: Want me to send it?', 'the one after a quote is');
  assert.equal(asks(`${letter}\n\nThanks,\nJo\n\nIs the tone right?`), 'asks: Is the tone right?', 'and after a letter');
  assert.equal(asks(`${letter}\n\nShould I send it?`), 'asks: Should I send it?', 'and after one with no sign-off');
  assert.equal(asks('Hi! Should I push it?'), 'asks: Should I push it?', 'a greeting to you is not a letter');
  assert.equal(asks('Best is the small one.\n\nShip it?'), 'asks: Ship it?');
});
