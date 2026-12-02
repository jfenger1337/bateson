# 003: Show the question-dot tooltip only for a mouse

- **Status**: TODO
- **Commit**: 6067ae6
- **Severity**: MEDIUM
- **Category**: Accessibility (touch)
- **Estimated scope**: 1 file (`web/src/app.css`), 3 lines

## Problem

Interview items show a row of dots, one per question (`web/src/Interview.tsx:490`). Pointing at a dot shows a tooltip with that question and your answer. The rule is plain `:hover`, so it also fires on phones. A tap counts as a hover and sticks: tap a dot to jump to a question, and its tooltip (z-index 30) stays over the question until you tap elsewhere. The dots are not hidden on phones.

```css
/* web/src/app.css:389-392 (current) */
/* It fades in a hair below where it started and fades out again (display is held until it has), where the browser
   can start a transition from display: none; elsewhere it is simply there. */
.iv-step:hover .iv-step-tip { display: flex; opacity: 1; translate: none; }
@starting-style { .iv-step:hover .iv-step-tip { opacity: 0; translate: 0 -3px; } }
```

## Target

Only a device that can really hover shows the tooltip. On touch it never opens. The dots keep their `aria-label`s, so nothing is lost to screen readers.

```css
/* web/src/app.css (target) */
/* It fades in a hair below where it started and fades out again (display is held until it has), where the browser
   can start a transition from display: none; elsewhere it is simply there. Only under a mouse: a tap on a phone
   counts as a hover and would leave it over the question. */
@media (hover: hover) and (pointer: fine) {
  .iv-step:hover .iv-step-tip { display: flex; opacity: 1; translate: none; }
  @starting-style { .iv-step:hover .iv-step-tip { opacity: 0; translate: 0 -3px; } }
}
```

## Repo conventions to follow

- Hover-only rules already sit in a media block: `web/src/app.css:441-443` (`@media (hover: hover) { button:hover > .key ... }`). This plan adds `and (pointer: fine)` on purpose: some touch laptops report `hover: hover`.

## Steps

1. Replace `web/src/app.css:389-392` with the target block, exactly.

## Boundaries

- Do NOT change the `.iv-step-tip` base rule (lines 383-388) or any other hover rule.
- Do NOT change markup.
- If lines 389-392 do not match, STOP and report.

## Verification

- **Mechanical**: `npm run build` passes.
- **Feel check**:
  - Desktop: point at a dot: the tooltip fades in and drops 3px into place, as before. Move away: it fades out.
  - DevTools device toolbar, iPhone preset (touch emulation on), reload: tap a dot. The question changes; no tooltip appears or sticks.
  - In slow motion (Animations panel at 10%) on desktop: the fade-in is unchanged from before.
- **Done when**: no tooltip under touch emulation; desktop behaviour identical.
