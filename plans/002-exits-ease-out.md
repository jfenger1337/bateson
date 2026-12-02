# 002: Replace ease-in on the three exit animations

- **Status**: TODO
- **Commit**: 6067ae6
- **Severity**: HIGH (by rule: wrong easing on UI); subtle in practice, as the exits run 100-120ms
- **Category**: Easing & duration
- **Estimated scope**: 1 file (`web/src/app.css`), 3 lines

## Problem

Three exits use the browser's `ease-in`. It starts slow, so the first frames of a close barely move, right when the user is watching. Every other animation in the app uses the `--ease-out` token. These are the only `ease-in` uses in `web/`.

```css
/* web/src/app.css:644 (current): the right-click menu closing */
.cm[data-state='closed'] { animation: cm-out var(--dur-instant) ease-in forwards; }

/* web/src/app.css:880 (current): the decision bar leaving after the last item */
::view-transition-old(decide):only-child { animation: decide-out var(--dur-fast) ease-in both; }

/* web/src/app.css:885 (current): a full-size picture closing */
::view-transition-old(zoomed):only-child { animation: zoom-out var(--dur-fast) ease-in both; }
```

## Target

Exits use the strong ease-out like everything else. Durations stay.

```css
.cm[data-state='closed'] { animation: cm-out var(--dur-instant) var(--ease-out) forwards; }
::view-transition-old(decide):only-child { animation: decide-out var(--dur-fast) var(--ease-out) both; }
::view-transition-old(zoomed):only-child { animation: zoom-out var(--dur-fast) var(--ease-out) both; }
```

## Repo conventions to follow

- Easing is always a token from `web/src/base.css:120-122`. Exemplar, the matching entrance: `web/src/app.css:884`
  `::view-transition-new(zoomed):only-child { animation: zoom-in var(--dur-base) var(--ease-out) both; }`

## Steps

1. `web/src/app.css:644`: replace `ease-in` with `var(--ease-out)`.
2. `web/src/app.css:880`: replace `ease-in` with `var(--ease-out)`.
3. `web/src/app.css:885`: replace `ease-in` with `var(--ease-out)`.
4. Run `grep -rn "ease-in" web/src | grep -v ease-in-out`. Expected: no output.

## Boundaries

- Do NOT change durations, keyframes or any other line.
- Do NOT touch `ease-in-out` (the pulse at `app.css:415` is correct).
- If a line does not match its excerpt, STOP and report.

## Verification

- **Mechanical**: `npm run build` passes.
- **Feel check** (`npm run dev`):
  - Right-click text in a review, then press Esc: the menu starts fading at once, no hang on the first frames.
  - Open a picture full size, then close it: it shrinks away at once.
  - Decide the last item in the queue: the decision bar drops away immediately.
  - In DevTools > Animations, set playback to 10%: each exit moves most in its first third.
- **Done when**: the grep in step 4 is empty and the three exits feel immediate.
