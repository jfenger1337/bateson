# 001: Show the ⌘ key hints only after ⌘ is held alone

- **Status**: TODO
- **Commit**: 6067ae6
- **Severity**: HIGH
- **Category**: Purpose & frequency
- **Estimated scope**: 1 file (`web/src/App.tsx`), about 15 lines

## Problem

Pressing ⌘ (Ctrl on Windows/Linux) adds `keys` to `<html>` on keydown, at once. That fades in every key hint on the page and hides the decision bar's sentence.

It fires on every ⌘ shortcut, the most frequent ones included:

- ⌘Enter, decide/next: `web/src/Interview.tsx:432`, `web/src/Review.tsx:472`, `web/src/Findings.tsx:84`
- ⌘Z, undo: `web/src/App.tsx:318`
- ⌘C, ⌘Tab, ⌘R: browser and OS shortcuts

Result: the page blinks on its core action, many times a day. A 100+/day action must not animate.

```tsx
// web/src/App.tsx:276-285 (current)
  // Key hints show only while ⌘ (Ctrl on Windows) is held.
  useEffect(() => {
    const root = document.documentElement;
    const on = (e: KeyboardEvent) => { if (e.key === MOD_KEY) root.classList.add('keys'); };
    const off = (e: KeyboardEvent) => { if (e.key === MOD_KEY || !modHeld(e)) root.classList.remove('keys'); };
    const clear = () => root.classList.remove('keys');
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', off);
    window.addEventListener('blur', clear);
    return () => { window.removeEventListener('keydown', on); window.removeEventListener('keyup', off); window.removeEventListener('blur', clear); };
  }, []);
```

What `.keys` drives (no change needed here, for context):

```css
/* web/src/app.css:426-432 */
.key { visibility: hidden; opacity: 0; transition: opacity var(--dur-fast) var(--ease-out), visibility 0s linear var(--dur-fast); }
:root.keys .key { visibility: visible; opacity: 1; transition: opacity var(--dur-fast) var(--ease-out); }
/* ... */
:root.keys .decide-sentence { opacity: 0; }
:root.keys .corner-gear { visibility: visible; opacity: 1; transition: opacity var(--dur-fast) var(--ease-out); }
```

## Target

- ⌘ pressed and released quickly, or ⌘ plus any other key: nothing on the page changes.
- ⌘ held alone for 500ms: hints fade in as today (120ms, `--dur-fast`, `--ease-out`).
- Any other key pressed while ⌘ is down, ⌘ released, or the window losing focus: the pending reveal is cancelled and `keys` is removed.

```tsx
// web/src/App.tsx (target), replacing lines 276-285
  // Key hints show once ⌘ (Ctrl on Windows) has been held alone a moment: as long as a pointer rests on a button
  // before its key shows (app.css). ⌘ pressed with another key is a shortcut, not a look at the keys, so nothing shows.
  useEffect(() => {
    const root = document.documentElement;
    let pending: number | undefined;
    const hide = () => { clearTimeout(pending); pending = undefined; root.classList.remove('keys'); };
    const on = (e: KeyboardEvent) => {
      if (e.key !== MOD_KEY) { hide(); return; }
      if (pending !== undefined || root.classList.contains('keys')) return; // Ctrl repeats its keydown while held
      pending = window.setTimeout(() => { pending = undefined; root.classList.add('keys'); }, KEYS_HOLD_MS);
    };
    const off = (e: KeyboardEvent) => { if (e.key === MOD_KEY || !modHeld(e)) hide(); };
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', off);
    window.addEventListener('blur', hide);
    return () => { hide(); window.removeEventListener('keydown', on); window.removeEventListener('keyup', off); window.removeEventListener('blur', hide); };
  }, []);
```

## Repo conventions to follow

- Timing constants sit at module top in SCREAMING_CASE with `_MS` and a short comment: `web/src/Interview.tsx:26-28` (`ADVANCE_MS`, `REST_MS`).
- 500ms is the delay the app already uses before a hovered button shows its key: `web/src/app.css:441-443`. Reuse it.
- Comments are plain sentences about behaviour, not about code.

## Steps

1. In `web/src/App.tsx`, after the imports (after line 21), add:
   ```ts
   const KEYS_HOLD_MS = 500; // ⌘ held alone this long shows the key hints: the wait a resting pointer gets (app.css)
   ```
2. Replace lines 276-285 with the target block above, exactly.
3. Do not touch the other `keydown` handlers (⌘, at 289-295, undo at ~318). They read `modHeld(e)` and still work.

## Boundaries

- Do NOT change `web/src/app.css`; the reveal fade stays as it is.
- Do NOT change `web/src/lib/keys.ts`.
- Do NOT add dependencies.
- If lines 276-285 do not match the excerpt above, STOP and report.

## Verification

- **Mechanical**: `npm run typecheck` passes. `npm run build` passes.
- **Feel check** (`npm run dev`, open an item in the queue):
  - Tap ⌘ quickly 10 times: no hint appears, the decision-bar sentence never blinks.
  - Press ⌘Enter to decide: no hint flashes before or during the swap to the next item.
  - Press ⌘Z: no flash.
  - Hold ⌘ alone: after about half a second the hints fade in. Release: they go.
  - Hold ⌘ until hints show, then press Enter: hints go, the decision goes through.
  - On Windows/Linux (or by setting `MOD_KEY` mentally to Control): hold Ctrl; hints appear once, no flicker from key repeat.
  - Hold ⌘, switch app with ⌘Tab, come back: no hints stuck on screen.
- **Done when**: no ⌘ shortcut changes anything on the page, and a 500ms hold of ⌘ alone still shows the hints.
