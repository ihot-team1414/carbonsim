import * as T from 'three'
import { lifetime, Trail, type Knot } from '../../../shared/view/trails'
import { coralStates, CORAL_STRIDE, type Frame } from '../replay'

// Seconds that the line stays visible. The shared tube fades over its own
// lifetime, so stretch the clock to match.
export const fade = 5.5
const clock = lifetime / fade
const topSpeed = 5 // m/s at the red end of the speed colours
const loose = new Set<number>(
  (['flight', 'floor', 'chute'] as const).map((s) => coralStates.indexOf(s)),
)
const done = new Set<number>((['scored', 'trough'] as const).map((s) => coralStates.indexOf(s)))

type History = { knots: Knot[]; carried: number; ended: boolean }

// The path of each Coral that 1414 handles, from the carpet, up with the
// folding intake and through the tool, to the Reef. It is drawn over the robot,
// because most of it runs inside the frame.
export class CoralTrail {
  private readonly paths = new Map<number, History>()
  private readonly tubes: Trail[]
  private last = -1
  constructor(scene: T.Scene) {
    this.tubes = [0, 1, 2].map(() => {
      const tube = new Trail(scene, topSpeed / clock)
      tube.mesh.name = 'Coral trail'
      tube.mesh.material.depthTest = false
      tube.mesh.renderOrder = 6
      return tube
    })
  }
  clear() {
    this.paths.clear()
    this.last = -1
  }
  update(g: Frame, visible: boolean) {
    const { paths, last } = this
    if (g.time < last || g.time - last > 0.5) paths.clear()
    this.last = g.time
    const r = g.robots[0]
    for (let i = 0; i < g.coral.length / CORAL_STRIDE; i++) {
      const k = i * CORAL_STRIDE
      const state = g.coral[k],
        x = g.coral[k + 1],
        y = g.coral[k + 2],
        z = g.coral[k + 3]
      let path = paths.get(i)
      const ours = g.atoll.piece === i
      // Remember where nearby loose Coral came from, in case it is picked up.
      if (!path) {
        if (!ours && !(loose.has(state) && Math.hypot(x - r.x, z - r.z) < 2)) continue
        paths.set(i, (path = { knots: [], carried: -Infinity, ended: false }))
      }
      if (ours) {
        path.carried = g.time
        path.ended = false
      }
      const { knots } = path
      while (knots.length && knots[0].t < (g.time - fade) * clock) knots.shift()
      if (!knots.length && !ours && g.time - path.carried > fade) paths.delete(i)
      if (path.ended) continue
      const tip = knots[knots.length - 1]
      const moved = tip ? tip.point.distanceToSquared(new T.Vector3(x, y, z)) : Infinity
      if (moved > 0.004 ** 2 && (!tip || g.time * clock > tip.t))
        knots.push({ t: g.time * clock, point: new T.Vector3(x, y, z), cargo: true })
      // The line ends where the Coral comes to rest.
      if (done.has(state)) path.ended = true
    }
    const shown = visible
      ? [...paths.values()]
          .filter((p) => g.time - p.carried < fade && p.knots.length > 1)
          .sort((a, b) => b.carried - a.carried)
      : []
    this.tubes.forEach((tube, i) => {
      tube.mesh.visible = !!shown[i]
      tube.show(shown[i]?.knots ?? [], g.time * clock, false)
    })
  }
}
