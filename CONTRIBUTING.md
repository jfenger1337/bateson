# contributing

bateson is a one-person tool that other people can use. fork it and make it yours. a PR is welcome when the change would help someone else too.

## run a copy that leaves your own queue alone

```bash
git clone https://github.com/jfenger1337/bateson.git && cd bateson
npm ci
BATESON_HOME=/tmp/bateson-dev BATESON_PORT=4849 npm start
```

this starts a server on its own queue and port. in a second terminal, `BATESON_HOME=/tmp/bateson-dev BATESON_PORT=4849 npm run dev` serves the app on http://localhost:5848 with live reload, and `BATESON_HOME=/tmp/bateson-dev BATESON_PORT=4849 node cli/bateson.ts send ...` puts items in that queue.

the server answers only a page that is signed in, and `bateson open` opens the server's own port. to sign in on the dev page, get a one-time address, moved to its port:

```bash
BATESON_HOME=/tmp/bateson-dev BATESON_PORT=4849 BATESON_NO_OPEN=1 node cli/bateson.ts open | sed 's/:4849/:5848/'
```

open it within half a minute, with both the server and `npm run dev` running. that browser stays signed in to the dev page for as long as the queue's folder is there.

[`docs/reference.md`](./docs/reference.md) says what each part of the code does.

## before you open a PR

- `npm run build` passes. it typechecks the server, the command and the app, then builds the app and bundles the hooks and the command. every PR runs it too.
- `npm test` passes. it covers the queue, the server, the hooks and the command, not the app on screen: for that, say in the PR how you tried the change: what you sent, what you clicked, what happened.
- if you changed the installer, run it with `HOME` set to a scratch folder, then run it again with `--uninstall`, and check that the settings file came back as it was.
- if you changed something on screen, add a screenshot.

## versions

an installed bateson updates from `main`, so people get a change as soon as it's pushed. a version is for telling them: a number to name in an issue, and notes that say what changed. a PR leaves the number alone, the maintainer bumps it.

| what changed since the last tag | next version |
|---|---|
| something new a person would notice, or something they have to do or that stops working (a setting, a command, the folder format) | the middle number: 0.2.0 to 0.3.0 |
| only fixes | the last number: 0.2.0 to 0.2.1 |
| only docs, tests or code nobody sees | no new version |

release when a new feature is finished, or when fixes have waited a month. to see what has landed since the last one:

```bash
git fetch --tags && git log --oneline --no-merges "$(git describe --tags --abbrev=0)"..origin/main
```

to release:

1. run `npm version 0.3.0 --no-git-tag-version`, with your number. it changes `package.json` and `package-lock.json`.
2. in `mac/Info.plist`, set `CFBundleShortVersionString` to the same number and add one to `CFBundleVersion`.
3. commit as `bateson 0.3.0`, push, and wait for CI to pass.
4. write the notes: what a person will notice, then anything they have to do to update. leave out the rest.
5. run `gh release create v0.3.0 --draft --target "$(git rev-parse HEAD)" --title "bateson 0.3.0" --notes-file notes.md`, read the draft on github, and publish it. publishing makes the tag.

## integrations for other agents

start with [`docs/other-agents.md`](./docs/other-agents.md), a dated snapshot of what each agent can and cannot do. an integration:

- lives in its own folder, with your name and the date and agent version you tested it on.
- is listed in the README as from the community.
- is removed if it breaks and nobody fixes it.

bateson only calls an agent supported when it is woken by your answer, the way Claude Code is. an integration that has to wait for the answer instead says so.
