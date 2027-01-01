// The match samples its own hardware after each physics step. Only the delivered
// numbers and switches cross into a controller, never bodies or object IDs.
import { solidPoses } from '../physics/rigid/flexible'
import { vectorOf } from '../physics/rigid/inputs'
import {
  add,
  clamp,
  compose,
  conjugate,
  identity,
  length,
  rotate,
  type Pose,
  type Vec3,
} from '../physics/rigid/math'
import { field, reachOf, type Shape, type Solid, type Surface } from '../physics/rigid/shapes'
import type { RigidRobot, RigidWorld } from '../physics/rigid/world'
import { CameraClock, type CameraTiming } from './camera'
import { draw } from './random'

type Beam = {
  /** Emitter and end of the optical path, in metres on the named link. */
  from: Vec3
  to: Vec3
  link?: string
  /** For a sensor recessed inside a simplified robot collider. */
  ignoreSelf?: boolean
}

/** Noise is a bounded error per exposure in the units of the measurement. */
export type Instrument = { noise?: number } & (
  | (Beam & { type: 'beam'; radius?: number; hysteresis?: number })
  | (Beam & { type: 'range' })
  | { type: 'encoder'; joint: string; resolution?: number }
  | { type: 'limit'; joint: string; side: 'min' | 'max'; at: number; hysteresis?: number }
  | { type: 'gyro'; axis?: 'yaw' | 'pitch' | 'roll'; bias?: number; drift?: number }
)

export type InstrumentOptions = CameraTiming & { seed?: number }

type Panel = Record<string, Instrument>
type Value<D extends Instrument> = D extends { type: 'beam' | 'limit' }
  ? boolean
  : D extends { type: 'range' }
    ? number | null
    : number
export type InstrumentFrame<T extends Panel> = {
  readonly time: number
  readonly values: { readonly [K in keyof T]: Value<T[K]> }
}

const origin: Vec3 = [0, 0, 0]
const fields = new WeakMap<Shape, ReturnType<typeof field>>()
const reaches = new WeakMap<readonly Solid[], number>()

// March by the contact solver's signed distances in each solid's own frame.
// A convex solid lies behind its tangent plane, so we can step straight to
// that plane, or rule out the whole ray. A ring needs the shorter safe step.
function opticalRange(world: RigidWorld, robot: RigidRobot, beam: Beam, radius: number) {
  const link = robot.link(beam.link ?? 'base')
  const start = add(link.position, rotate(link.rotation, beam.from))
  const path = add(beam.to, beam.from, -1)
  const span = length(...path)
  const direction = rotate(link.rotation, add(origin, path, 1 / span))
  const middle = add(start, direction, span / 2)
  const surface: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }
  let nearest = Infinity
  function cast(shape: Shape, pose: Pose) {
    let sample = fields.get(shape)
    if (!sample) fields.set(shape, (sample = field(shape)))
    const inverse = conjugate(pose.rotation)
    const [x, y, z] = rotate(inverse, add(start, pose.position, -1))
    const [dx, dy, dz] = rotate(inverse, direction)
    let t = 0
    for (let i = 0; i < 128 && t <= span + 1e-9 && t < nearest; i++) {
      sample(x + t * dx, y + t * dy, z + t * dz, surface)
      const gap = surface.d - radius
      if (gap <= 1e-9) {
        nearest = Math.min(t, span)
        return
      }
      const approach =
        shape.type === 'torus' ? 1 : -(dx * surface.x + dy * surface.y + dz * surface.z)
      if (approach <= 0) return
      t += gap / approach
    }
  }
  function part(frame: Pose, { shape, at = origin, rotation = identity }: Solid) {
    cast(shape, compose(frame, { position: at, rotation }))
  }
  for (const piece of world.pieces) {
    const spec = world.spec.pieces[piece.kind]
    // Most of a field's pieces cannot reach a short intake beam. A bent
    // piece may extend beyond its rest shape, so always check its solids.
    if (!spec.bends) {
      let reach = reaches.get(spec.body)
      if (reach === undefined) reaches.set(spec.body, (reach = reachOf(spec.body)))
      const bound = reach + span / 2 + Math.max(0, radius) + 1e-9
      if (length(...add(piece.position, middle, -1)) > bound) continue
    }
    const poses = solidPoses(spec, piece)
    spec.body.forEach(({ shape }, i) => cast(shape, poses[i]))
  }
  for (const fixture of world.spec.fixtures ?? []) {
    const frame = world.fixturePose(fixture.id)
    for (const solid of fixture.parts) part(frame, solid)
  }
  for (const other of world.robots) {
    if (other === robot && beam.ignoreSelf) continue
    for (const solid of other.spec.colliders) part(other.link(solid.link), solid)
    for (const solid of other.spec.shell ?? []) part(other.link(solid.link), solid)
  }
  return { nearest, span }
}

// Only driven axes occupy slots in robot.joints. Resolve linked encoders in
// definition order, including cascades with a negative ratio or an offset.
function positions(robot: RigidRobot) {
  const q = robot.joints
  const values = new Map<string, number>()
  let next = 0
  for (const { id, follows: f } of robot.spec.joints)
    values.set(id, f ? values.get(f.joint)! * f.ratio + (f.offset ?? 0) : q[next++])
  return values
}

function check(name: string, device: Instrument) {
  function nonnegative(key: string, value = 0) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(`Invalid ${name} ${key}`)
  }
  nonnegative('noise', device.noise)
  if (device.type === 'beam') nonnegative('radius', device.radius)
  if (device.type === 'encoder') nonnegative('resolution', device.resolution)
  if (device.type === 'beam' || device.type === 'limit')
    nonnegative('hysteresis', device.hysteresis)
  if (device.type === 'beam' || device.type === 'range') {
    const from = vectorOf(name + ' emitter', device.from)
    const to = vectorOf(name + ' endpoint', device.to)
    if (!length(...add(to, from, -1))) throw new RangeError(`Empty beam ${name}`)
  }
  if (device.type === 'limit' && !Number.isFinite(device.at))
    throw new RangeError(`Invalid ${name} threshold`)
  if (device.type === 'gyro' && ![device.bias ?? 0, device.drift ?? 0].every(Number.isFinite))
    throw new RangeError(`Invalid ${name} calibration`)
}

/** One bank per robot and sample rate. Call sample even between decisions. */
export class Instruments<T extends Panel> {
  private readonly clock: CameraClock
  private readonly devices: { name: string; device: Instrument; seed: number }[]
  private readonly frames: InstrumentFrame<T>[] = []
  private owner?: RigidRobot
  private start = 0
  private tick?: number

  constructor(devices: T, options: InstrumentOptions = {}) {
    const { framePeriod = 0.02, latency = 0.01, seed = 0 } = options
    this.clock = new CameraClock({ framePeriod, latency })
    if (!Number.isSafeInteger(seed)) throw new RangeError('Expected an integer instrument seed')
    this.devices = Object.entries(structuredClone(devices)).map(([name, device]) => {
      check(name, device)
      // Adding or reordering another channel must leave this one's noise alone.
      let channel = seed
      for (let i = 0; i < name.length; i++)
        channel = Math.imul(channel ^ name.charCodeAt(i), 16777619)
      return { name, device, seed: channel }
    })
  }

  /** Discard pending deliveries, switch latches and the gyro's drift origin. */
  reset() {
    this.frames.length = 0
    this.tick = undefined
    this.owner = undefined
  }

  sample(world: RigidWorld, robot: RigidRobot): InstrumentFrame<T> | undefined {
    if (world.robots[robot.id] !== robot || (this.owner && this.owner !== robot))
      throw new Error('Reset instruments before changing robots or worlds')
    const now = world.time
    const tick = this.clock.tick(now)
    const frames = this.frames
    if (tick !== this.tick) {
      if (!this.owner) this.start = now
      const previous = frames.at(-1)?.values
      let joints: Map<string, number> | undefined
      const entries = this.devices.map(({ name, device: d, seed }) => {
        const error = (d.noise ?? 0) * (2 * draw(seed ^ robot.id, tick) - 1)
        const on = previous?.[name] === true
        switch (d.type) {
          case 'beam': {
            const radius = (d.radius ?? 0) + (on ? (d.hysteresis ?? 0) : 0) + error
            return [name, opticalRange(world, robot, d, radius).nearest < Infinity]
          }
          case 'range': {
            const { nearest, span } = opticalRange(world, robot, d, 0)
            return [name, nearest === Infinity ? null : clamp(nearest + error, 0, span)]
          }
          case 'gyro': {
            const angle = robot.chassis[d.axis ?? 'yaw'] ?? 0
            return [name, angle + (d.bias ?? 0) + (d.drift ?? 0) * (now - this.start) + error]
          }
          case 'encoder':
          case 'limit': {
            const q = (joints ??= positions(robot)).get(d.joint)
            if (q === undefined) throw new Error(`${robot.spec.id} has no joint ${d.joint}`)
            const value = q + error
            if (d.type === 'limit') {
              const past = d.side === 'min' ? d.at - value : value - d.at
              return [name, past >= (on ? -(d.hysteresis ?? 0) : 0)]
            }
            const step = d.resolution
            return [name, step ? Math.round(value / step) * step : value]
          }
        }
      })
      const values = Object.freeze(Object.fromEntries(entries)) as InstrumentFrame<T>['values']
      frames.push(Object.freeze({ time: now, values }))
      this.tick = tick
      this.owner = robot
    }
    while (frames.length > 1 && this.clock.delivered(frames[1].time, now)) frames.shift()
    if (this.clock.delivered(frames[0].time, now)) return frames[0]
  }
}
