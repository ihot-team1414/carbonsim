import { apertureClearance, readScoringSensors, type Aperture } from '../game/sensors'
import { materials, wheelMaterial, type WheelMaterialId } from '../materials'
import { cos, RigidWorld, sin, type PieceSpec, type Vec3 } from '../physics/rigid'
import { add, clamp, dot, length, mix } from '../physics/rigid/math'
import type { RobotSpec, Roller } from '../robot'

export const shooterRate = 2400

export type ShooterSetup = {
  ball: PieceSpec
  /** Two identical wheels. Direct measurements override the material's contact values. */
  wheel: {
    radius: number
    width: number
    freeSpeed: number
    pull: number
  } & (
    | { material: WheelMaterialId; friction?: number; stiffness?: number }
    | { material?: undefined; friction: number; stiffness: number }
  )
  /** Centre of the gap is [0, height, 0]. Feed enters along the shot axis in m/s. */
  height: number
  feedSpeed: number
  /** A thin opening with its normal pointing in the scoring direction. */
  target: Aperture
  /** Solver ticks per second, including during contact. */
  rate?: number
}

export type ShotSetting = {
  /** Mean and lower minus upper surface speed, m/s. Positive differential gives backspin. */
  speed: number
  differential: number
  /** Wheel face separation in metres and elevation from +X toward +Y in degrees. */
  gap: number
  angleDeg: number
}
export type ShotSweep = { [K in keyof ShotSetting]: readonly number[] }

type Sample = {
  /** Seconds since feeding began, excluding spin-up. */
  time: number
  position: Vec3
  velocity: Vec3
  spin: Vec3
  speed: number
  angleDeg: number
}

export type ShotResult = {
  setting: ShotSetting
  /** Both pairs are upper, lower. Normal loads in N. Tread speeds in m/s. */
  peakLoad: [number, number]
  minTread: [number, number]
  /** Total time with at least one loaded wheel, s. */
  contactTime: number
  outcome: 'no-pinch' | 'rejected' | 'stalled' | 'no-crossing' | 'miss' | 'hit' | 'timeout'
  exit: Sample | null
  /** Centre crossing and minimum clearance of the swept ball through the opening, m. */
  crossing: (Sample & { margin: number }) | null
}

function sample(time: number, position: Vec3, velocity: Vec3, spin: Vec3): Sample {
  const [x, y, z] = velocity
  return {
    time,
    position,
    velocity,
    spin,
    speed: length(...velocity),
    angleDeg: (180 / Math.PI) * Math.atan2(y, Math.hypot(x, z)),
  }
}

function positive(value: number) {
  return Number.isFinite(value) && value > 0
}

// The ball cuts the plane in a disc of radius sqrt(r² - d²). Its centre
// moves across the opening too. Bound the projected edge distance below by
// its chord (it is concave), then minimize chord minus disc radius over a
// tick. This catches a shallow shot clipping a rim before the centre arrives.
function clearance(r: number, a: number, b: number, edgeA: number, edgeB: number) {
  const delta = edgeB - edgeA
  if (a === b) return Math.min(edgeA, edgeB) - Math.sqrt(Math.max(0, r * r - a * a))
  const min = (-r * delta * Math.sign(b - a)) / Math.hypot(b - a, delta)
  const d = clamp(min, Math.min(a, b), Math.max(a, b))
  return edgeA + delta * ((d - a) / (b - a)) - Math.sqrt(Math.max(0, r * r - d * d))
}

function mount(setup: ShooterSetup, setting: ShotSetting) {
  const { ball, wheel, height, feedSpeed, target, rate = shooterRate } = setup
  const { speed, differential, angleDeg, gap } = setting
  const [part] = ball.body
  if (
    ball.body.length !== 1 ||
    part.shape.type !== 'ball' ||
    part.at?.some(Boolean) ||
    ball.center?.some(Boolean) ||
    ball.bends ||
    ball.inertia.some((v) => v !== ball.inertia[0])
  )
    throw new Error('Shooter requires one centred ball with isotropic inertia')
  if (!Number.isInteger(rate) || rate < 240 || rate > 9600)
    throw new Error('Use an integer rate from 240 to 9600 Hz')
  if (
    !positive(gap) ||
    !positive(height) ||
    !positive(feedSpeed) ||
    !Number.isFinite(angleDeg) ||
    angleDeg < 0 ||
    angleDeg >= 90
  )
    throw new Error('Use positive gap, height and feedSpeed and an angleDeg in [0, 90)')
  const upper = speed - differential / 2,
    lower = speed + differential / 2
  if (
    ![speed, differential, upper, lower].every(Number.isFinite) ||
    Math.min(upper, lower) < 0 ||
    Math.max(upper, lower) > wheel.freeSpeed
  )
    throw new Error('Both tread speeds must be between 0 and wheel.freeSpeed')
  if (
    wheel.material !== undefined &&
    (!Object.hasOwn(materials, wheel.material) || !('wheel' in materials[wheel.material]))
  )
    throw new Error('Unknown wheel material')
  const { friction, stiffness } =
    wheel.material === undefined
      ? wheel
      : {
          ...wheelMaterial(wheel.material),
          ...wheel,
        }
  if (
    !positive(wheel.width) ||
    !positive(wheel.pull) ||
    !positive(wheel.radius) ||
    !positive(wheel.freeSpeed) ||
    !positive(stiffness) ||
    !Number.isFinite(friction) ||
    friction < 0
  )
    throw new Error('Check wheel geometry, freeSpeed, pull, stiffness and friction')
  readScoringSensors([{ type: 'passage', id: 'target', gates: [target] }])
  const { radius } = part.shape
  const angle = (angleDeg * Math.PI) / 180
  const c = cos(angle),
    s = sin(angle)
  const forward: Vec3 = [c, s, 0]
  const offset = wheel.radius + gap / 2
  // Start at first tangency. Placing the ball inside the throat would supply
  // stored spring energy without paying the work of compressing the ball.
  const entry = Math.sqrt(Math.max(0, (wheel.radius + radius) ** 2 - offset ** 2))
  const origin: Vec3 = [0, height, 0]
  const start = add(origin, forward, -entry)
  if (start[1] <= radius || height - c * offset < wheel.radius)
    throw new Error('The incoming ball or lower wheel would intersect the floor')
  const roller = (side: 1 | -1): Roller => ({
    id: side === 1 ? 'upper' : 'lower',
    link: 'base',
    at: [-s * offset * side, height + c * offset * side, 0],
    axis: [0, 0, 1],
    inward: side,
    wheels: [0],
    radius: wheel.radius,
    width: wheel.width,
    speed: wheel.freeSpeed,
    pull: wheel.pull,
    friction,
    stiffness,
  })
  const rig: RobotSpec = {
    id: 'shooter',
    name: 'Shooter',
    team: 0,
    credit: { url: '', terms: '' },
    half: 0.1,
    mass: 50,
    joints: [],
    poses: { stow: [] },
    pockets: [],
    handles: {},
    // Mount the stationary frame outboard, clear of the path at any elevation.
    colliders: [
      {
        link: 'base',
        at: [0, 0.025, radius + wheel.width + 0.05],
        shape: { type: 'box', half: [0.025, 0.025, 0.025] },
      },
    ],
    rollers: [roller(1), roller(-1)],
  }
  const command = { upper: upper / wheel.freeSpeed, lower: lower / wheel.freeSpeed }
  const velocity: Vec3 = [feedSpeed * c, feedSpeed * s, 0]
  return { rig, command, forward, origin, entry, radius, feed: { position: start, velocity } }
}

/** An isolated powered launch. Call loadPhysics() once before running trials. */
export function shootBall(setup: ShooterSetup, setting: ShotSetting): ShotResult {
  const { ball, rate = shooterRate, target } = setup
  const { rig, command, forward, origin, entry, radius, feed } = mount(setup, setting)
  const world = new RigidWorld({ rate, pieces: { ball } })
  try {
    const robot = world.addRobot(rig, { x: 0, z: 0, yaw: 0 }, 'stow')
    robot.spin(command)
    world.advance(0.1)
    const [upper, lower] = robot.treads
    const state = world.get(world.add('ball', feed))!
    const peakLoad: [number, number] = [0, 0]
    const minTread: [number, number] = [upper, lower]
    let pinched = false,
      loaded = 0
    let exit: Sample | null = null
    let crossing: ShotResult['crossing'] = null
    let armed = false,
      margin = Infinity
    const finish = (outcome: ShotResult['outcome']): ShotResult => ({
      setting,
      peakLoad,
      minTread,
      contactTime: loaded / rate,
      outcome,
      exit,
      crossing,
    })
    for (let tick = 1; tick <= rate * 8; tick++) {
      const { position, velocity, spin } = state
      world.step()
      const next = state.position
      if (
        !next.every(Number.isFinite) ||
        !state.velocity.every(Number.isFinite) ||
        !state.spin.every(Number.isFinite)
      )
        throw new Error('Invalid motion during shot')
      const contact = robot.gripping[0]
      if (contact) {
        if (exit) return finish('no-crossing')
        loaded++
        const speeds = robot.treads
        const [a, b] = contact.rollers
        if (a > 0 && b > 0) pinched = true
        for (let i = 0; i < 2; i++) {
          peakLoad[i] = Math.max(peakLoad[i], contact.rollers[i])
          minTread[i] = Math.min(minTread[i], speeds[i])
        }
      }
      if (!exit) {
        const along = dot(add(next, origin, -1), forward)
        if (along < -entry || next[1] <= radius) return finish('rejected')
        if (tick > rate / 2) return finish('stalled')
        if (contact || along < 0) continue
        if (!pinched) return finish('no-pinch')
        if (dot(velocity, forward) <= 0) return finish('rejected')
        // First unloaded step. Its starting state includes the last impulse.
        exit = sample((tick - 1) / rate, position, velocity, spin)
      }
      // The fixture-free world stops at first floor contact. Never include a
      // fraction of a tick below the floor in an opening's clearance.
      const end = next[1] <= radius ? (position[1] - radius) / (position[1] - next[1]) : 1
      const from = add(position, target.at, -1)
      const to = add(end < 1 ? mix(position, next, end) : next, target.at, -1)
      const a = dot(from, target.normal),
        b = dot(to, target.normal)
      if (a <= -radius) {
        armed = true
        margin = Infinity
      }
      if (armed && Math.max(a, b) >= -radius && Math.min(a, b) <= radius) {
        margin = Math.min(
          margin,
          clearance(radius, a, b, apertureClearance(target, from), apertureClearance(target, to)),
        )
        if (!crossing && a < 0 && b >= 0) {
          const u = (-a * end) / (b - a)
          crossing = {
            ...sample(
              (tick - 1 + u) / rate,
              mix(position, next, u),
              mix(velocity, state.velocity, u),
              mix(spin, state.spin, u),
            ),
            margin,
          }
        }
        if (crossing) {
          crossing.margin = margin
          if (b >= radius) return finish(margin >= 0 ? 'hit' : 'miss')
          if (b < 0) return finish('miss')
        }
      }
      if (next[1] <= radius) return finish(crossing ? 'miss' : 'no-crossing')
    }
    return finish('timeout')
  } finally {
    world.free()
  }
}

/** Cartesian product, preserving input order and failed shots. */
export function sweepShooter(setup: ShooterSetup, sweep: ShotSweep): ShotResult[] {
  const rows: ShotResult[] = []
  for (const angleDeg of sweep.angleDeg)
    for (const speed of sweep.speed)
      for (const gap of sweep.gap)
        for (const differential of sweep.differential)
          rows.push(shootBall(setup, { angleDeg, speed, gap, differential }))
  return rows
}
