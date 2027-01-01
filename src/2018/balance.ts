import type { Alliance } from '../../shared/game'
import type { PieceState, Pose, RigidWorld } from '../../shared/physics/rigid'
import { sin } from '../../shared/physics/rigid'
import { center, forward, type Sign } from './dimensions'
import { geometry, type BeamId } from './goals'

/** Cubes that a balance carries, directly or through the cubes under them. */
function supportedBy(world: RigidWorld, id: BeamId, pieces: readonly Readonly<PieceState>[]) {
  const cubes = pieces.filter((p) => p.gate === undefined)
  const supports = new Set<number>()
  const load = world.fixtureLoads(cubes, id).get(id)
  if (!load) return supports
  const above = new Map<number, Set<number>>()
  for (const [cube, points] of load.contacts) {
    // A held crate can push on the plate without joining the stack.
    if (world.get(cube)?.holder !== undefined) continue
    for (const { normal, force, other } of points) {
      if (normal[1] >= -0.45 || force <= 0.02) continue
      if (other.type === 'fixture' && other.id === id) supports.add(cube)
      else if (other.type === 'piece') {
        let higher = above.get(other.id)
        if (!higher) above.set(other.id, (higher = new Set()))
        higher.add(cube)
      }
    }
  }
  for (const lower of supports) for (const cube of above.get(lower) ?? []) supports.add(cube)
  return supports
}

/** Reads one balance. The world swings the arm under whatever is on it. */
export class Balance {
  readonly beam: ReturnType<typeof geometry>
  private tilt = 0
  private since = 0
  private low?: Alliance
  pose: Pose
  supported: ReadonlySet<number> = new Set()
  owner?: Alliance
  constructor(
    readonly id: BeamId,
    readonly blue: Sign,
  ) {
    this.beam = geometry(id)
    this.pose = { position: [this.beam.x, this.beam.y, center], rotation: [0, 0, 0, 1] }
  }
  height(side: Alliance, radialDistance = this.beam.radius) {
    return this.pose.position[1] - forward(side) * this.blue * radialDistance * sin(this.tilt)
  }
  /** Where the arm is after a step, and which cubes it carries. */
  read(world: RigidWorld, pieces: readonly Readonly<PieceState>[] = world.pieces) {
    this.pose = world.fixturePose(this.id)
    this.tilt = world.joints.get(this.id)!.state.position
    this.supported = supportedBy(world, this.id, pieces)
  }
  judge(time: number) {
    const threshold = this.beam.y - this.beam.threshold
    const low =
      this.height('blue') <= threshold
        ? 'blue'
        : this.height('red') <= threshold
          ? 'red'
          : undefined
    if (low !== this.low) {
      this.since = time
      this.low = low
    }
    this.owner =
      time - this.since + 1e-8 >= 1 && (this.id === 'scale' || this.id === low) ? low : undefined
  }
}
