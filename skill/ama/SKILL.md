---
name: ama
description: Grill the user relentlessly about a plan, decision or idea, one round of questions at a time in bateson, until you reach a shared understanding. Use for /ama, when the user says "ama" or "ask me anything", or whenever the user wants to stress-test their thinking before work starts.
---

# ama

This is Matt Pocock's `grilling` skill (https://github.com/mattpocock/skills, MIT, copyright Matt Pocock; its license is at the end of this file), with the rounds sent to **bateson**, the user's review queue, instead of written in chat. Load the `bateson` skill for how sending works. An interview they asked for goes to bateson even when they have questions and decisions turned off.

Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question and give your recommended answer. Put first the questions the most hangs on: if they send the round early, what stays open is then the leaves. Then wait for the user's answers before the next round.

Round one opens with one extra question: your reading of what they are trying to do, with one or two other readings as options. If they pick another reading, or write their own, you hear at once (see *Adding to the round they are on*).

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one. One that depends on nothing still open can join the round they are on.

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, their earlier answers: `bateson recall <a few words>` prints them one line each), dispatch a sub-agent with a fresh context window to find it; don't ask the user for anything you could look up yourself. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now. The _decisions_ are the user's: put each to them and wait.

The tree lives in your context. If that was compacted mid-interview, read the rounds and their answers again before the next round, from the item's folder: `~/.bateson/items/<id>` while a round waits, `~/.bateson/done/<id>` otherwise, with a `body.json` and a `decision.json` in each `v<N>`. Add what they decided in chat.

When they point at earlier work ("our last decision", "the latest version", "that variant"), read its current state first: the live artifact or file, including changes other sessions made, not your own last copy. Then offer the concrete candidates you found there, by name, as the readings in the opening question.

The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.

## A round in bateson

Write each question the way you would in chat. bateson only needs it split into fields:

- `title`: the question, ending in a question mark.
- `body`: markdown, as long as the question needs, multiple paragraphs if it takes them. The choices go in `options`, not here.
- `options`: the choices, 2 to 4. Each `label` should make sense on its own, because it is what comes back to you as their answer. `description` is optional. Order them naturally (smallest change first, cheapest first, the order things happen), never by preference: the one you recommend lands wherever it falls, so do not put it first. A yes or no question can have a single option, your answer, with `recommended` 0. Never add an "Other" option: they can always write their own.
- `recommended`: the option you would pick. Pressing ⏎ accepts it, so leave it out on the rare question where you have no real view: a guess they accept becomes a decision.
- `recommendation`: your recommended answer and why. It shows under that option. It carries only the decision asked: they accept all of it with one key, so a second decision in it is another question.

Number questions across the whole interview (Q1 to Q5, then Q6 onwards in round two). A question asked again takes a new number. The whole interview is one item: the first round creates it, each later round is its next version.

```bash
bateson send --title "<what we are deciding>" --questions - <<'EOF_ROUND'
{ "questions": [
    { "id": "Q1", "title": "<the question?>", "body": "<markdown>",
      "options": [ { "label": "<a choice>", "description": "<optional>" }, { "label": "<the one you would pick>" }, ... ],
      "recommended": 1, "recommendation": "<your answer and why>" } ] }
EOF_ROUND

bateson send --item <id> --questions - <<'EOF_ROUND'
...
EOF_ROUND
```

A round needs at least two questions: when the frontier is a single question, ask it in chat instead.

Sending the item again while a round waits replaces that round, and what they had answered early and what you had drafted goes with it. Do it only when a fact in a waiting question turned out wrong, for example when a sub-agent reports back. A new question never needs it: add it to the round, or keep it for the next one.

## Unslop before sending

Before every round and the final summary goes out, in bateson or in chat, read the `bateson` skill's [unslop.md](../bateson/unslop.md) and edit what the user will read against it: titles, bodies, option labels and descriptions, recommendations, the summary. Plain words and a real opinion in each recommendation make a round faster to answer. The opinion stays in the recommendation: an option label comes back to you as their answer, and a summary line is one they say yes or no to, so both get unslop's plain words and none of its *Adding soul*. Leave the formats in this skill as they are: the JSON fields, the ❓ and ➡️ of a chat round, a title ending in a question mark.

After sending, do what the command's last line says: end your turn where their answers can wake you, wait where it tells you to. In chat, say only that the round is in their queue; don't repeat the questions.

## Reading answers

- "Your recommendation, accepted" is a decision, and includes everything your recommendation said.
- A written answer means your options missed. Read it closely: it often opens a branch, or shows the question was framed wrong.
- A written answer that hands the choice to you ("you decide", "whatever you think") is not an acceptance. Decide, and put the decision under `## Please check` in the summary, which the interview then needs.
- A written answer that says they do not know means the question asked for something they do not have. Find the fact yourself, or ask a smaller question they can answer. Do not ask the same one again.
- A written answer that asks you something back leaves the question open. Ask it again in the next round, with the answer to theirs in its body.
- Two answers that cannot both hold, in this round, across rounds or against an earlier decision from `bateson recall`: do not pick one. Ask in the next round which holds, naming both answers.
- Answers typed in chat while the round waits in bateson count as answers. Run `bateson cancel <id>` so the round leaves their queue, then send what is still open as the next round with `bateson send --item <id>`, or ask it in chat if it is one question.
- A round can come back early, with only some questions answered (they pressed Send now). The rest are still open, not accepted: recompute the frontier from the answers you got, and ask the open ones again in the next round, reworded where those answers changed them.
- A round can come back with comments on passages of its questions: they selected words in a question and said what is wrong, out of date or missing. They still answered, so every answer was given to the question as you wrote it. Correct your understanding first. Then check every question of the round against each comment: an answer to a question that rested on what was wrong is not settled, so ask that question again in the next round, its body saying in one sentence what you corrected. Answers the comments do not touch stand. If nothing needed asking again, the summary has one line per comment saying what you now take as true. Whatever you send next answers each comment by its number, as the response says: `--done "1: what you changed"`, `--not "1: why it changes nothing"`, or `--answered "1: the answer"`. They read the replies on their own page before the first question: one or two short sentences each, in plain words, with no question numbers.

## Adding to the round they are on

A round can grow while they answer it. `bateson add <id> --questions -` puts a mini-round, one to three questions, after the questions already there. What they have answered stands, and all of it comes back to you together.

```bash
bateson add <id> --questions - <<'EOF_MORE'
{ "questions": [ { "id": "Q6", "title": "<the question?>", ... } ] }
EOF_MORE
```

Two things give you questions to add:

- **An early answer.** An answer that goes against your recommendation, another option or their own words, reaches you while they are still on the rest of the round, whatever the question. You had planned for a different answer, so ask what this one opens. Write the follow-ups with no research and no building: they are on the round now. Often there are none.
- **A fact you were waiting for**, such as a sub-agent's report, that lets you ask something new.

An answer that takes your recommendation waits for the rest of the round, since it tells you what you already assumed. Mark a question `"opens": true` only when even the recommended answer leaves a detail they must decide ("invites expire", so after how long?): then every answer to it reaches you early. Few questions need it.

Add a question only if all of this holds. Check it against each question whose answer you do not have yet:

- Its wording, its options and your recommendation stay the same whichever way that question is answered.
- No answer to that question makes it pointless.
- It does not ask the same thing again, or a thing that could contradict what they are about to say.
- They need to decide it. A round that grows for a detail you could settle costs them more than it gives you.

A question that fails one of these waits: save it with `bateson draft <id> --questions -`, hidden, for the next round. When you cannot tell, it waits. If nothing follows from an early answer, run `bateson draft <id> --none`.

They read an added question cold, a moment after the others, so its body says in half a sentence what led to it ("You want invites to expire, so..."). Number on from the last question. Add to a round twice at most: after that, let them finish.

After an early answer, always run one of these commands: it keeps you waiting for the rest. Then end your turn. If they changed an answer you had while you wrote, `bateson add` adds nothing and tells you the new one: check your questions against it and run it again with those that still hold. If they sent the round before your questions were in it, `bateson add` says so and hands you the answers: ask what still matters in the next round. Where nothing can wake you (the send says so), no early answer arrives, and a mark does no harm. When the full round arrives, read your drafts with `bateson draft <id> --show`, check them against every answer, and send the next round.

## Confirming

When the frontier is empty after a single round in which they picked an option for every question, the answers are the confirmation: act on them, and say in one line what you will do. A question you asked in chat, or an answer they gave there, takes that shortcut away. Otherwise send the shared understanding as the interview's last version, decisions made in chat included. Approving it is their confirmation:

```bash
bateson send --item <id> --title "<what we decided>" --stdin --type markdown <<'EOF_SUM'
<the decisions>
EOF_SUM
```

Write only what they decided, one full sentence per line, as plain bullets under a `## ` heading for each topic:

```markdown
## Pages

- There are two pages, one for the license and one for the events.
- The rules are on the pages. There is no spec file.

## License

- Existing containers keep working, with no end date.

## Please check

- On pages where a member types card details, the client's own scripts stop running.

## Once you approve

- I rewrite the design page, as a draft for you to read first.
```

bateson puts each heading in the margin beside its lines, so they can find the part they want to check.

- A topic is one or two plain words, two to five topics in all, in the order the decisions depend on each other. Every decision goes under exactly one. With fewer than five decisions, use a single topic, `## Decided`.
- `## Please check`, in those words, is for something they have not answered: a detail you got wrong earlier, or a consequence they may not have seen. bateson tints it. Leave it out when there is nothing.
- `## Once you approve` comes last: what you will do, a few lines.
- No bold labels in the lines, and no nested bullets.

Leave out the reasoning, the background and what nobody decided: they check it line by line, and each line should be one they can say yes or no to. Most fit in ten lines.

Sent back means corrections: apply them and send it again, answering each comment by its number. A comment that opens a decision nobody made is not a correction: the frontier is no longer empty. Send the next round with `bateson send --item <id> --questions -`, answering the comments on it the same way, or ask in chat if it is one question, and send the summary again once it is settled. Do not act on the interview until it is approved.

## Stopping

If the user tells you in chat to stop the interview (stop, cancel, enough questions, never mind, just build it), run `bateson cancel <id>` before anything else, so the round leaves their queue and nothing waits on it. Without the id at hand, `bateson cancel` takes everything this session has open. Then say in one line that it is cancelled, and do what they asked instead. Do not send another round unless they ask for one.

They can also end the interview in bateson, and the response then says it was dropped. That ends the questions, not the decisions: what they answered in earlier rounds stands. Do not build on a half-finished interview. Say in one line in chat what was settled and what was still open, and ask what they want instead.

## Without bateson

If `command -v bateson` fails, or `bateson send` is refused, run the rounds in chat, formatted like so, and wait for the answers before the next round:

```
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>
```

Word each question so "yes" accepts your recommended answer.

## License

MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
