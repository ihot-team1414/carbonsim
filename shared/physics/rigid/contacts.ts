import type { Contact, Knock, Party } from './types'
import type { Vec3 } from './math'

/** Another link of the same robot can apply its own load at the same point. */
export const sameParty = (a: Party, b: Party) =>
  a.type === b.type &&
  a.id === b.id &&
  (a.type !== 'robot' || (b.type === 'robot' && a.link === b.link))

const sameVector = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

/**
 * A compound surface can split one reaction across several manifolds. Combine
 * their loads only at the exact same point and direction, preserving moments.
 * The list belongs to the caller. Individual contacts may belong to the solver.
 */
export function combineContacts(points: Contact[]) {
  let size = 0
  next: for (const p of points) {
    for (let i = 0; i < size; i++) {
      const a = points[i]
      if (
        !sameVector(a.at, p.at) ||
        !sameVector(a.normal, p.normal) ||
        !sameParty(a.other, p.other)
      )
        continue
      points[i] = { ...a, ...p, depth: Math.max(a.depth, p.depth), force: a.force + p.force }
      continue next
    }
    points[size++] = p
  }
  points.length = size
  return points
}

/** The solver reports each impulse once. A piece may be on either side
 * of the pair, even if the two have separated by the end of the tick. */
export function otherParty(knock: Knock, piece: number): Party | undefined {
  if (knock.piece === piece) return knock.other
  if (knock.other.type === 'piece' && knock.other.id === piece)
    return { type: 'piece', id: knock.piece }
}

/**
 * Parties applying load during this tick, including impacts that separated
 * before the last substep. A pair can occur at several points and also have
 * an impulse. Use for detecting a touch, never for summing force.
 */
export function contactParties(
  world: { contacts(id: number): readonly Contact[]; knocks: readonly Knock[] },
  piece: number,
): Party[] {
  const parties: Party[] = []
  for (const { force, other } of world.contacts(piece)) if (force > 0) parties.push(other)
  for (const k of world.knocks) {
    if (k.impulse <= 0) continue
    const other = otherParty(k, piece)
    if (other) parties.push(other)
  }
  return parties
}
