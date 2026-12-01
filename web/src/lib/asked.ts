import type { Asked } from '@lib/types';

// What the agent did with each comment on the version before (Review.tsx, and Interview.tsx after a round).

export type AskedState = 'done' | 'answered' | 'kept' | 'none';

export const stateOf = (c: Asked): AskedState => (!c.reply ? 'none' : c.reply.addressed ? 'done' : c.reply.answered ? 'answered' : 'kept');

/** Each state as its card names it. After findings a reply fixes or not; after a round, a comment changed the round
 *  (a question asked again) or changed nothing. */
export function stateLabel(st: AskedState, after: 'work' | 'findings' | 'round'): string {
  if (st === 'none') return 'No reply';
  if (st === 'answered') return 'Answered';
  if (st === 'done') return after === 'findings' ? 'Fixed' : 'Changed';
  return after === 'findings' ? 'Not fixed' : after === 'round' ? 'Changes nothing' : 'Kept';
}
