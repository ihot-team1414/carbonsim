// Robots, field parts and pieces on one clock. Nothing here places a robot or
// sets its speed. The season says what each driver and mechanism asks for, and
// motors, tyres, contacts and gravity decide where everything goes.
import { stop, type Base, type Twist } from '../drive'
import { FieldContacts, type Field as Walls } from '../field'
import type { Body } from '../bumpers'
import type { RobotSpec } from '../../robot'
import { equipped } from '../../robot/hardware'
import { solidsOf } from './clash'
import { add, hypot, portableMath, rotate, type Vec3 } from './math'
import { chassisAt, chassisPose, type Chassis } from './mechanism'
import { Rig, stepRigs, type HookLoad, type RigState, type WheelDrive } from './rig'
import type { Fixture, WorldSpec } from './types'
import { mechanismOf, RigidWorld, type RigidRobot, type SavedWorld } from './world'

export type SimulationSpec = WorldSpec & {
  /** Outlines for path planning and cameras. The fixtures are what robots hit. */
  walls: Walls
  /** Use the same drive arithmetic when replaying commands on another JS engine. */
  portableMath?: boolean
}
export type SavedSimulation = {
  world: SavedWorld
  rigs: RigState[]
}
/** Robots touching, once for each pair and tick. Impulse in N s. */
export type Impact = (i: number, j: number, hit: { x: number; z: number; impulse: number }) => void
export type Effort = (index: number, wheels: readonly WheelDrive[]) => void

function bodyOf({ mass, half, halfLength }: RobotSpec, { x, z, yaw }: Base): Body {
  return { x, z, yaw, ...stop, mass, half, ...(halfLength !== undefined && { halfLength }) }
}
/** Robots need something to stand on. Lay carpet unless the field brings its own. */
function floored(spec: SimulationSpec): SimulationSpec {
  if (spec.fixtures?.some((f) => f.id === 'carpet')) return spec
  const [x0, x1, z0, z1] = spec.walls.bounds
  const carpet: Fixture = {
    id: 'carpet',
    parts: [
      {
        at: [(x0 + x1) / 2, -0.25, (z0 + z1) / 2],
        shape: { type: 'box', half: [(x1 - x0) / 2 + 5, 0.25, (z1 - z0) / 2 + 5] },
      },
    ],
  }
  return { ...spec, fixtures: [carpet, ...(spec.fixtures ?? [])] }
}
const finiteTwist = (t: Twist) =>
  Number.isFinite(t?.vx) && Number.isFinite(t.vz) && Number.isFinite(t.omega)

/** Await loadPhysics() first. Use world for pieces, scoring regions and
 * mechanism commands. Advance here. */
export class Simulation {
  readonly world: RigidWorld
  private readonly roster: RigidRobot[] = []
  private readonly chassis: Body[] = []
  private readonly rigs: Rig[] = []

  constructor(
    readonly spec: SimulationSpec,
    saved?: SavedSimulation,
  ) {
    const walls = new FieldContacts({ ...spec.walls, portableMath: spec.portableMath })
    this.world = new RigidWorld({ ...floored(spec), reactions: true }, saved?.world, walls)
    if (!saved) return
    try {
      if (saved.rigs?.length !== this.world.robots.length)
        throw new Error('Expected one saved chassis per robot')
      this.world.robots.forEach((robot, i) => this.register(robot, saved.rigs[i]))
    } catch (error) {
      this.world.free()
      throw error
    }
  }

  private register(robot: RigidRobot, saved?: RigState) {
    // Fill in what this design leaves out. The parts stay those of the robot.
    const spec = equipped(robot.spec)
    const parts = solidsOf(mechanismOf(robot.spec))
    const rig = new Rig(spec, parts, spec.motors!, robot.link('base'), robot.joints)
    if (saved) rig.restore(saved)
    this.rigs[robot.id] = rig
    this.roster[robot.id] = robot
    this.chassis[robot.id] = bodyOf(robot.spec, robot.chassis)
    if (saved) this.follow(robot.id)
  }
  // A world may recast a seat. Never reuse another design's hardware or
  // momentum when a robot is placed directly in the world.
  private sync() {
    for (const robot of this.world.robots) if (this.roster[robot.id] !== robot) this.register(robot)
  }
  /** Plan view of each chassis: pose, velocity, mass and bumper size. */
  get bodies(): readonly Readonly<Body>[] {
    this.sync()
    return this.chassis
  }
  /** What holds a robot up and how it leans. */
  support(id: number) {
    this.sync()
    return this.rigs[id].stance
  }
  /** Forces, motors and state of one robot. Read only. */
  rig(id: number): Rig {
    this.sync()
    return this.rigs[id]
  }

  /** Set a robot down on whatever is there, unless `start.y` says how high. */
  addRobot(
    spec: RobotSpec,
    start: Base & { y?: number; pitch?: number; roll?: number },
    pose: string | readonly number[] = 'stow',
  ) {
    this.sync()
    const robot = this.world.addRobot(spec, this.setDown(spec, start, pose), pose)
    this.register(robot)
    return robot
  }
  /** Put another robot, or the same one, somewhere else in this seat. */
  replaceRobot(
    id: number,
    spec: RobotSpec,
    start: Base & { y?: number; pitch?: number; roll?: number },
    pose: string | readonly number[] = 'stow',
  ) {
    this.sync()
    const robot = this.world.swapRobot(id, spec, pose, this.setDown(spec, start, pose))
    this.register(robot)
    return robot
  }
  private setDown(
    spec: RobotSpec,
    start: Base & { y?: number },
    pose: string | readonly number[],
  ): Base & { y: number } {
    if (start.y !== undefined) return { ...start, y: start.y }
    const full = equipped(spec)
    const q = typeof pose === 'string' ? spec.poses[pose] : pose
    const parts = solidsOf(mechanismOf(spec))
    const probe = new Rig(full, parts, full.motors!, chassisPose(start), q)
    const middle = add(probe.state.position, [0, 0.8, 0])
    return { ...start, y: probe.clearHeight(this.world.solidsAround(middle, 1.9)) }
  }

  private follow(i: number) {
    const { state } = this.rigs[i]
    const { velocity, spin } = state
    const { x, z, yaw } = chassisAt(state, this.roster[i].chassis)
    const motion = { vx: velocity[0], vz: velocity[2], omega: -spin[1] }
    Object.assign(this.chassis[i], { x, z, yaw, ...motion })
    return motion
  }

  /** One world.dt in which nothing moves unless a force moves it. */
  step(requests: readonly Twist[], impact?: Impact, effort?: Effort) {
    for (let i = 0; i < requests.length; i++)
      if (!finiteTwist(requests[i]))
        throw new RangeError(`Drive command for robot ${i} must have finite vx, vz and omega`)
    this.sync()
    const { world, rigs, roster } = this
    if (roster.length !== requests.length) throw new Error('Expected one drive command per robot')
    const { dt } = world
    const plans = world.plan()
    const mean = (v: Vec3) => add([0, 0, 0], v, 1 / dt)
    const inputs = roster.map((robot, i) => {
      const { position, rotation } = rigs[i].state
      const { links } = mechanismOf(robot.spec)
      const loads = [
        ...robot.pieceLoads
          .filter((load) => !load.resolved)
          .map(({ link, at, impulse, spring, clamp }) => ({
            link: links.indexOf(link),
            at,
            force: mean(impulse),
            spring,
            clamp: clamp && { ...clamp, link: links.indexOf(clamp.link) },
          })),
        // What a held piece weighs is part of the robot. Only what touches it is not.
        ...robot.gripLoads.flatMap((grip) => {
          const load = grip.ballast ? grip.external : grip
          if (!load) return []
          const { at, impulse, angularImpulse } = load
          const link = links.indexOf(grip.link)
          return [{ link, at, force: mean(impulse), torque: mean(angularImpulse) }]
        }),
      ]
      const carried = robot.gripLoads.flatMap(({ link, at, ballast }) =>
        ballast ? [{ ...ballast, link: links.indexOf(link), at }] : [],
      )
      const middle = add(position, rotate(rotation, [0, 0.8, 0]))
      return {
        ...plans[i],
        request: requests[i],
        loads,
        carried,
        walls: world.solidsAround(middle, 1.9),
      }
    })
    stepRigs(rigs, inputs, dt, world.loadJoints())
    const moved = rigs.map((rig, i) => {
      const { q, speed } = rig.state
      const velocity = this.follow(i)
      const chassis = chassisAt(rig.state, roster[i].chassis)
      const joints = rig.machine.driven.map((_, k) => ({ q: q[k], speed: speed[k] }))
      const { center } = rig.loaded
      const { links, bends, hits } = rig
      return { chassis, links, bends, joints, velocity, center, hits }
    })
    world.step(undefined, undefined, moved)
    roster.forEach((robot, i) => {
      this.takeSqueeze(robot, rigs[i])
      this.readHooks(robot, rigs[i])
      effort?.(i, rigs[i].drives)
      if (impact) this.report(i, impact)
    })
  }

  /** A piece caught between two faces is solved together with the travel of both
   * in the same tick. Give the robot its part of that. */
  private takeSqueeze(robot: RigidRobot, rig: Rig) {
    const { links } = mechanismOf(robot.spec)
    const squeezed = robot.pieceLoads.filter((load) => load.resolved)
    if (!squeezed.length) return
    for (const { piece, link, at, impulse } of squeezed)
      rig.kick(links.indexOf(link), at, impulse, this.world.get(piece)!.velocity, this.world.dt)
    this.follow(robot.id)
  }

  private report(i: number, impact: Impact) {
    const pairs = new Map<number, { x: number; z: number; impulse: number }>()
    for (const { other, at, impulse = 0 } of this.rigs[i].hits) {
      if (other.type !== 'robot' || other.id <= i || !(impulse > 0)) continue
      const found = pairs.get(other.id)
      if (found) found.impulse += impulse
      else pairs.set(other.id, { x: at[0], z: at[2], impulse })
    }
    for (const [j, hit] of pairs) impact(i, j, hit)
  }

  /** Which bars a hook bears on, for games that score a climb. */
  private readHooks(robot: RigidRobot, rig: Rig) {
    const { hooks } = robot.spec
    if (!hooks?.length) return
    const loads: HookLoad[] = []
    for (const { link, other, loads: points } of rig.hits) {
      if (other.type !== 'fixture' || !hooks.includes(link)) continue
      const force = points!.reduce((sum, p) => sum + p.impulse[1], 0) / this.world.dt
      if (force > 0) loads.push({ link, fixture: other.id, force })
    }
    if (!loads.length) return robot.readHooks()
    const floor = rig.wheels.reduce((a, b) => a + b, 0)
    const carried = loads.reduce((sum, l) => sum + l.force, 0)
    const { spin } = rig.state
    robot.readHooks({
      bars: [...new Set(loads.map((l) => l.fixture))],
      loads,
      floor,
      structure: Math.max(0, rig.structure - carried),
      swing: hypot(spin[0], spin[2]),
    })
  }

  /** Resume with the same spec. A rigid snapshot alone omits momentum. */
  save(): SavedSimulation {
    this.sync()
    return { world: this.world.save(), rigs: this.rigs.map((r) => structuredClone(r.state)) }
  }
  free() {
    this.world.free()
  }
}
