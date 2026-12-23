import type { Piece } from '../kinematics'
import type { Grid } from './grid'
import type { Call } from './coach'
import type { Pickup } from './nextPiece'
import type { Robot } from './game'
import { dock, reflect, type Loose } from './alignment'

type Request = { piece: Piece; id: number; pickup: Pickup }
export function samePickup(a: Pickup | undefined, b: Pickup) {
  if (a?.piece !== b.piece || a.source !== b.source) return false
  // The same piece, even if somebody nudged it since.
  return a.item !== undefined && b.item !== undefined
    ? a.item === b.item
    : a.x === b.x && a.z === b.z
}

// Remember the requested cycle independently of the gripper. The driver
// remains free to override a call, and the actual intake always wins physically.
export class DrivePlan {
  request?: Request
  private intake?: number
  private disputed?: Request
  private agreed = false
  node?: number
  review(
    i: number,
    robots: Robot[],
    calls: (Call | null)[],
    grid: Grid,
    floor: readonly Loose[],
    now: number,
    remaining: number,
    approaching: boolean,
  ) {
    const b = robots[i]
    const call = calls[i % 3]
    const held = b.held
    if (remaining <= 0 || b.docking) {
      this.request = undefined
      this.disputed = undefined
      this.node = undefined
      return
    }
    if (!held) {
      this.disputed = undefined
      this.agreed = false
    } else if (b.collectedAt !== this.intake) {
      this.intake = b.collectedAt
      this.disputed = this.request?.piece !== held ? this.request : undefined
      this.request = undefined
      this.agreed = false
    }
    this.node = call?.id
    // The operator starts deploying before the rollers grip. Pointing the
    // intake at a different piece should not silently change the request.
    const reaching = !held && !call?.pending && approaching && this.request?.piece !== call?.piece
    const wanted = reaching ? this.request : this.disputed
    if (wanted) {
      const { piece, id, pickup } = wanted
      const age = held ? now - (this.intake ?? now) : 0
      const gain = grid.gain(id)
      const link = gain.bonus > 0
      // A loaded teammate's next-cycle forecast isn't a claim on this
      // pickup. Only yield the piece to someone collecting it right now.
      const taken = calls.some((c, j) => {
        if (!c || j === i % 3) return false
        const ally = robots[i - (i % 3) + j]
        return (
          c.id === id ||
          (!ally.held && !c.pending && pickup.source === 'floor' && samePickup(c.pickup, pickup))
        )
      })
      const available = pickup.source !== 'floor' || floor.some((p) => p.id === pickup.item)
      const returning =
        dock - reflect(b.x, i) < 1.75 ||
        b.task === 'high' ||
        b.task === 'mid' ||
        b.task === 'hybrid'
      // A second protest is worth time only when five link points are at stake.
      if (
        !this.agreed &&
        !call?.link &&
        gain.total &&
        !taken &&
        available &&
        (!call || (remaining > 7 && !returning && age < (link ? 5 : 2.6)))
      ) {
        calls[i % 3] = {
          id,
          piece,
          pickup,
          points: gain.total,
          link,
          arm: 'select',
          pending: false,
          objection: true,
        }
        return
      }
      if (held) {
        this.agreed = true
        if (call && age < 8) call.alternative = true
      }
    }
    if (!call) {
      this.request = undefined
      return
    }
    if (!held || dock - reflect(b.x, i) < 2.2) {
      const id = held || call.pending ? call.pickupId : call.id
      if (call.pickup && id !== undefined)
        this.request = { pickup: call.pickup, piece: call.pickup.piece, id }
      else if (!call.pending) this.request = undefined
    }
  }
}
