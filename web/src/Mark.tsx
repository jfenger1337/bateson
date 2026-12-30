// How something stands, in the pixels of bateson's mark: 2px each, as the mark on the empty page is. It is Ring.tsx's
// notation at that size: an open ring is pending, a dashed one is an agent's (at work, or its pick you have not
// touched), a dot is decided, and a cross is a finding you dismissed. The one that waits on you now is lit in bateson's yellow, and nothing else is.
const RING = 'M1 0h3v1h-3zM0 1h1v3h-1zM4 1h1v3h-1zM1 4h3v1h-3z';
const MARKS = {
  waiting: RING,
  open: RING,
  dashed: 'M1 0h1v1h-1zM3 0h1v1h-1zM0 1h1v1h-1zM4 1h1v1h-1zM0 3h1v1h-1zM4 3h1v1h-1zM1 4h1v1h-1zM3 4h1v1h-1z',
  dot: 'M1 0h3v1h1v3h-1v1h-3v-1h-1v-3h1z',
  cross: 'M0 0h1v1h-1zM4 0h1v1h-1zM1 1h1v1h-1zM3 1h1v1h-1zM2 2h1v1h-1zM1 3h1v1h-1zM3 3h1v1h-1zM0 4h1v1h-1zM4 4h1v1h-1z',
  /** Decided and behind you, in a list of them (Empty.tsx): smaller, so the list stays quiet. */
  past: 'M1 1h3v3h-3z',
};

export function Mark({ kind }: { kind: keyof typeof MARKS }) {
  return (
    <svg className={`mark mark-${kind}`} width="10" height="10" viewBox="0 0 5 5" shapeRendering="crispEdges" aria-hidden>
      {kind === 'waiting' && <path className="mark-lit" d="M1 1h3v3h-3z" />}
      <path d={MARKS[kind]} fill="currentColor" />
    </svg>
  );
}
