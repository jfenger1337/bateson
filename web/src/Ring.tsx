// Bateson's one notation for status: an open ring is pending, a dashed ring is automatic or conditional,
// a filled dot is decided. Mark.tsx is the same in the pixels of bateson's mark.
export function Ring({ kind, size = 16 }: { kind: 'open' | 'dashed' | 'dot'; size?: number }) {
  const r = size / 2 - 1.25;
  return (
    <svg className={`ring ring-${kind}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      {kind === 'dot' ? (
        <>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx={size / 2} cy={size / 2} r={r * 0.5} fill="currentColor" />
        </>
      ) : (
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={kind === 'dashed' ? '2.4 2.2' : undefined} />
      )}
    </svg>
  );
}
