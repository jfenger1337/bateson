// The key that picks an answer (Interview.tsx) or a mark on a finding (Findings.tsx), in the pixels of bateson's mark: 2px each, five across and seven down.
// It stands bare, and the line under it says how it stands, as the rings do (Mark.tsx): dashed for the agent's pick
// you have not touched, whole for yours.
const LETTERS = {
  A: '.###. #...# #...# ##### #...# #...# #...#',
  B: '####. #...# #...# ####. #...# #...# ####.',
  C: '.###. #...# #.... #.... #.... #...# .###.',
  D: '####. #...# #...# #...# #...# #...# ####.',
  E: '##### #.... #.... ####. #.... #.... #####',
  F: '##### #.... #.... ####. #.... #.... #....',
  G: '.###. #...# #.... #.### #...# #...# .###.',
  H: '#...# #...# #...# ##### #...# #...# #...#',
  I: '.###. ..#.. ..#.. ..#.. ..#.. ..#.. .###.',
  K: '#...# #..#. #.#.. ##... #.#.. #..#. #...#',
  W: '#...# #...# #...# #.#.# #.#.# ##.## #...#',
  X: '#...# #...# .#.#. ..#.. .#.#. #...# #...#',
};

/** A letter's grid as path data: each run of pixels along a row is one rectangle. */
const PATHS = Object.fromEntries(Object.entries(LETTERS).map(([letter, grid]) =>
  [letter, grid.split(' ').map((row, y) => [...row.matchAll(/#+/g)].map((m) => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`).join('')).join('')]));

export function Letter({ letter, line }: { letter?: string; line?: 'dashed' | 'whole' }) {
  return (
    <svg className={`letter${line ? ` letter-${line}` : ''}`} width="10" height="18" viewBox="0 0 5 9" shapeRendering="crispEdges" fill="currentColor" aria-hidden>
      {letter && <path d={PATHS[letter]} />}
      {line && <path className="letter-line" d={line === 'whole' ? 'M0 8h5v1h-5z' : 'M0 8h1v1h-1zM2 8h1v1h-1zM4 8h1v1h-1z'} />}
    </svg>
  );
}
