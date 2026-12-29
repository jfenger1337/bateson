import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { isTyping } from '../App';

/** The button over a selection. A finger has no keys to type with until a field is open, so there it says what it does. */
export const PICK_LABEL = window.matchMedia('(pointer: coarse) and (not (any-pointer: fine))').matches ? 'Comment' : 'Type to comment';

/**
 * With words selected, typing writes a comment on them: the first key opens the comment box and lands in it.
 * `open` opens the box and says whether it did; if not, it took you back to a comment you have not added yet, and
 * the key is dropped. Esc lets the selection go.
 */
export function useTypeToComment(on: boolean, open: () => boolean, clear: () => void) {
  const ref = useRef({ open, clear });
  ref.current = { open, clear };
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        window.getSelection()?.removeAllRanges();
        ref.current.clear();
        return;
      }
      // Any character, and a dead key (´ before an e). Space still scrolls.
      if ((e.key.length !== 1 && e.key !== 'Dead') || e.key === ' ') return;
      // On the way down, before the page's own keys: here an A is a letter, not Approve or option A.
      e.stopPropagation();
      let opened = false;
      flushSync(() => { opened = ref.current.open(); });
      if (!opened) { e.preventDefault(); return; }
      // The box is there and focused before the key goes on, so the browser types it: accents and undo work as usual.
      document.querySelector<HTMLTextAreaElement>('.note-card.composing .note-field')?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on]);
}
