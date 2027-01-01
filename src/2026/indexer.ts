import type { Alliance } from '../../shared/game'
import type { Body } from '../../shared/physics'
import {
  type PieceState,
  type RigidRobot,
  type RigidWorld,
  type Vec3,
  sin,
  cos,
} from '../../shared/physics/rigid'
import { hypot, add, clamp, conjugate, length, rotate } from '../../shared/physics/rigid/math'
import { draw } from '../../shared/sim'
import { radius } from './fuel'
import { along, center, hub, line } from './measurements'
import { isPaired, pair, pairDial } from './pair'
import {
  deckDrives,
  elevation,
  folded,
  freeSpeed,
  half,
  hopper,
  increment,
  pickup,
  poses,
  reach,
} from './robot'

// Descending rim crossings in the 60 Hz simulation. Each pair is robot
// centre to target in metres and mean tread speed in metres per second.
const tables = {
  range: [
    [2.16, 6.3],
    [2.55, 6.6],
    [3.02, 7],
    [3.44, 7.4],
    [3.97, 7.9],
    [4.65, 8.5],
    [5.48, 9.2],
  ],
  lob: [
    [2.1, 6.3],
    [2.45, 6.6],
    [2.88, 7],
    [3.23, 7.4],
    [3.75, 7.9],
    [4.32, 8.5],
    [5.09, 9.2],
  ],
  flat: [
    [2.56, 6.6],
    [3.07, 7],
    [3.56, 7.4],
    [4.17, 7.9],
    [4.89, 8.5],
    [5.75, 9.2],
  ],
}
export const assistRange = (preset: string) => (preset === 'flat' ? 2.85 : 2.16)

export function dial(distance: number, preset: string) {
  const mode = preset === 'flat' ? 'flat' : preset === 'lob' || distance < 2.4 ? 'lob' : 'range'
  const table = tables[mode]
  let i = 1
  while (i < table.length - 1 && distance > table[i][0]) i++
  const [x, a] = table[i - 1],
    [y, b] = table[i]
  const t = clamp((distance - x) / (y - x), 0, 1)
  return { angle: elevation(mode), speed: a + t * (b - a) }
}
export function inZone(side: Alliance, { x, yaw }: Pick<Body, 'x' | 'yaw'>) {
  // G407 only requires the nearest point of the bumper to be in the zone.
  return along(side, x) - half * (Math.abs(cos(yaw)) + Math.abs(sin(yaw))) <= line
}

const stallTime = 2 / 3
const exitBeam = 0.05 // metres past the line joining the two flywheel axes

// Start each deck drive 200 ms after its neighbour and overlap the strokes.
function feed(seconds: number, paused: boolean, paired = false) {
  const outputs: Record<string, number> = { kicker: paused ? 0 : paired ? pair.kickerOutput : 1 }
  const spacing = 0.2
  const period = deckDrives.length * spacing
  for (const [i, drive] of deckDrives.entries()) {
    const phase = seconds - i * spacing + 1e-9
    const active = phase >= 0 && phase % period < 1 / 3
    for (const id of drive) outputs[id] = active && !paused ? (paired ? pair.deckOutput : 1) : 0
  }
  return outputs
}

// Resolve proposed centres only. The world gets free spheres at rest once
// all sampled diameters fit the stowed hopper, with room for roundoff.
function scatter(radii: number[], seed: number, back = -0.03) {
  const front = 0.311 // inside the return at the rim
  const side = hopper.halfWidth - 0.003 // overhanging side rails
  const face = hopper.baffle + 0.003
  const floor = (x: number) => hopper.deck + 0.029 + 0.055 * x // envelope of the sloped treads
  let channel = 0
  const random = () => draw(seed, ++channel)
  for (let attempt = 0; attempt < 32; attempt++) {
    // Start low, letting a dense pile expand upwards if it jams.
    const height = radius * (0.5 + Math.max(0, radii.length - 8 + attempt) / 4)
    const balls = radii.map((r): Vec3 => {
      const x = back + random() * (front - r - back)
      return [x, floor(x) + r + (random() * radius) / 2, (random() * 2 - 1) * (side - r)]
    })
    for (let pass = 0; pass < 128; pass++) {
      for (const [i, r] of radii.entries()) {
        let [x, y, z] = balls[i]
        x = clamp(x, back, front - r)
        // Low balls can reach under the rounded clearance around the baffle edge.
        if (x < face + r) {
          const under = hopper.throat - Math.sqrt(Math.max(0, r * r - Math.max(0, x - face) ** 2))
          if (y < hopper.throat && under >= floor(x) + r) y = Math.min(y, under)
          else x = face + r
        }
        const low = floor(x) + r
        balls[i] = [
          x,
          clamp(y, low, Math.min(low + height, hopper.rim - 0.01)),
          clamp(z, r - side, side - r),
        ]
      }
      let clear = true
      for (let i = 1; i < balls.length; i++) {
        for (let j = 0; j < i; j++) {
          const delta = add(balls[i], balls[j], -1)
          const d = length(...delta)
          const gap = radii[i] + radii[j] - d
          if (gap <= 0.0001) continue
          clear = false
          const push = d ? (0.66 * gap) / d : 0
          balls[i] = add(balls[i], delta, push)
          balls[j] = add(balls[j], delta, -push)
        }
      }
      if (clear) return balls
    }
  }
  throw Error('Fuel does not fit inside the stowed hopper')
}

export class Indexer {
  private aboard: number[] = []
  private launched: number[] = []
  private seen = new Set<number>()
  private pressed = new Set<number>()
  private run = 0
  private feedTime = 0
  private stalled = 0
  private preset = 'range'
  private readonly wheels: number[]
  private readonly paired: boolean
  private readonly exitShafts: number[]
  private readonly hinge: Vec3
  private readonly beam: number
  private resume = 0
  private spun = false
  fired = 0
  collected = 0
  get inside(): readonly number[] {
    return this.aboard
  }
  /** Fuel IDs that crossed the hood exit in the most recent sample. */
  get exits(): readonly number[] {
    return this.launched
  }
  get count() {
    return this.aboard.length
  }
  get mode() {
    return this.preset
  }
  get ready() {
    return this.paired ? this.feedTime > 0 : this.run >= 0.16
  }
  /** The motor command can be off during a genuine beam crossing. */
  get drivingHood() {
    const requested = this.robot.requestedTreads
    return this.wheels.some((i) => requested[i] !== 0)
  }

  constructor(
    readonly side: Alliance,
    readonly robot: RigidRobot,
    private readonly world: RigidWorld,
  ) {
    this.wheels = robot.spec.rollers.flatMap(({ link }, i) => (link === 'hood' ? [i] : []))
    this.paired = isPaired(robot.spec)
    this.exitShafts = this.paired
      ? this.wheels.filter((i) => ['upper', 'lower'].includes(robot.spec.rollers[i].id))
      : this.wheels
    this.hinge = robot.spec.joints.find((j) => j.id === 'hood')!.origin
    this.beam = exitBeam - (this.paired ? robot.spec.rollers[this.exitShafts[0]].at[0] : 0)
    // spin leaves even resting pieces in the full contact solver.
    robot.spin({})
  }

  preload(n = 8, seed = this.robot.id) {
    const { position, rotation } = this.robot.link('base')
    const radii = Array.from({ length: n }, (_, i) => {
      const { shape } = this.world.upcomingPieceSpec('fuel', i).body[0]
      if (shape.type !== 'ball') throw Error('Expected spherical Fuel')
      return shape.radius + 0.00025
    })
    for (const p of scatter(radii, seed, this.paired ? pair.preloadBack : undefined)) {
      const id = this.world.add('fuel', { position: add(position, rotate(rotation, p)) })
      this.seen.add(id)
    }
    this.sample()
  }

  // Sample after the solver, including while disabled. The box ends at the
  // intake lip and the tilted exit plane of the hood, in the moving chassis.
  sample(balls: readonly Readonly<PieceState>[] = this.world.pieces) {
    const { position, rotation } = this.robot.link('base')
    const inverse = conjugate(rotation)
    const angle = this.robot.joints[1],
      c = cos(angle),
      s = sin(angle)
    const { hinge, beam } = this
    const pressed = new Set<number>()
    for (const { piece, rollers } of this.robot.gripping)
      if (this.exitShafts.some((i) => rollers[i] > 0)) pressed.add(piece)
    const ids: number[] = []
    const exits: number[] = []
    const { front, halfWidth, deck, rim, rear, baffle, throat } = hopper
    for (const { id, kind, position: p } of balls) {
      if (kind !== 'fuel') continue
      if (
        Math.abs(p[0] - position[0]) > 1 ||
        Math.abs(p[2] - position[2]) > 1 ||
        Math.abs(p[1] - position[1]) > 1
      ) {
        this.seen.delete(id)
        continue
      }
      const [x, y, z] = rotate(inverse, add(p, position, -1))
      const dx = x - hinge[0],
        dy = y - hinge[1]
      const out = dy * s - dx * c
      const gap = dx * s + dy * c
      const inHood = x < baffle
      // A weak shot can coast from the last tread contact to the exit beam
      // over more than one tick. Forget it on retreat or exit.
      if (inHood && out < beam && Math.abs(gap) < radius && this.pressed.has(id)) pressed.add(id)
      if (
        inHood &&
        out >= beam &&
        Math.abs(gap) < radius &&
        Math.abs(z) <= halfWidth &&
        this.aboard.includes(id) &&
        (pressed.has(id) || this.pressed.has(id))
      ) {
        exits.push(id)
      }
      // The final axle can be aft of the rear wall and the beam above
      // the rim. An ID stays aboard until it leaves the tilted throat.
      const channel = inHood && out < beam && Math.abs(gap) < radius
      const bin = x > rear && x < front && y > deck && y < rim && (!inHood || y < throat || channel)
      if (Math.abs(z) < halfWidth && (bin || (this.paired && channel && out >= 0))) {
        ids.push(id)
        if (!this.seen.has(id)) this.collected++
        this.seen.add(id)
      } else if (
        x < rear - radius ||
        x > front + radius ||
        y < deck - radius ||
        y > rim + radius ||
        Math.abs(z) > halfWidth + radius
      ) {
        // Re-arm the entry count only once the ball has cleared the lip.
        this.seen.delete(id)
      }
    }
    this.aboard = ids
    this.launched = exits
    this.fired += exits.length
    if (exits.length) this.stalled = 0
    this.pressed = pressed
  }

  step(
    body: Readonly<Body>,
    intake: boolean,
    shoot: boolean,
    pose?: string,
    climb?: readonly number[],
    disabled = false,
  ) {
    const { robot, world } = this
    if (pose && poses.some((p) => p === pose)) this.preset = pose
    const distance = hypot(along(this.side, body.x) - hub, body.z - center)
    const { angle, speed } = (this.paired ? pairDial : dial)(distance, this.preset)
    const q = robot.joints
    const retracting = this.paired && folded.some((v, i) => Math.abs(v - q[i + 2]) > 0.001)
    const firing = shoot && inZone(this.side, body) && !climb && !disabled && !retracting
    const collecting = intake && !climb && !disabled
    const vertical = Math.PI / 2
    const aim = this.paired ? (climb || retracting ? vertical : firing ? angle : pair.park) : angle
    // A raised shoe sweeps past the rear exit wheel. Stand the bank
    // upright first, retaining that angle until both carriages retract.
    const clear = !this.paired || q[1] > vertical - 0.003
    if (disabled) robot.hold()
    else robot.aim([collecting ? reach : 0, aim, ...(climb && clear ? climb : folded)])
    this.run = firing ? this.run + world.dt : 0
    const power = clamp(this.run / 0.15, 0, 1)
    // Check the exit encoders once on spin-up. A ball can slow the wheels
    // while passing between them, so let the entry pair finish the stroke.
    const ramped = this.run >= 0.16
    if (!firing) this.spun = false
    if (this.paired && ramped && !this.spun) {
      const actual = robot.treads
      this.spun = this.exitShafts.every(
        (i) => actual[i] > 0.92 * (speed + Math.sign(robot.spec.rollers[i].at[1]) * increment),
      )
    }
    const feeding = ramped && (!this.paired || this.spun) && Math.abs(q[1] - angle) < 0.005
    // A ball can spin in place between the kicker and lower wheel. Briefly
    // stop the kicker and deck to let the pile settle, leaving the hood on.
    this.stalled = feeding && this.count ? this.stalled + world.dt : 0
    if (this.stalled >= stallTime + 0.15) this.stalled = 0
    // A loose ball can rest on the upper entry wheel indefinitely. Only
    // pause for load on the lower entry or either of the final shafts.
    if (this.paired && feeding) {
      const hits = robot.gripping
      if (
        this.wheels.some(
          (i) =>
            robot.spec.rollers[i].id !== 'feedupper' &&
            hits.reduce((f, h) => f + h.rollers[i], 0) > 8,
        )
      )
        this.resume = world.time + pair.pause
    }
    const nominal = this.paired ? pair.shootFree : freeSpeed
    const output: Record<string, number> = collecting ? { ...pickup } : {}
    if (this.paired) {
      // A lane now shares one input across both ends of the deck.
      if (collecting)
        for (const lane of deckDrives) for (const id of lane) output[id] = pair.intakeOutput
      output.feedupper = output.feedlower = feeding ? pair.entrySpeed / pair.feedFree : 0
    }
    if (feeding)
      Object.assign(
        output,
        feed(this.feedTime, this.stalled >= stallTime || world.time < this.resume, this.paired),
      )
    output.upper = (power * (speed + increment)) / nominal
    output.lower = (power * (speed - increment)) / nominal
    robot.spin(output)
    this.feedTime = feeding ? this.feedTime + world.dt : 0
  }
}
