// The match collects and releases pieces where Carbon's hand would be. A real
// robot holds them elsewhere, so carry the difference over a few frames
// instead of letting the piece jump. Drawing only.
import { Vector3 } from 'three'
import type { Piece } from '../../kinematics'

export type Spot = { piece: Piece; x: number; y: number; z: number }
const duration = 0.24
const ease = (t: number) => 1 - t * t * (3 - 2 * t)

function nearest(spots: readonly Spot[], piece: Piece, to: Vector3, within: number) {
  let best = -1
  let least = within
  spots.forEach((s, i) => {
    const d = Math.hypot(s.x - to.x, s.y - to.y, s.z - to.z)
    if (s.piece === piece && d < least) {
      least = d
      best = i
    }
  })
  return best
}

export class Handoff {
  private held: Piece | null = null
  private time = -Infinity
  private readonly seat = new Vector3()
  private readonly gap = new Vector3()
  private began = -Infinity
  private loose?: { piece: Piece; at: Vector3 }

  /**
   * `seat` is where the robot holds its piece now. `pieces` and `before` are
   * the free pieces in this frame and the last. Returns the offset to draw a
   * piece with: the held one, or the free one at `index`.
   */
  update(
    held: Piece | null,
    seat: Vector3 | undefined,
    pieces: readonly Spot[],
    before: readonly Spot[],
    time: number,
  ): { index?: number; offset: Vector3 } | undefined {
    const seek = time < this.time || time > this.time + 0.4
    this.time = time
    if (seek) {
      this.began = -Infinity
      this.loose = undefined
    } else if (held !== this.held) {
      this.began = -Infinity
      this.loose = undefined
      if (held && seat) {
        const from = before[nearest(before, held, seat, 1.3)]
        if (from) {
          this.gap.set(from.x, from.y, from.z).sub(seat)
          this.began = time
        }
      } else if (this.held) {
        const to = pieces[nearest(pieces, this.held, this.seat, 1.3)]
        if (to) {
          const at = new Vector3(to.x, to.y, to.z)
          this.gap.copy(this.seat).sub(at)
          this.loose = { piece: this.held, at }
          this.began = time
        }
      }
    }
    this.held = held
    if (seat) this.seat.copy(seat)
    const t = (time - this.began) / duration
    if (t >= 1) return
    const offset = this.gap.clone().multiplyScalar(ease(t))
    if (!this.loose) return { offset }
    const index = nearest(pieces, this.loose.piece, this.loose.at, 0.6)
    if (index < 0) return
    const { x, y, z } = pieces[index]
    this.loose.at.set(x, y, z)
    return { index, offset }
  }
}
