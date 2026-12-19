# Animation plans

From an animation audit of the web app (`web/`) at commit 6067ae6. Each plan is self-contained: hand one to any agent.

| # | Plan | Severity | Status |
|---|---|---|---|
| 001 | [Show the ⌘ key hints only after ⌘ is held alone](001-delay-key-hints.md) | HIGH | DONE |
| 002 | [Replace ease-in on the three exit animations](002-exits-ease-out.md) | HIGH | DONE |
| 003 | [Show the question-dot tooltip only for a mouse](003-gate-step-tooltip-hover.md) | MEDIUM | DONE |
| 004 | [Read motion tokens in JS, then strengthen --ease-out](004-motion-tokens-in-js.md) | LOW | DONE |
| 005 | [Ease a reply card opening and folding on a narrow window](005-ease-reply-unfold.md) | LOW | DONE |

## Order

1. 001: biggest effect, one file.
2. 002, 003: one-line CSS fixes, any order.
3. 004: part A first, then the token swap as its own commit, kept or reverted after the feel check.
4. 005: after 004, so its feel check runs on the final curve.

## Dependencies

- 004 and 005 both edit the motion import on `web/src/Review.tsx:12`. Whichever lands second keeps both sets of names.
- Otherwise independent.

## Left alone on purpose

- Reduced motion ended every animation, fades included: changed since. It now keeps the fades and takes out the movement (`--move` in `web/src/base.css`).
- Toasts at 200ms, not Sonner's 400ms (`web/src/app.css:615-616`): documented choice.
- The press a keyboard pick plays (`web/src/Interview.tsx:172`): there so the key is seen to land.
