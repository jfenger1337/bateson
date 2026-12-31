<img src="docs/logo.svg" width="96" height="96" alt="">

# bateson

a window where your coding agents ask you things, one at a time, and wait for the answer.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="bateson showing one question from an agent, with its options and the agent's recommendation">
</picture>

i'm [jonas](https://github.com/jfenger1337). i let claude code interview me before it builds, until every decision that matters is mine. in a terminal the questions scroll past, and with several agents running, one waits on me for an hour while another guesses.

so an agent that needs me sends the question to bateson and stops. i answer in one window, and it picks up with my answer, even hours later. every question has a few options and the agent's pick with its reasons. taking it is one key.

it runs locally: the queue is a folder (`~/.bateson`) and nothing of yours is sent anywhere. once a day it asks github whether there is a newer version, which you can turn off.

## install

you need macOS or Windows 10/11, node 22.18+, and [claude code](https://claude.com/claude-code). it's early, and the installer adds hooks to every claude code session on your machine.

paste this into a claude code session:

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

keep the folder where it is. [`docs/install.md`](./docs/install.md) says what the installer changes. `node scripts/install.mjs --uninstall` undoes that and leaves your queue.

## get started

1. run `bateson open`. on a mac, `./mac/build.sh --install` adds an app with notifications, a count and a hotkey.
2. in a new claude code session, run `/setup-bateson` to choose what agents bring you: decisions and taste calls to start with, and plans, findings and code if you want them.
3. work as usual. agents ask when they hit a call that's yours. or start with an interview: `/ama i want to add team accounts. ask me anything before you build.`

## good to know

- claude code only, for now. codex is planned, no date. cloud sessions can't reach your queue.
- an answer only goes to the session that asked. if you closed it, `claude --resume` and it gets the answer there.
- i use it on a mac every day. it runs on windows too, so tell me if something breaks there.

## more

- [`docs/reference.md`](./docs/reference.md): keys, settings, skills, updating, and how it works.
- [`docs/concept.md`](./docs/concept.md): what bateson is for.
- [`docs/other-agents.md`](./docs/other-agents.md) and [`docs/folder-format.md`](./docs/folder-format.md): for building on it.
- [`CONTRIBUTING.md`](./CONTRIBUTING.md): fork it, change it, PRs welcome.

## license

MIT, see [LICENSE](LICENSE). fonts in `web/public/fonts/` are under the SIL open font license 1.1.

`/ama` is matt pocock's `grilling` skill with its rounds sent to bateson, and the question that opens it, checking the agent read your goal right, comes from poteto's pstack, as does `unslop`, which every agent edits its own words with before it sends you anything. thank you both.

named after gregory bateson, who saw a mind as a loop that includes the things it works on.
