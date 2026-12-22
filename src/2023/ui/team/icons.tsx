import { Cone, Cube } from '../../../../shared/ui/icons'

// Multiplayer's additions to the shared drawing system, on the same 20-unit grid.
export function Signal({ bars }: { bars: number }) {
  return (
    <svg viewBox="0 0 20 20" className="icon" fill="currentColor" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <path key={i} d={`M${2 + i * 6} ${12 - i * 5}h4V17h-4Z`} opacity={i < bars ? 1 : 0.28} />
      ))}
    </svg>
  )
}

export function Copy() {
  return (
    <svg viewBox="0 0 20 20" className="icon" fill="currentColor" aria-hidden="true">
      <path d="M2 2h11v3H5v8H2ZM7 7h11v11H7Z" />
    </svg>
  )
}

export const Piece = ({ kind }: { kind: 'cone' | 'cube' }) =>
  kind === 'cone' ? <Cone /> : <Cube />
