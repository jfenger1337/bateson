# 004: Read motion tokens in JS, then strengthen --ease-out

- **Status**: TODO
- **Commit**: 6067ae6
- **Severity**: LOW
- **Category**: Cohesion & tokens / Easing
- **Estimated scope**: 3 files (`web/src/lib/motion.ts`, `web/src/Review.tsx`, `web/src/base.css`), about 10 lines

## Problem

**A. Hand-copied tokens.** Motion tokens live in `web/src/base.css:112-122`. Three JS animations copy their values instead of reading them, so a token change leaves them behind:

```ts
// web/src/lib/motion.ts:50-52 (current): press(); the spring is read, the duration is copied
  if (!el || reduced() || !el.animate) return;
  const ease = getComputedStyle(document.documentElement).getPropertyValue('--ease-spring').trim() || 'ease-out';
  try { el.animate([{ scale: 0.985 }, { scale: 1 }], { duration: 320, easing: ease }); } catch { /* an easing this browser does not know: no press */ }
```

```ts
// web/src/lib/motion.ts:73 (current): easeHeight()
    const how = { duration: 160, easing: 'cubic-bezier(.2, .8, .2, 1)' }; // --dur-base, --ease-out
```

```ts
// web/src/Review.tsx:283 (current): easeRoom()
    easing.current.set(el, el.animate([{ marginBottom: `${from}px` }, { marginBottom: `${to}px` }], { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)' })); // --dur-settle, --ease-out
```

**B. Mild curve.** The token is milder than the target strong ease-out:

```css
/* web/src/base.css:120 (current) */
  --ease-out: cubic-bezier(.2, .8, .2, 1);   /* entering and moving */
```

Whether the stronger curve feels better cannot be judged from code. Part B is a separate, revertible step behind a feel check.

## Target

A. JS reads `--dur-*` and `--ease-*` from the page, with the current values as fallbacks.

```ts
// web/src/lib/motion.ts (target): new helpers, placed right after `export const reduced = ...` (line 17)
/** A motion token from base.css (--ease-out, --dur-settle), for what the code moves itself: it moves as the CSS does. */
const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const dur = (name: string, fallback: number) => parseFloat(token(name)) || fallback;
export const ease = (name: string, fallback: string) => token(name) || fallback;
```

B. Strong ease-out, exact value:

```css
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);   /* entering and moving */
```

## Repo conventions to follow

- `press()` already reads a token with `getComputedStyle(...).getPropertyValue(...)`: `web/src/lib/motion.ts:51`. The helpers generalise that.
- Token names: `--dur-base` 160ms, `--dur-settle` 200ms, `--dur-spring` 320ms (`web/src/base.css:115-118`).

## Steps

1. `web/src/lib/motion.ts`: add the three helpers from Target A after line 17.
2. `web/src/lib/motion.ts`, `press()` (lines 51-52): replace with
   ```ts
     const easing = ease('--ease-spring', 'ease-out');
     try { el.animate([{ scale: 0.985 }, { scale: 1 }], { duration: dur('--dur-spring', 320), easing }); } catch { /* an easing this browser does not know: no press */ }
   ```
3. `web/src/lib/motion.ts:73`: replace with
   ```ts
       const how = { duration: dur('--dur-base', 160), easing: ease('--ease-out', 'ease-out') };
   ```
4. `web/src/Review.tsx:12`: change the import to `import { dur, ease, easeNote, reduced } from '@/lib/motion';`
5. `web/src/Review.tsx:283`: replace with
   ```ts
       easing.current.set(el, el.animate([{ marginBottom: `${from}px` }, { marginBottom: `${to}px` }], { duration: dur('--dur-settle', 200), easing: ease('--ease-out', 'ease-out') }));
   ```
6. Run `grep -rn "cubic-bezier" web/src`. Expected: only `web/src/base.css:120`.
7. Commit steps 1-6 on their own (`Motion in JS reads the tokens from base.css`).
8. `web/src/base.css:120`: set `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);` keeping the comment. Commit separately (`A stronger ease-out`) so it can be reverted alone.

## Boundaries

- Do NOT rename existing exports in `motion.ts` or change their signatures.
- Do NOT change `--ease-spring` or any duration token.
- Do NOT touch the CSS that already uses `var(--ease-out)`; it follows the token by itself.
- If an excerpt does not match, STOP and report.

## Verification

- **Mechanical**: `npm run typecheck` and `npm run build` pass. Step 6 grep shows one line.
- **Feel check after step 7** (nothing should look different):
  - Interview: write your own answer until it wraps to a new line: the box eases taller, same as before.
  - Review: add a note under a paragraph: the text below glides down, same as before.
  - Pick an option with its key: the small press, same as before.
- **Feel check after step 8** (compare against step 7 by toggling the line in DevTools > Elements > `:root`):
  - Next item (decide one): the new item should settle faster, with no visible slowdown at the end.
  - Next question (→ or swipe), right-click menu, the keys sheet (?), a toast.
  - Animations panel at 10%: most of each move happens in the first third.
  - If any of them now feels abrupt, revert the step 8 commit only and mark this plan DONE (part A).
- **Done when**: no hand-copied curve or duration in JS; part B either kept after the feel check or reverted on purpose.
