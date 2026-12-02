# 005: Ease a reply card opening and folding on a narrow window

- **Status**: TODO
- **Commit**: 6067ae6
- **Severity**: LOW
- **Category**: Missed opportunity
- **Estimated scope**: 2 files (`web/src/Review.tsx`, `web/src/app.css`), about 8 lines

## Problem

On a revision, your earlier comments show as reply cards under their passage (`.asked-card`). Below 1000px wide (`NARROW`, `web/src/Review.tsx:30`) each card folds to one line until tapped. Folding and unfolding swap the card's content at once, so the card and all text below it jump. Only the chevron moves (`web/src/app.css:578`, 120ms).

The rest of the page already glides: a note being written eases its height (`easeNote`), and the room under a passage follows it step by step through the `ResizeObserver` on each card (`web/src/Review.tsx:384-386`). The fold just doesn't use it.

```tsx
// web/src/Review.tsx:530-537 (current)
            const folded = narrow && !unfolded.has(key);
            return (
              <div
                key={c.id ?? k}
                data-slot={key}
                className={`note-card asked-card is-${st}${folded ? ' folded' : ''}${hot === key ? ' hot' : ''}${pulse === key ? ' flash' : ''}`}
```

```tsx
// web/src/Review.tsx:418-428 (current): jumping from a passage's number to its card
  const toCard = (key: string) => {
    const card = notesRef.current?.querySelector<HTMLElement>(`[data-slot="${key}"]`);
    if (!card) return;
    unfold(key);
    // Measured once it has opened and the room under its passage has grown to fit it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const r = card.getBoundingClientRect();
      glide(r.top, r.bottom);
      flash(key);
    }));
  };
```

```css
/* web/src/app.css:554 (current) */
.asked-card { background: var(--linen); border-color: transparent; cursor: pointer; }
```

## Target

- The card eases to its new height with the existing `easeHeight` (160ms, `--dur-base`, `--ease-out`). The text below follows it, as it does for a note being written.
- The card clips its content while it grows, so the opened text never spills over the page below.
- `toCard` measures the card after its height animation ends, so the view glides to the whole opened card.
- Reduced motion: `easeHeight` already does nothing then; the fold is instant, as today.
- Width changes (crossing 1000px) are not eased: `easeHeight` already skips them.

## Repo conventions to follow

- `ref={easeHeight}` / `ref={easeNote}` on a box whose height changes: `web/src/Findings.tsx:196`, `web/src/Review.tsx:597`. React 19 runs the cleanup it returns.
- `easeHeight` is in `web/src/lib/motion.ts:63-80`. Do not change it.

## Steps

1. `web/src/Review.tsx:12`: add `easeHeight` to the motion import, e.g. `import { easeHeight, easeNote, reduced } from '@/lib/motion';` (if plan 004 landed first, keep its `dur, ease` too).
2. `web/src/Review.tsx`, the asked-card `<div>` (line ~532): add `ref={easeHeight}` after `data-slot={key}`.
3. `web/src/app.css:554`: add `overflow: hidden;` so it reads
   ```css
   .asked-card { background: var(--linen); border-color: transparent; cursor: pointer; overflow: hidden; } /* clips its words while it eases open */
   ```
4. `web/src/Review.tsx:423-427` in `toCard`: wait for the card's own animations before measuring. Replace the double `requestAnimationFrame` block with
   ```tsx
       // Measured once it has opened (it eases to its height) and the room under its passage has grown to fit it.
       requestAnimationFrame(() => requestAnimationFrame(() => {
         Promise.all(card.getAnimations().map((a) => a.finished.catch(() => {}))).then(() => requestAnimationFrame(() => {
           const r = card.getBoundingClientRect();
           glide(r.top, r.bottom);
           flash(key);
         }));
       }));
   ```

## Boundaries

- Do NOT change `easeHeight`, `easeRoom`, `layout()` or the fold logic itself.
- Do NOT change the chevron (`.asked-fold`).
- Do NOT animate on wide windows differently; on wide windows cards are never folded, so `easeHeight` only sees real content changes.
- If an excerpt does not match, STOP and report.

## Verification

- **Mechanical**: `npm run typecheck` and `npm run build` pass.
- **Feel check** (needs an item that is a second version with replies to earlier comments; window under 1000px wide, or DevTools device toolbar):
  - Tap a folded card: it grows open over ~160ms, the text under it moves down with it, nothing spills past the card's edge.
  - Tap its top line to fold: it shrinks back, the text below follows up.
  - Tap a card several times fast: it never gets stuck at a wrong height (a change during the ease shows when it ends).
  - Wide window (the margin numbers show): click a passage's number: the view glides so the whole card is in view, and it flashes.
  - Narrow window, same jump: the card opens, then the view glides to its full height.
  - Motion set to Reduced (Settings): folding is instant.
  - The `.flash` shadow and the hot green border still show (`overflow: hidden` clips content, not the card's own border or shadow).
  - Animations panel at 10%: card height and the text below move together, no gap opening between them.
- **Done when**: folding and unfolding no longer jump, and jumping to a card lands with the whole card in view.
