<img src="docs/logo.svg" width="87" height="87" alt="">

# bateson

a window where your coding agents ask you things, one at a time, and wait for the answer.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="bateson showing one question from an agent, with its options and the agent's recommendation">
</picture>

i'm [jonas](https://github.com/jfenger1337). i do most of my work by letting claude code interview me first, until every decision that matters is mine. a terminal is a poor place for that: long questions scroll past, and with several agents running, one waits on me for an hour while another guesses and builds on the guess.

so when an agent needs me, it sends the question to bateson and stops. i answer in one window, and the agent picks up with my answer, even hours later. every question has a few options and the agent's pick with its reasons. taking it is one key. it all runs locally: the queue is a folder (`~/.bateson`) and nothing of yours is sent anywhere. the one thing bateson asks the internet is, once a day, whether github has a newer version of it (you can turn that off in settings).

it's built for one person on a mac using claude code. it runs on windows too (CI installs and uninstalls it there on every push), but i don't use it there daily, so tell me if something breaks. fork it, change it, PRs welcome.

## install

you need macOS or Windows 10/11, node 22.18+, and [claude code](https://claude.com/claude-code). it's early, and the installer adds hooks to every claude code session on your machine.

node 22.18 is the first that runs typescript as it is, which is all bateson is. to check yours:

```bash
node -p '[process.versions.node, process.execPath, Boolean(process.features && process.features.typescript)].join(" ")'
```

it prints the version, where that node is, and `true` if it can run bateson. `false` on an older version means you need a newer node first. `false` on 22.18 or newer means its typescript support is turned off, usually by `--no-experimental-strip-types` in `NODE_OPTIONS`.

the easy way is to paste this into a claude code session:

```
install bateson for me from https://github.com/jfenger1337/bateson.

- clone it into ~/bateson and follow docs/install.md in the repository.
- before you change anything outside ~/bateson, tell me what you will change and wait for my yes.
- if a step fails, stop and tell me what failed and what would fix it. don't install or upgrade anything else to get past it.
- if ~/bateson already holds bateson, update it and run the installer again.
```

or by hand (same commands in powershell):

```bash
git clone https://github.com/jfenger1337/bateson.git ~/bateson
cd ~/bateson
npm install
npm run build
node scripts/install.mjs --login
```

you get the `bateson` command, the skills, the hooks in `~/.claude/settings.json` (backed up first), and the server started at login. keep the folder where it is. all of it runs on the node you installed with: if you remove that node or switch to another, run `node scripts/install.mjs --login` again with the new one. until you do, bateson says which node it needs and which one it found, in the terminal, the app and claude code, instead of failing on a `.ts` file. when there's a new version, bateson says so on its empty screen, and **update** in settings installs it and restarts (or, if it needs a newer node than yours, says so and leaves it). commits you've made in the folder are kept, moved onto the new version. it won't touch a folder where you've changed files, or where your commits and the new version change the same lines: there, `git pull --rebase`, `npm run build` and the installer again do the same by hand.

## get started

1. run `bateson open`: it opens http://localhost:4848 in your browser, signed in (bateson answers only you, not other accounts on the machine, so a browser that goes there by the address alone is told to run this). on a mac you can build the app for notifications, a count and a hotkey: `./mac/build.sh --install`. on windows bateson is that page, in a chrome or edge window of its own: an agent that asks you something opens it if it isn't open already. while it's open, it tells you with a windows notification when a session is waiting on you (press **allow notifications** in settings once), and as an installed app it shows the count on its taskbar button. until you install it as an app from edge or chrome (which keeps it under its pinned taskbar button), it runs on a browser profile of its own, so none of your extensions or tabs slow it down, and it's never put to sleep behind other windows. the windows app is retired for now.
2. in a new claude code session, run [`/setup-bateson`](./skill/setup-bateson/SKILL.md) to choose what agents bring you.
3. work as usual. agents send on their own when they hit a call that's yours. a round they ask with claude code's own question form comes to bateson too, instead of waiting in a terminal (a single question stays there; settings turns this off). when an agent waits in its own terminal, for a permission or a single question, bateson tells you which one and what for. you can also ask, e.g. `/ama i want to add team accounts. ask me anything before you build.`

an answer only ever goes to the session that asked. if you closed it, resume it (`claude --resume`) and it gets the answer there, or run `bateson inbox` in another session in the same repository to hand it over on purpose.

## what can come to you

| kind | what you see | on by default |
|---|---|---|
| decisions | two to four options per question, with the agent's recommendation. | yes |
| taste calls | the same, for copy, naming, anything where right means you like it. | yes |
| plans | the plan before big work. approve or send back with a note. | no |
| findings | review findings one at a time. keep, dismiss or comment. | no |
| code | the diff. comment on lines, then approve or send back. | no |

## skills

- [`/ama`](./skill/ama/SKILL.md): the agent interviews you, a round at a time, before work starts.
- [`/setup-bateson`](./skill/setup-bateson/SKILL.md): change what agents bring you.
- [`bateson`](./skill/bateson/SKILL.md): loaded by agents, not you. it tells them when and how to ask. edit it to change how they write to you.

if you use matt pocock's grill skills, the installer points your `grilling` skill at `/ama` and restores yours on uninstall.

## which agents

claude code only, for now: it's the one that can end its turn and be woken by your answer through plain settings. codex is planned, no date. cloud sessions can't reach your queue.

the queue is plain files and `bateson` works from any shell. to build an integration for another agent, see [`docs/other-agents.md`](./docs/other-agents.md) and [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## more

- [`docs/concept.md`](./docs/concept.md): what bateson is for.
- [`docs/reference.md`](./docs/reference.md): keys, settings, how it works, and running it against a scratch queue.
- [`docs/folder-format.md`](./docs/folder-format.md): the contract on disk.

## uninstall

```bash
node scripts/install.mjs --uninstall
```

removes everything the installer added and restores `~/.claude/settings.json`, and on windows the window's browser profile. your queue in `~/.bateson` and the settings backups stay.

## license

MIT, see [LICENSE](LICENSE). fonts in `web/public/fonts/` are under the SIL open font license 1.1.

`/ama` is matt pocock's `grilling` skill with its rounds sent to bateson, and the question that opens it, checking the agent read your goal right, comes from poteto's pstack, as does `unslop`, which every agent edits its own words with before it sends you anything. thank you both.

named after gregory bateson, who saw a mind as a loop that includes the things it works on.
