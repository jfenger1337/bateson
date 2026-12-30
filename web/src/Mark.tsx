// How a row on the empty page stands (Empty.tsx), in the pixels of bateson's mark above it: 2px each, as there. It is
// Ring.tsx's notation at that size: an open ring waits on you, and is the one thing on the page in bateson's yellow,
// a dashed ring is an agent at work, and a small dot is decided.
const RINGS = {
  waiting: 'M1 0h3v1h-3zM0 1h1v3h-1zM4 1h1v3h-1zM1 4h3v1h-3z',
  working: 'M1 0h1v1h-1zM3 0h1v1h-1zM0 1h1v1h-1zM4 1h1v1h-1zM0 3h1v1h-1zM4 3h1v1h-1zM1 4h1v1h-1zM3 4h1v1h-1z',
  decided: 'M1 1h3v3h-3z',
};

export function Mark({ kind }: { kind: keyof typeof RINGS }) {
  return (
    <svg className={`mark mark-${kind}`} width="10" height="10" viewBox="0 0 5 5" shapeRendering="crispEdges" aria-hidden>
      {kind === 'waiting' && <path className="mark-lit" d="M1 1h3v3h-3z" />}
      <path d={RINGS[kind]} fill="currentColor" />
    </svg>
  );
}
