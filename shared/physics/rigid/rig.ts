// A robot standing, driving, climbing or falling in the field. Every support is
// a force between solids: tyres and frame against whatever surface is there,
// links against structure, motors against their own joints. There is no ride
// height, no separate mode in the air and no commanded chassis speed.
import type { RobotSpec } from '../../robot'
import { driveProfile, type Twist } from '../drive'
import { gravity } from '../gravity'
import { defaultBattery } from '../powertrain'
import type { Clash, Part, Wall } from './clash'
import type { Jointed, JointFace } from './jointed'
import type { Party } from './types'
import {
  actuator,
  Machine,
  settle,
  shaftEffort,
  windingAmps,
  type Actuator,
  type Frame,
  type JointMotor,
  type MachineState,
  type Mass,
  type Prepared,
} from './machine'
import {
  add,
  clamp,
  compose,
  conjugate,
  cos,
  cross,
  dot,
  length,
  multiply,
  normalize,
  rotate,
  sin,
  turn,
  turnBetween,
  atan2,
  hypot,
  identity,
  type Pose,
  type Quat,
  type Vec3,
} from './math'
import { gap, type Placed } from './rapier'
import { R } from './rapier'
import { chassisAt } from './mechanism'
import { patch } from './patch'

const zero: Vec3 = [0, 0, 0]
const rate = 1200 // Hz, the shortest contact the solver has to follow
const refresh = 5 // substeps between new link poses, mass matrices and module setpoints

// Estimates. Tube, plate and their fasteners against structure, and a bumper's
// foam over the first part of its travel before the same frame takes over.
const frameStiffness = 400000 // N/m
const foamStiffness = 60000 // N/m
const foamTravel = 0.02 // m
const frameGrip = 0.4 // sliding, where a part does not name its material
const casterDrag = 0.03 // of its load, rolling on carpet
const smallHeft = 0.4 // kg, a small driven wheel and its gears, at the tread
const crush = 1.2 // stability limit for everything that presses on a robot, of 4
const contactLoss = 0.25 // damping ratio of one contact
const foamLoss = 0.45 // the same for pool noodles, which give little of a blow back
// A tyre gives a millimetre under its share of the robot.
const tyreSink = 0.001 // m
// Wheel, gears and rotor of one module, felt at the tread, and about its steering axis.
const wheelHeft = 1.5 // kg
const steerInertia = 0.07 // kg m²
/** A NEO on a common 150:7 steering reduction, limited to 20 A. */
const steering: JointMotor = { motor: 'neo', ratio: 150 / 7, efficiency: 0.85, currentLimit: 20 }

// A joint controller asks for all its motor has once it is this far from its
// setpoint, as a well tuned position loop does.
const slideError = 0.01 // m
const turnError = 0.05 // rad
const quickest = 150 // rad/s, the fastest loop that a joint controller runs
const trimTime = 0.2 // s, integral action against a load the controller does not know
const driveTrim = 0.35 // s, the same for each drive motor's speed loop
const driveZone = 0.25 // m/s off its speed within which it learns
const slowest = 0.02 // m/s, below which a swerve module keeps its angle
const spinning = 0.3 // m/s that the wheels may run ahead of a robot that pulls back

type Module = {
  /** Steering angle and its rate, +X toward +Z in chassis axes. */
  angle: number
  turn: number
  /** Tread speed, m/s. */
  speed: number
  /** Force that the speed controller has learned it needs, N. */
  trim: number
  /** Steering angle and tread speed that the driver's software asks for. */
  aim: number
  goal: number
  /** Surface that each tyre has gripped, and how far the tread has crept on it. */
  creep: Map<string, [number, number]>
}
/** The side from which two solids met, and how deep they already were when that
 * side changed. Crushed corners can come to face another way from one tick to the
 * next. Nobody did the work of pushing them in from there, so it does not count. */
type Meeting = { normal: Vec3; slack: number; deep: number }
const settled = 0.001 // m that a depth may differ between two looks at the same place
export type RigState = MachineState & {
  modules: {
    angle: number
    turn: number
    speed: number
    trim: number
    creep: [string, [number, number]][]
  }[]
  /** Velocity the driver's software currently asks for, field axes. */
  ask: Twist
  creep: [string, Vec3][]
  /** Pairs of solids that were close, by part and party. */
  met: [string, Meeting][]
  /** Effort that each joint controller has learned it needs, N or N m. */
  trim: number[]
  /** Tread speed of each small driven wheel, by part. */
  treads: [number, number][]
  /** Half of what pieces did to sprung links in the last tick. */
  late: LateLoad[]
  /** Voltage of the battery bus, V, and what all motors last drew from it, W. */
  bus: number
  watts: number
}
export type LinkBend = {
  link: string
  displacement: Vec3
  rotation: Vec3
  velocity: Vec3
  spin: Vec3
}
/** A piece in a firm grip, with its principal axes in the world. */
export type Ballast = { mass: number; inertia: Vec3; rotation: Quat }
/** A load at a point of a link, in the link's axes, with the force in the world. */
type LateLoad = { link: number; at: Vec3; force: Vec3; torque?: Vec3 }
export type RigInput = {
  /** Field-relative chassis velocity from the driver. */
  request: Twist
  /** Joint positions and speeds that each controller is following. */
  goal: readonly number[]
  pace?: readonly number[]
  /** Loads from pieces and other robots over the tick, in the world. */
  loads?: readonly {
    link: number
    at: Vec3
    force: Vec3
    torque?: Vec3
    /** Share of the force that grows and eases with the robot's own motion
     * against a piece that something holds, N/m, and how that piece moves. */
    spring?: { share: number; stiffness: number; velocity: Vec3 }
    /** Squeezed between this link and another of its own, like a spring between them. */
    clamp?: { link: number; share: number; stiffness: number }
  }[]
  /** Pieces that move with a link, at their mass centres in the world. */
  carried?: readonly (Ballast & { link: number; at: Vec3 })[]
  /** Fixed and moving solids near the robot. */
  walls: readonly FieldSolid[]
}
/** A field solid, with the velocity of its material at any point if it moves. */
export type FieldSolid = {
  wall: Wall
  drift?: (at: Vec3) => Vec3
  joint?: JointFace
  /** Grip of anything on this surface, as a share of its grip on carpet. */
  slide?: number
}
/** Upward force of a bar on one hook, N, averaged over the last tick. */
export type HookLoad = { link: string; fixture: string; force: number }
/** How a robot hangs from the field by its hooks. */
export type Hanging = {
  bars: readonly string[]
  loads: readonly HookLoad[]
  /** What the floor and other structure carry, N. */
  floor: number
  structure: number
  /** Turning rate about the horizontal axes, rad/s. */
  swing: number
}
/** One swerve module over the last tick. Angle in chassis axes, m/s at the
 * tread, and the force that the ground put on it along the tread. */
export type WheelDrive = {
  angle: number
  speed: number
  amps: number
  volts: number
  force: number
}
/** What holds a robot up and how it leans. */
export type Stance = {
  phase: 'grounded' | 'rocking' | 'airborne' | 'falling' | 'tipped'
  pitch: number
  roll: number
  pitchRate: number
  rollRate: number
  velocity: Vec3
  /** Normal force on the tyres and on everything else, N. */
  normal: number
  bodyNormal: number
  /** Share of its weight that the tyres can use for grip. */
  drive: number
  wheels: readonly { x: number; z: number; normal: number; contact: boolean; gap: number }[]
}
/** Force on a field part over the last tick, N in the world. */
export type SurfaceLoad = { party: Party; link: string; at: Vec3; force: Vec3 }

type Contact = {
  key: string
  /** The patch this point belongs to, and how many points share its load. */
  sharing: number
  link: number
  /** Point on the link, in its own axes. */
  at: Vec3
  /** Out of the other surface. */
  normal: Vec3
  /** The link whose flat side sets that direction, in its axes. It turns with it. */
  face?: { rig: Rig; link: number; normal: Vec3; sides: [Vec3, Vec3] }
  from: Vec3
  drift: Vec3
  slack: number
  /** How fast the two sides may close, m/s. */
  swift: number
  meeting: Meeting
  /** The field part or mounted piece on the other side. */
  party?: Party
  /** The same point on another robot, which feels the opposite force. */
  other?: { rig: Rig; link: number; at: Vec3; id: number }
  joint?: JointFace
  facing?: Facing
  grip: number
  creep: Vec3
  total: Vec3
  /** Mass that a push at this point has to move, once it comes close, kg. */
  mass: number
  /** This point on the link and on the other side, in chassis axes, and in the field. */
  ends: readonly Vec3[]
  /** Set from the mass behind this point. Foam firms
   * up to the frame's stiffness after `give`. */
  stiffness: number
  firm: number
  give: number
  damping: number
  /** The same along the surface. A light wheel can follow less. */
  shear: number
  rub: number
  /** Two directions along the surface. A driven wheel rolls along the first. */
  sides: [Vec3, Vec3]
  tread?: SmallWheel
  /** Motion along the normal and both sides per unit of each coordinate. */
  rows: Float64Array
  /** Within reach during these substeps. */
  near: boolean
  depth: number
  /** Drift, creep, then summed force, each along the normal and both sides. */
  now: Float64Array
}
/** Whatever a contact pushes back on: another robot or a jointed field part. Its
 * coordinates move along the normal and both sides by these rows. */
type Facing = { size: number; motion: Float64Array; load: Float64Array; rows: Float64Array }
/** A driven wheel on a link, with the force that the ground put on its tread. */
/** `heft` includes the rotor, which a high reduction makes the larger part. */
type SmallWheel = { part: number; motor: Actuator; heft: number; speed: number; ground: number }
/** A piece pressed between this robot and something else. */
type Strut = {
  link: number
  /** Another link of this robot on the other side of the piece. */
  facing?: { link: number; at: Vec3 }
  /** Point on the link in its own axes, and the direction it is pushed, world. */
  at: Vec3
  along: Vec3
  force: number
  stiffness: number
  /** What the substeps can follow of that, and the speed gained per N s. */
  firm: number
  give: number
  /** Of the piece's surface along the push, m/s. */
  speed: number
  row: Float64Array
}
type TyreContact = {
  key: string
  wheel: number
  normal: Vec3
  from: Vec3
  drift: Vec3
  party: Party
  /** With its travel along each of `axes` per radian. */
  joint?: JointFace
  levers: Vec3
  grip: number
  total: Vec3
  near: boolean
  depth: number
  /** Chassis motion along the normal, across the tyre, along its tread, and the
   * reaction of a rolling force and of a motor torque. Six numbers each. */
  rows: Float64Array
  /** Drift along the first three, creep along the tread and across it, and the
   * summed forces along the first three. */
  now: Float64Array
  axes: [Vec3, Vec3, Vec3]
}
type Load = NonNullable<RigInput['loads']>[number]
type Solids = { links: Pose[]; hubs: Vec3[]; boxes: Float64Array; whole: number[] }
/** Everything that lives for one world tick. */
type Run = {
  input: RigInput
  solids: Solids
  frame: Frame
  prepared: Prepared
  contacts: Contact[]
  tyres: TyreContact[]
  meetings: [string, Meeting][]
  loads: Load[]
  late: LateLoad[]
  struts: Strut[]
  carried: Mass[]
  modules: Module[]
  /** Chassis axes and origin in the middle of this refresh. They stay put for its
   * substeps. */
  axes: Quat
  origin: Vec3
  /** Velocity of every coordinate in those axes. */
  motion: Float64Array
  /** Travel since the refresh, chassis only. */
  travel: Float64Array
  /** Loads that hold until the next refresh, and the sum for this substep. */
  steady: Float64Array
  load: Float64Array
  /** How much faster than the substeps all contacts together would ring, and how
   * much of its speed their damping would take in one. */
  stress: number
  drag: number
  hold: number[]
  effort: number[]
  stiffness: number
  tyreDamping: number
  wheels: number[]
  /** Clearance under each tyre at the last refresh, m. */
  gaps: number[]
  drives: { amps: number; volts: number; force: number }[]
  structure: number
  /** Speed that the driver's software asks for along the robot, m/s. */
  ahead: number
  /** What every motor drew from the battery in the last substep, W. */
  watts: number
}

export class Rig {
  readonly machine: Machine
  state: RigState
  /** Normal force on each tyre and on the rest of the robot, N, over the last tick. */
  wheels = [0, 0, 0, 0]
  gaps = [0, 0, 0, 0]
  drives: WheelDrive[] = []
  structure = 0
  /** What the joint motors delivered in the last substep, N or N m. */
  efforts: number[] = []
  surfaces: SurfaceLoad[] = []
  /** Everything a link touched over the last tick. */
  hits: Clash[] = []
  /** Pairs of links that can fold into each other. */
  /** Solids of its own that can meet as it folds, two by two. */
  private readonly folds: (readonly [number, number])[]
  private readonly motors: (Actuator | undefined)[]
  /** Stiffness and damping of each joint's position loop. */
  private readonly loops: { stiffness: number; damping: number; reach: number }[]
  private readonly small: SmallWheel[]
  private readonly drive: Actuator
  private readonly steer: Actuator
  private readonly hubs: Vec3[]
  private readonly radius: number
  private readonly tyre: Placed
  private readonly grip: number
  /** `supplyLimit` holds each drive motor's draw from the battery, A. */
  private readonly battery: { openVolts: number; resistance: number; supplyLimit: number }
  private readonly limits
  constructor(
    readonly spec: RobotSpec,
    private readonly parts: readonly Part[],
    motors: Readonly<Record<string, JointMotor>>,
    start: Pose,
    q: readonly number[],
  ) {
    const joints = new Machine(spec).driven
    this.motors = joints.map((j) => motors[j.id] && actuator(motors[j.id], j.type === 'prismatic'))
    this.machine = new Machine(
      spec,
      this.motors.map((m) => m?.inertia ?? 0),
    )
    this.loops = this.machine.driven.map((j, i) => {
      const heft = this.machine.heft[i]
      const motor = this.motors[i]
      const strong = motor ? motor.gain * motor.amps * motor.efficiency : Infinity
      const reach = j.type === 'prismatic' ? slideError : turnError
      const stiffness = Math.min(strong / reach, heft * quickest ** 2)
      return { stiffness, damping: 2 * Math.sqrt(stiffness * heft), reach }
    })
    this.mass = spec.mass
    // Until the first tick says otherwise, it stands on all four.
    this.wheels = Array(4).fill((spec.mass * gravity) / 4)
    const { links } = this.machine
    const folds = (spec.selfCollisions ?? []).map(([a, b]) => [links.indexOf(a), links.indexOf(b)])
    this.folds = folds.flatMap(([a, b]) =>
      parts.flatMap((part, p) =>
        part.link === a
          ? parts.flatMap(({ link }, q) => (link === b ? [[p, q] as const] : []))
          : [],
      ),
    )
    const { drive, limits } = driveProfile(spec.drivetrain)
    this.limits = limits
    this.radius = drive.wheelRadius
    this.grip = drive.power?.grip ?? 1
    this.battery = drive.power ?? { ...defaultBattery, supplyLimit: Infinity }
    this.hubs = drive.modules.map(([x, z]): Vec3 => [x, drive.wheelRadius, z])
    this.tyre = {
      shape: new R.Ball(drive.wheelRadius),
      pose: { position: zero, rotation: [0, 0, 0, 1] },
    }
    this.drive = actuator(
      {
        motor: drive.driveMotor,
        ratio: drive.driveRatio,
        efficiency: drive.efficiency,
        currentLimit: drive.currentLimit,
        voltageLimit: drive.voltageLimit,
        drumRadius: drive.wheelRadius,
      },
      true,
    )
    this.steer = actuator(steering, false)
    this.state = {
      ...start,
      velocity: zero,
      spin: zero,
      q: Array.from({ length: this.machine.count }, (_, i) => q[i] ?? 0),
      speed: Array(this.machine.count).fill(0),
      modules: this.hubs.map(() => ({ angle: 0, turn: 0, speed: 0, trim: 0, creep: [] })),
      ask: { vx: 0, vz: 0, omega: 0 },
      creep: [],
      met: [],
      trim: q.map(() => 0),
      treads: [],
      late: [],
      bus: 12,
      watts: 0,
    }
    this.small = parts.flatMap((p, part) => {
      if (!p.wheel || p.wheel === 'caster') return []
      const motor = actuator({ drumRadius: p.half[0], ...p.wheel }, true)
      return [{ part, motor, heft: smallHeft + motor.inertia, speed: 0, ground: 0 }]
    })
  }

  private readonly mass: number
  private run!: Run
  private get back() {
    return conjugate(this.state.rotation)
  }
  /** The fastest that any point of it can move, and the fastest within itself, m/s. */
  private paces() {
    const { velocity, spin, speed } = this.state
    const joints = 1.2 * Math.max(0, ...speed.map(Math.abs))
    return { joints, all: length(...velocity) + 1.2 * length(...spin) + joints }
  }
  /** World poses of the links, a box around every solid, and one around them
   * all, six numbers each: the low corner, then the high one. */
  private solids(frame: Frame): Solids {
    const { position, rotation } = this.state
    const links = this.machine.links.map((_, i) => compose({ position, rotation }, frame.poses[i]))
    const { parts } = this
    const boxes = new Float64Array(6 * parts.length)
    const whole = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let p = 0; p < parts.length; p++) {
      const { link, pose, middle, half } = parts[p]
      const { position, rotation } = compose(links[link], pose)
      const at = rotate(rotation, middle)
      const [x, y, z, w] = rotation
      const [a, b, c] = half
      const reach = [
        Math.abs(1 - 2 * (y * y + z * z)) * a +
          2 * Math.abs(x * y - w * z) * b +
          2 * Math.abs(x * z + w * y) * c,
        2 * Math.abs(x * y + w * z) * a +
          Math.abs(1 - 2 * (x * x + z * z)) * b +
          2 * Math.abs(y * z - w * x) * c,
        2 * Math.abs(x * z - w * y) * a +
          2 * Math.abs(y * z + w * x) * b +
          Math.abs(1 - 2 * (x * x + y * y)) * c,
      ]
      for (let k = 0; k < 3; k++) {
        const low = position[k] + at[k] - reach[k],
          high = position[k] + at[k] + reach[k]
        boxes[6 * p + k] = low
        boxes[6 * p + 3 + k] = high
        if (low < whole[k]) whole[k] = low
        if (high > whole[3 + k]) whole[3 + k] = high
      }
    }
    const hubs = this.hubs.map((hub) => add(position, rotate(rotation, hub)))
    for (const hub of hubs)
      for (let k = 0; k < 3; k++) {
        whole[k] = Math.min(whole[k], hub[k] - this.radius)
        whole[3 + k] = Math.max(whole[3 + k], hub[k] + this.radius)
      }
    return { links, hubs, boxes, whole }
  }

  /** Collect what can touch within this tick. */
  begin(dt: number, input: RigInput) {
    const { machine } = this
    const s = this.state
    this.hits = []
    s.q = [...s.q]
    s.trim = [...s.trim]
    const treads = new Map(s.treads)
    for (const w of this.small) w.speed = treads.get(w.part) ?? 0
    const frame = machine.frame(s.q)
    const pace = this.paces().all
    const room = margin + dt * pace
    const swift = Math.min(fastest, hasty + 1.5 * pace)
    const memory = new Map(s.creep)
    const met = new Map(s.met)
    const meetings: [string, Meeting][] = []
    const contacts: Contact[] = []
    const tyres: TyreContact[] = []
    const n = machine.size
    const solids = this.solids(frame)
    const { links, hubs, boxes, whole } = solids
    input.walls.forEach(({ wall, drift, joint, slide = 1 }, w) => {
      const { bounds } = wall
      if (apart(whole, 0, bounds, 0, room)) return
      const { party } = wall
      const name = party.type + party.id
      const moved = (at: Vec3) => drift?.(at) ?? zero
      hubs.forEach((hub, wheel) => {
        if (apart([...hub, ...hub], 0, bounds, 0, this.radius + room)) return
        const hit = gap(this.tyre, { position: hub, rotation: identity }, wall, wall.now, room)
        if (hit)
          tyres.push({
            key: name + ':' + w,
            wheel,
            normal: hit.normal,
            from: hit.at,
            drift: moved(hit.at),
            party,
            joint,
            levers: zero,
            grip: slide * this.grip,
            total: zero,
            near: false,
            depth: 0,
            rows: new Float64Array(30),
            now: new Float64Array(8),
            axes: [zero, zero, zero],
          })
      })
      this.parts.forEach((part, p) => {
        if (apart(boxes, 6 * p, bounds, 0, room)) return
        const now = links[part.link]
        const found = gap(part, now, wall, wall.now, room)
        if (!found) return
        const pair = p + ':' + name + ':' + w
        const known = met.get(pair)
        const hit = crossed(known, found, part, now, wall)
        const points = patch(part, now, wall, hit)
        const meeting = meet(known, hit, points, dt)
        meetings.push([pair, meeting])
        const tread = this.small.find((w) => w.part === p)
        const rolls = tread && this.rolling(part, now, hit.normal)
        points.forEach(({ at, from }, i) => {
          const key = pair + ':' + i
          contacts.push({
            key,
            sharing: points.length,
            link: part.link,
            at: rotate(conjugate(now.rotation), add(at, now.position, -1)),
            normal: hit.normal,
            from,
            drift: moved(from),
            slack: meeting.slack,
            swift: Math.min(fastest, swift + length(...moved(from))),
            meeting,
            party,
            joint,
            give: part.bumper ? foamTravel : 0,
            facing: joint && {
              size: 1,
              motion: joint.joint.motion,
              load: joint.joint.load,
              rows: new Float64Array(3),
            },
            grip: part.wheel === 'caster' ? casterDrag : slide * (part.grip ?? frameGrip),
            creep: memory.get(key) ?? zero,
            ...idle(hit.normal, 3 * n),
            ...(rolls && { tread, sides: rolls }),
          })
          // A hook's flat side lies on a round bar, and turns as the robot swings.
          if (flat(part, now, hit.normal) && !flat(wall, wall.now, hit.normal))
            this.turnWith(contacts.at(-1)!, this, part.link, now)
        })
      })
    })
    // A piece answers a link one tick late. On a light link that can set the two
    // shaking against each other, tick by tick. Spreading the load over two ticks
    // leaves nothing at that pace and still hands over all of its momentum.
    const loads: Load[] = s.late.map(({ at, ...load }) => {
      const { position, rotation } = links[load.link]
      return { ...load, at: add(position, rotate(rotation, at)) }
    })
    const late: LateLoad[] = []
    for (const load of input.loads ?? []) {
      const { link, at, force, torque, spring, clamp } = load
      if (spring || clamp || !machine.sprung[link]) {
        loads.push(load)
        continue
      }
      const half = {
        link,
        force: add(zero, force, 0.5),
        ...(torque && { torque: add(zero, torque, 0.5) }),
      }
      const { position, rotation } = links[link]
      loads.push({ ...half, at })
      late.push({ ...half, at: rotate(conjugate(rotation), add(at, position, -1)) })
    }
    const mass = this.mass
    const stiffness = (mass * gravity) / 4 / tyreSink
    this.run = {
      input,
      solids,
      frame,
      prepared: undefined!,
      contacts,
      tyres,
      meetings,
      loads,
      late,
      struts: this.held(loads, links),
      carried: (input.carried ?? []).map(({ link, at, mass, inertia, rotation }) => {
        const back = conjugate(links[link].rotation)
        const local = rotate(back, add(at, links[link].position, -1))
        return { link, mass, inertia, at: local, turned: multiply(back, rotation) }
      }),
      modules: s.modules.map((m) => ({ ...m, aim: m.angle, goal: 0, creep: new Map(m.creep) })),
      axes: s.rotation,
      origin: s.position,
      motion: new Float64Array(n),
      travel: new Float64Array(6),
      steady: new Float64Array(n),
      load: new Float64Array(n),
      stress: 0,
      drag: 0,
      hold: machine.driven.map(() => 0),
      effort: machine.driven.map(() => 0),
      stiffness,
      tyreDamping: 2 * contactLoss * Math.sqrt((stiffness * mass) / 4),
      wheels: this.hubs.map(() => 0),
      gaps: hubs.map(([, y]) => Math.max(0, y - this.radius)),
      drives: this.hubs.map(() => ({ amps: 0, volts: 0, force: 0 })),
      structure: 0,
      ahead: 0,
      watts: s.watts,
    }
  }

  private held(loads: readonly Load[], links: readonly Pose[]): Strut[] {
    return loads.flatMap(({ link, at, force, spring, clamp }) => {
      const size = length(...force)
      if (!(size > 0)) return []
      const along = add(zero, force, 1 / size)
      const on = (k: number) => rotate(conjugate(links[k].rotation), add(at, links[k].position, -1))
      const strut = (share: number, stiffness: number, speed: number): Strut => ({
        link,
        at: on(link),
        along,
        force: share * size,
        stiffness: share * stiffness,
        firm: 0,
        give: 0,
        speed,
        row: new Float64Array(this.machine.size),
      })
      return [
        ...(spring ? [strut(spring.share, spring.stiffness, dot(spring.velocity, along))] : []),
        // The link on the other side has the other half of it.
        ...(clamp
          ? [
              {
                ...strut(clamp.share / 2, clamp.stiffness, 0),
                facing: { link: clamp.link, at: on(clamp.link) },
              },
            ]
          : []),
      ]
    })
  }

  /** Along the tread of a small wheel, toward the front of the robot, and its axle. */
  private rolling(part: Part, link: Pose, normal: Vec3): [Vec3, Vec3] | undefined {
    const axle = rotate(compose(link, part.pose).rotation, [0, 1, 0])
    const roll = cross(normal, axle)
    const size = length(...roll)
    // Lying on its side it only slides.
    if (size < 0.2) return
    const ahead = dot(roll, rotate(this.state.rotation, [1, 0, 0])) < 0 ? -1 : 1
    const along = add(zero, roll, ahead / size)
    return [along, cross(normal, along)]
  }

  private turnWith(t: Contact, rig: Rig, link: number, now: Pose) {
    const back = conjugate(now.rotation)
    const [a, b] = t.sides
    t.face = {
      rig,
      link,
      normal: rotate(back, t.normal),
      sides: [rotate(back, a), rotate(back, b)],
    }
  }

  /** Add the places where another robot can touch this one, or where its own
   * folding links meet. Call after begin. */
  face(other: Rig, index: number, dt: number) {
    const id = 'r' + index
    const own = other === this
    // Its own parts all ride along with the chassis.
    const pace = own ? 2 * this.paces().joints : this.paces().all + other.paces().all
    const room = (own ? 1 : 2) * margin + dt * pace
    const swift = Math.min(fastest, hasty + 1.5 * pace)
    const mine = this.run.solids,
      theirs = other.run.solids
    if (own ? !this.folds.length : apart(mine.whole, 0, theirs.whole, 0, room)) return
    const memory = new Map(this.state.creep)
    const met = new Map(this.state.met)
    const check = (p: number, q: number) => {
      if (apart(mine.boxes, 6 * p, theirs.boxes, 6 * q, room)) return
      const part = this.parts[p],
        facing = other.parts[q]
      const now = mine.links[part.link],
        then = theirs.links[facing.link]
      const found = gap(part, now, facing, then, room)
      if (!found) return
      const pair = p + ':' + id + ':' + q
      const wall = { ...facing, now: then } as Wall
      const known = met.get(pair)
      const hit = crossed(known, found, part, now, wall)
      const points = patch(part, now, wall, hit)
      const meeting = meet(known, hit, points, dt)
      this.run.meetings.push([pair, meeting])
      points.forEach(({ at, from }, i) => {
        const key = pair + ':' + i
        this.run.contacts.push({
          key,
          sharing: points.length,
          link: part.link,
          at: rotate(conjugate(now.rotation), add(at, now.position, -1)),
          normal: hit.normal,
          from,
          drift: zero,
          slack: meeting.slack,
          swift,
          meeting,
          other: {
            rig: other,
            id: index,
            link: facing.link,
            at: rotate(conjugate(then.rotation), add(from, then.position, -1)),
          },
          facing: {
            size: other.machine.size,
            motion: other.run.motion,
            load: other.run.load,
            rows: new Float64Array(3 * other.machine.size),
          },
          give: (part.bumper ? foamTravel : 0) + (facing.bumper ? foamTravel : 0),
          // The slipperier of the two materials sets what they can hold.
          grip: Math.min(part.grip ?? frameGrip, facing.grip ?? frameGrip),
          creep: memory.get(key) ?? zero,
          ...idle(hit.normal, 3 * this.machine.size),
        })
        const t = this.run.contacts.at(-1)!
        if (flat(facing, then, hit.normal)) this.turnWith(t, other, facing.link, then)
        else if (flat(part, now, hit.normal)) this.turnWith(t, this, part.link, now)
      })
    }
    if (own) for (const [p, q] of this.folds) check(p, q)
    else
      this.parts.forEach((_, p) => {
        if (apart(mine.boxes, 6 * p, theirs.whole, 0, room)) return
        for (let q = 0; q < other.parts.length; q++) check(p, q)
      })
  }

  /** New link poses, mass matrix, contact geometry and module setpoints. */
  open(time: number, span: number, h: number) {
    const { machine, state: s, run } = this
    // Levers and directions hold until the next refresh. Take them from the middle
    // of it. Taken from its start they trail every turn, and a hanging robot would
    // swing higher each time.
    const half = span / 2
    run.axes = turned(s.rotation, s.spin, half)
    run.origin = add(s.position, s.velocity, half)
    run.frame = machine.frame(s.q.map((q, k) => q + s.speed[k] * half))
    const back = conjugate(run.axes)
    const spin = rotate(back, s.spin)
    const { motion, steady, frame } = run
    motion.set(rotate(back, s.velocity))
    motion.set(spin, 3)
    motion.set(s.speed, 6)
    run.travel.fill(0)
    run.stress = run.drag = 0
    run.prepared = machine.prepare(frame, spin, s.speed, run.carried, h)
    const { bias, weight } = run.prepared
    const g = rotate(back, [0, -gravity, 0])
    for (let i = 0; i < steady.length; i++) {
      const pull = weight[3 * i] * g[0] + weight[3 * i + 1] * g[1] + weight[3 * i + 2] * g[2]
      steady[i] = bias[i] + pull
      if (i > 5 && i < 6 + run.hold.length) run.hold[i - 6] = -pull
    }
    // No joint controller knows what is in the hand. It has to learn that load.
    for (const { link, at, mass } of run.carried) {
      machine.row(frame, link, this.at(link, at), g, run.load)
      run.hold.forEach((_, k) => (run.hold[k] += mass * run.load[6 + k]))
    }
    // Sprung mounts are drawn as they sit under their own weight.
    for (const { first, spec } of machine.mounts)
      if (!spec.hinge)
        for (let i = 6 + first; i < 12 + first; i++) steady[i] += gravity * weight[3 * i + 1]
    for (const { link, at, force, torque, spring, clamp } of run.loads) {
      const here = rotate(back, add(at, run.origin, -1)),
        push = rotate(back, force),
        half = (clamp?.share ?? 0) / 2
      machine.press(frame, steady, {
        link,
        at: here,
        force: add(zero, push, 1 - (spring?.share ?? 0) - half),
        torque: torque && rotate(back, torque),
      })
      // The strut between the two links takes this much off the other one, so the
      // whole load still reaches the robot, whatever the loads beside it do.
      if (clamp)
        machine.press(frame, steady, { link: clamp.link, at: here, force: add(zero, push, half) })
    }
    for (const t of run.struts) {
      const along = rotate(back, t.along)
      machine.row(frame, t.link, this.at(t.link, t.at), along, t.row)
      if (!t.facing) continue
      const { link, at } = t.facing
      machine.row(frame, link, this.at(link, at), along, run.load)
      for (let i = 0; i < t.row.length; i++) t.row[i] -= run.load[i]
    }
    this.steerModules(span)
    this.placeTyres(time, span)
  }
  private at(link: number, local: Vec3): Vec3 {
    const pose = this.run.frame.poses[link]
    return add(pose.position, rotate(pose.rotation, local))
  }

  /** See which contacts can bear a load before the next refresh, once every robot
   * has its new pose. */
  approach(time: number, span: number) {
    const { run } = this
    for (const t of run.contacts) {
      if (t.face) {
        const { rig, link, normal, sides } = t.face
        const side = multiply(rig.run.axes, rig.run.frame.poses[link].rotation)
        t.normal = rotate(side, normal)
        t.sides = [rotate(side, sides[0]), rotate(side, sides[1])]
      }
      const here = this.at(t.link, t.at)
      const world = add(run.origin, rotate(run.axes, here))
      const { other, joint, facing } = t
      let there = zero
      let from = joint ? joint.carry(t.from) : t.from
      if (other) {
        there = other.rig.at(other.link, other.at)
        from = add(other.rig.run.origin, rotate(other.rig.run.axes, there))
      } else if (t.drift !== zero) from = add(from, t.drift, time)
      t.depth = dot(add(from, world, -1), t.normal) - t.slack
      t.near = t.depth > -0.002 - t.swift * span
      if (!t.near) {
        t.creep = zero
        continue
      }
      t.ends = [here, world, there]
    }
  }
  /** Motion, stiffness and damping of the contacts that are near. */
  meet(span: number, h: number) {
    const { machine, run } = this
    const n = machine.size
    const back = conjugate(run.axes)
    // From the middle of the refresh back to its start.
    const lead = (rows: Float64Array, motion: Float64Array) => {
      let sum = 0
      for (let i = 0; i < motion.length; i++) sum += rows[i] * motion[i]
      return (sum * span) / 2
    }
    for (const t of run.contacts) {
      if (!t.near) continue
      const { other, joint, facing } = t
      const [here, world, there] = t.ends
      const along = [t.normal, ...t.sides]
      along.forEach((d, k) => {
        machine.row(run.frame, t.link, here, rotate(back, d), t.rows, k * n)
        t.now[k] = dot(t.drift, d)
        t.now[3 + k] = dot(t.creep, d)
        t.now[6 + k] = 0
      })
      t.depth += lead(t.rows, run.motion)
      if (joint) along.forEach((d, k) => (facing!.rows[k] = joint.lever(world, d)))
      if (other) {
        const { rig, link } = other
        const theirs = conjugate(rig.run.axes)
        const { size: m, rows } = facing!
        along.forEach((d, k) =>
          rig.machine.row(rig.run.frame, link, there, rotate(theirs, d), rows, k * m),
        )
        t.depth -= lead(rows, rig.run.motion)
      }
      if (!t.mass) {
        // A blow on a light hood and one on the frame meet very different masses.
        let give = machine.give(run.prepared, t.rows.subarray(0, n))
        if (joint) give += joint.joint.give(facing!.rows[0])
        if (other)
          give += other.rig.machine.give(
            other.rig.run.prepared,
            facing!.rows.subarray(0, facing!.size),
          )
        t.mass = 1 / give
      }
      // Never ask for a bounce faster than the substeps can follow.
      const mass = t.mass / t.sharing
      const most = mass * (0.2 / h) ** 2
      t.firm = Math.min(frameStiffness, most)
      t.stiffness = t.give ? Math.min(foamStiffness, most) : t.firm
      t.damping = 2 * (t.give ? foamLoss : contactLoss) * Math.sqrt(t.stiffness * mass)
      if (t.depth < -0.01) continue
      // Sliding pulls on the same mass half as hard in two more directions.
      const stress = (2 * t.firm * h * h) / t.mass
      const drag = (2 * t.damping * h) / t.mass
      for (const side of other ? [run, other.rig.run] : [run]) {
        side.stress += stress
        side.drag += drag
      }
    }
    for (const t of run.struts) {
      t.give = machine.give(run.prepared, t.row)
      t.firm = Math.min(t.stiffness, (0.35 / h) ** 2 / t.give)
      run.stress += t.firm * t.give * h * h
    }
  }
  /** A dozen parts of a pile-up can press on the same light link at once. Share
   * what the substeps can follow among them, once every robot has counted. */
  ease(h: number) {
    const { run } = this
    for (const t of run.contacts) {
      if (!t.near) continue
      const far = t.other?.rig.run
      const soft = Math.min(1, crush / Math.max(run.stress, far?.stress ?? 0))
      const slow = Math.min(1, crush / Math.max(run.drag, far?.drag ?? 0))
      t.firm *= soft
      t.stiffness *= soft
      t.damping *= slow
      t.shear = t.stiffness / 2
      t.rub = t.damping / 2
      if (t.tread) {
        const light = t.tread.heft / t.sharing
        t.shear = Math.min(t.shear, light * (0.2 / h) ** 2)
        t.rub = Math.min(t.rub, 2 * contactLoss * Math.sqrt(t.shear * light))
      }
    }
    const soft = Math.min(1, crush / run.stress)
    for (const t of run.struts) t.firm *= soft
  }

  /** The driver's software ramps its own request, as teams do in code, then
   * turns it into an angle and a speed for each module. */
  private steerModules(span: number) {
    const { state: s, run } = this
    const { ask } = s
    const { request } = run.input
    const { maxSpeed, maxOmega, angularAcceleration, maxForce } = this.limits
    const acceleration = Math.min(this.limits.acceleration, maxForce / this.mass)
    const pull = hypot(request.vx, request.vz)
    const cap = pull > maxSpeed ? maxSpeed / pull : 1
    let dx = request.vx * cap - ask.vx,
      dz = request.vz * cap - ask.vz
    const change = hypot(dx, dz)
    // A robot held by a wall gets far ahead of itself. Its gyro and cameras show
    // that it stands still, so it leaves from there when the driver pulls back.
    const ahead =
      ((s.velocity[0] - ask.vx) * dx + (s.velocity[2] - ask.vz) * dz) / Math.max(1e-9, change)
    if (ahead > spinning) {
      const back = Math.min(1, (ahead - spinning) / change)
      ask.vx += dx * back
      ask.vz += dz * back
      dx *= 1 - back
      dz *= 1 - back
    }
    const ramp = Math.min(1, (acceleration * span) / Math.max(1e-9, hypot(dx, dz)))
    ask.vx += dx * ramp
    ask.vz += dz * ramp
    ask.omega += clamp(
      clamp(request.omega, -maxOmega, maxOmega) - ask.omega,
      -angularAcceleration * span,
      angularAcceleration * span,
    )
    // Module setpoints come from the requested twist and the gyro heading.
    const nose = rotate(s.rotation, [1, 0, 0])
    const level = Math.max(1e-6, hypot(nose[0], nose[2]))
    const c = nose[0] / level,
      n = nose[2] / level
    const fore = c * ask.vx + n * ask.vz,
      side = c * ask.vz - n * ask.vx
    run.ahead = fore
    run.modules.forEach((m, k) => {
      const hub = this.hubs[k]
      const ux = fore - ask.omega * hub[2],
        uz = side + ask.omega * hub[0]
      const want = hypot(ux, uz)
      // Hold the last angle at rest, so that noise cannot spin the modules.
      if (want < slowest) {
        m.aim = m.angle
        m.goal = 0
        return
      }
      const aim = atan2(uz, ux)
      let error = atan2(sin(aim - m.angle), cos(aim - m.angle))
      let sign = 1
      // Reversing the wheel beats turning it more than a quarter.
      if (Math.abs(error) > Math.PI / 2) {
        error -= Math.sign(error) * Math.PI
        sign = -1
      }
      m.aim = m.angle + error
      m.goal = sign * want * cos(error)
    })
  }

  private placeTyres(time: number, span: number) {
    const { run, radius } = this
    const back = conjugate(run.axes)
    for (const t of run.tyres) {
      const m = run.modules[t.wheel]
      const hub = this.hubs[t.wheel]
      const axle: Vec3 = [-sin(m.angle), 0, cos(m.angle)]
      const n = rotate(back, t.normal)
      const flat = add(n, axle, -dot(n, axle))
      const size = length(...flat)
      t.near = false
      if (size < 1e-3) continue
      const at = add(hub, flat, -radius / size)
      const point = add(run.origin, rotate(run.axes, at))
      const { joint } = t
      const from = joint ? joint.carry(t.from) : add(t.from, t.drift, time)
      t.depth = dot(add(from, point, -1), t.normal)
      run.gaps[t.wheel] = Math.min(run.gaps[t.wheel], Math.max(0, -t.depth))
      if (t.depth < -0.002 - 10 * span) {
        m.creep.delete(t.key)
        continue
      }
      t.near = true
      const roll = normal3(cross(n, axle))
      const across = cross(roll, n)
      const { rows, now } = t
      const drift = t.drift === zero ? zero : rotate(back, t.drift)
      t.axes = [n, across, roll]
      t.axes.forEach((d, k) => {
        lay(rows, 6 * k, d, cross(at, d))
        now[k] = dot(drift, d)
        now[5 + k] = 0
      })
      for (let i = 0; i < 6; i++) t.depth += (rows[i] * run.motion[i] * span) / 2
      // The bearing passes drag to the hub, and the motor turns the frame back.
      lay(rows, 18, roll, cross(hub, roll))
      lay(rows, 24, zero, add(zero, cross(flat, roll), -radius / size))
      if (joint)
        t.levers = t.axes.map((d) => joint.lever(point, rotate(run.axes, d))) as [
          number,
          number,
          number,
        ]
      const creep = m.creep.get(t.key)
      now[3] = creep ? creep[0] : 0
      now[4] = creep ? creep[1] : 0
    }
  }

  /** Clear the loads of a substep. Every robot does this before any pushes. */
  rest() {
    this.run.load.set(this.run.steady)
  }
  /** Tyres, structure, other robots and motors. `first` follows a refresh. */
  strain(first: boolean, h: number) {
    const { run } = this
    // The battery sags under everything that ran in the last substep.
    const { openVolts, resistance } = this.battery
    const sagged =
      (openVolts + Math.sqrt(Math.max(0, openVolts ** 2 - 4 * resistance * run.watts))) / 2
    // The capacitors in every controller carry the bus through a few substeps.
    const s = this.state
    s.bus += 0.2 * (Math.min(12, sagged) - s.bus)
    const { bus } = s
    run.watts = 0
    this.turnWheels(first, h, bus)
    this.touch(first, h)
    this.squeeze(h)
    for (const w of this.small) {
      const push = this.draw(w.motor, w.speed, 25 * w.heft * (run.ahead - w.speed), bus)
      w.speed += ((push - w.ground) / w.heft) * h
    }
    this.joints(bus, h)
  }
  private draw(a: Actuator, speed: number, wanted: number, bus: number) {
    const amps = windingAmps(a, speed, wanted, bus)
    this.run.watts += Math.max(0, a.count * amps * (amps * a.ohms + a.back * speed))
    return shaftEffort(a, speed, amps)
  }

  private turnWheels(first: boolean, h: number, bus: number) {
    const { run } = this
    const { motion, load, stiffness, tyreDamping } = run
    const gain = (25 * this.mass) / 4
    for (let k = 0; k < run.modules.length; k++) {
      const m = run.modules[k]
      const asked = steerInertia * (60 * 60 * (m.aim - m.angle) - 2 * 60 * m.turn)
      const twist = this.draw(this.steer, m.turn, asked, bus)
      m.turn += (twist / steerInertia) * h
      m.angle += m.turn * h
      load[4] += twist // the module turns the chassis back, yaw being -Y
      const error = m.goal - m.speed
      const wanted = gain * error + m.trim
      // Learn a steady load such as a slope, up to what the tyre could hold. A
      // wheel far from its speed is starting, stopping or stuck. Forget then.
      const most = (this.grip * this.mass * gravity) / 4
      const learn = Math.abs(error) < driveZone ? (gain * error) / driveTrim : -m.trim / 0.1
      m.trim = clamp(m.trim + learn * h, -most, most)
      let amps = windingAmps(this.drive, m.speed, wanted, bus)
      const { ohms, back } = this.drive
      const supply = bus * this.battery.supplyLimit
      if (amps * (amps * ohms + back * m.speed) > supply) {
        const emf = Math.sign(amps) * back * m.speed
        amps = (Math.sign(amps) * (Math.sqrt(emf * emf + 4 * ohms * supply) - emf)) / (2 * ohms)
      }
      const volts = amps * ohms + back * m.speed
      const push = shaftEffort(this.drive, m.speed, amps)
      run.watts += Math.max(0, amps * volts)
      Object.assign(run.drives[k], { amps, volts })
      let ground = 0
      for (const t of run.tyres) {
        if (t.wheel !== k || !t.near) continue
        const { rows, now, joint, levers } = t
        const rate = joint ? joint.joint.motion[0] : 0
        let out = -now[0] - levers[0] * rate,
          slipB = -now[1] - levers[1] * rate,
          slipA = -now[2] - levers[2] * rate - m.speed
        for (let i = 0; i < 6; i++) {
          const v = motion[i]
          out += rows[i] * v
          slipB += rows[6 + i] * v
          slipA += rows[12 + i] * v
        }
        if (!first) t.depth -= out * h
        const press = t.depth < -0.002 ? 0 : Math.max(0, stiffness * t.depth - tyreDamping * out)
        if (!press) {
          now[3] = now[4] = 0
          continue
        }
        let a = now[3] + slipA * h,
          b = now[4] + slipB * h
        let fa = -(stiffness * a + tyreDamping * slipA) / 2,
          fb = -(stiffness * b + tyreDamping * slipB) / 2
        const force = Math.sqrt(fa * fa + fb * fb)
        const most = t.grip * press
        if (force > most) {
          const share = most / force
          fa *= share
          fb *= share
          a *= share
          b *= share
        }
        now[3] = a
        now[4] = b
        now[5] += press
        now[6] += fb
        now[7] += fa
        ground += fa
        if (joint) joint.joint.load[0] -= levers[0] * press + levers[1] * fb + levers[2] * fa
        for (let i = 0; i < 6; i++)
          load[i] += rows[i] * press + rows[6 + i] * fb + rows[18 + i] * fa + rows[24 + i] * push
      }
      run.drives[k].force = ground
      m.speed += ((push - ground) / wheelHeft) * h
    }
  }

  private touch(first: boolean, h: number) {
    const { run, machine } = this
    const { motion, load } = run
    const n = machine.size
    for (const w of this.small) w.ground = 0
    for (const t of run.contacts) {
      if (!t.near) continue
      const { rows, now, facing, tread } = t
      let out = -now[0],
        a = -now[1],
        b = -now[2]
      const reach = t.link ? n : 6
      for (let i = 0; i < reach; i++) {
        const v = motion[i]
        out += rows[i] * v
        a += rows[n + i] * v
        b += rows[2 * n + i] * v
      }
      if (facing) {
        const { size: m, rows: far } = facing
        for (let i = 0; i < m; i++) {
          const v = facing.motion[i]
          out -= far[i] * v
          a -= far[m + i] * v
          b -= far[2 * m + i] * v
        }
      }
      if (tread) a -= tread.speed
      if (!first) t.depth -= out * h
      // Two solids that started deep inside each other ease apart.
      const depth = Math.min(t.depth, 0.06)
      const hard = (t.firm - t.stiffness) * Math.max(0, depth - t.give)
      const press = depth < -0.002 ? 0 : Math.max(0, t.stiffness * depth + hard - t.damping * out)
      if (!press) {
        now[4] = now[5] = 0
        continue
      }
      let u = now[4] + a * h,
        v = now[5] + b * h
      let fu = -(t.shear * u + t.rub * a),
        fv = -(t.shear * v + t.rub * b)
      const size = Math.sqrt(fu * fu + fv * fv)
      const most = t.grip * press
      if (size > most) {
        const share = most / size
        fu *= share
        fv *= share
        u *= share
        v *= share
      }
      now[4] = u
      now[5] = v
      now[6] += press
      now[7] += fu
      now[8] += fv
      if (tread) tread.ground += fu
      for (let i = 0; i < reach; i++)
        load[i] += rows[i] * press + rows[n + i] * fu + rows[2 * n + i] * fv
      if (facing) {
        const { size: m, rows: far, load: back } = facing
        for (let i = 0; i < m; i++)
          back[i] -= far[i] * press + far[m + i] * fu + far[2 * m + i] * fv
      }
    }
  }

  private squeeze(h: number) {
    const { motion, load, struts } = this.run
    for (const t of struts) {
      const { row } = t
      let away = -t.speed
      for (let i = 0; i < row.length; i++) away += row[i] * motion[i]
      t.force = Math.max(0, t.force - t.firm * away * h)
      for (let i = 0; i < row.length; i++) load[i] += row[i] * t.force
    }
  }

  /** Joint controllers ask for an effort. The motors give what they can. */
  private joints(bus: number, h: number) {
    const { machine, state: s, run } = this
    const { goal, pace } = run.input
    machine.spring(s.q, run.motion, run.load, h)
    for (let k = 0; k < machine.driven.length; k++) {
      const motor = this.motors[k]
      const { stiffness, damping, reach } = this.loops[k]
      const speed = run.motion[6 + k]
      const error = goal[k] - s.q[k]
      const want =
        run.hold[k] + s.trim[k] + stiffness * error + damping * ((pace?.[k] ?? 0) - speed)
      const effort = motor ? this.draw(motor, speed, want, bus) : want
      // Learn only close to the setpoint, and never past what the motor has.
      const most = stiffness * reach
      if (Math.abs(error) < reach)
        s.trim[k] = clamp(s.trim[k] + (stiffness * error * h) / trimTime, -most, most)
      run.effort[k] = effort
      run.load[6 + k] += effort + machine.stop(k, s.q[k], speed)
    }
  }

  /** Move under the forces of this substep. */
  close(h: number) {
    const { state: s, run } = this
    const { motion, travel } = run
    const a = settle(run.prepared, run.load)
    for (let i = 0; i < a.length; i++) motion[i] += a[i] * h
    for (let i = 0; i < 6; i++) travel[i] += motion[i] * h
    for (let k = 0; k < s.q.length; k++) s.q[k] += motion[6 + k] * h
  }

  /** Carry the substeps since the refresh into the pose and the running totals. */
  settle(count: number) {
    const { state: s, run } = this
    const { motion, travel, axes } = run
    s.velocity = rotate(axes, [motion[0], motion[1], motion[2]])
    s.spin = rotate(axes, [motion[3], motion[4], motion[5]])
    s.speed = Array.from(motion.subarray(6))
    s.position = add(s.position, rotate(axes, [travel[0], travel[1], travel[2]]))
    s.rotation = turned(s.rotation, rotate(axes, [travel[3], travel[4], travel[5]]), 1)
    for (const t of run.contacts) {
      if (!t.near) continue
      const [u, v] = t.sides
      const { now } = t
      t.creep = now[4] || now[5] ? add(add(zero, u, now[4]), v, now[5]) : zero
      if (!now[6]) continue
      const force = add(add(add(zero, t.normal, now[6]), u, now[7]), v, now[8])
      t.total = add(t.total, force, 1 / count)
      run.structure += now[6] / count
    }
    for (const t of run.tyres) {
      if (!t.near) continue
      const { now, axes: own } = t
      const m = run.modules[t.wheel]
      if (now[3] || now[4]) m.creep.set(t.key, [now[3], now[4]])
      else m.creep.delete(t.key)
      if (!now[5]) continue
      const force = add(add(add(zero, own[0], now[5]), own[1], now[6]), own[2], now[7])
      t.total = add(t.total, rotate(axes, force), 1 / count)
      run.wheels[t.wheel] += now[5] / count
    }
  }

  /** Least height, up to `most`, at which nothing of this robot is inside the
   * field. Someone setting it down would put it there. */
  clearHeight(walls: readonly FieldSolid[], most = 0.7) {
    const { position, rotation } = this.state
    const [x, , z] = position
    const blocked = (y: number) => {
      this.state.position = [x, y, z]
      const { links, hubs, boxes } = this.solids(this.machine.frame(this.state.q))
      const deep = (hit?: { distance: number }) => !!hit && hit.distance < -0.0015
      return walls.some(
        ({ wall }) =>
          hubs.some(
            (hub) =>
              !apart([...hub, ...hub], 0, wall.bounds, 0, this.radius) &&
              deep(gap(this.tyre, { position: hub, rotation: identity }, wall, wall.now)),
          ) ||
          this.parts.some(
            (part, p) =>
              !part.link &&
              !apart(boxes, 6 * p, wall.bounds, 0, 0) &&
              deep(gap(part, links[0], wall, wall.now)),
          ),
      )
    }
    let low = 0,
      high = 0
    while (blocked(high)) {
      low = high
      high += 0.02
      // Nothing above is clear either. It started against a wall.
      if (high > most) {
        this.state = { ...this.state, position, rotation }
        return position[1]
      }
    }
    while (high - low > 0.0002) {
      const middle = (low + high) / 2
      if (blocked(middle)) low = middle
      else high = middle
    }
    this.state = { ...this.state, position, rotation }
    return high
  }
  /** Carry on from a saved state. */
  restore(state: RigState) {
    this.state = structuredClone(state)
  }
  get stance(): Stance {
    const { velocity, spin, rotation } = this.state
    const { pitch, roll } = chassisAt(this.state)
    const across = rotate(rotation, [0, 0, 1]),
      ahead = rotate(rotation, [1, 0, 0])
    const normal = this.wheels.reduce((a, b) => a + b, 0)
    const wheels = this.hubs.map(([x, , z], k) => {
      const load = this.wheels[k]
      return { x, z, normal: load, contact: load > 0, gap: this.gaps[k] }
    })
    const down = wheels.filter((w) => w.contact).length
    const over = rotate(rotation, [0, 1, 0])[1] < 0.6
    const phase = over
      ? this.structure > 0
        ? 'tipped'
        : 'falling'
      : down === 4
        ? 'grounded'
        : down || this.structure > 0
          ? 'rocking'
          : 'airborne'
    return {
      phase,
      pitch,
      roll,
      pitchRate: dot(spin, across),
      rollRate: dot(spin, ahead),
      velocity,
      normal: normal + this.structure,
      bodyNormal: this.structure,
      drive: Math.min(1, normal / (this.mass * gravity)),
      wheels,
    }
  }

  /** A blow that another solver worked out for this very tick, N s. A squeezed piece
   * has no motor. However hard it is pressed, it cannot send the link off faster
   * than the two met. The chassis also loses the travel within that tick. */
  kick(link: number, at: Vec3, impulse: Vec3, piece: Vec3, dt: number) {
    const { machine, state: s, run } = this
    const back = this.back
    const load = new Float64Array(machine.size)
    const point = rotate(back, add(at, s.position, -1))
    const size = length(...impulse)
    if (!(size > 0)) return
    const along = add(zero, rotate(back, impulse), 1 / size)
    machine.row(run.frame, link, point, along, load)
    const gain = settle(run.prepared, load.slice())
    // What backs the piece may be standing still or moving along with it.
    let give = 0,
      away = Math.min(0, -dot(piece, impulse) / size)
    const motion = [...rotate(back, s.velocity), ...rotate(back, s.spin), ...s.speed]
    for (let i = 0; i < load.length; i++) {
      give += load[i] * gain[i]
      away += load[i] * motion[i]
    }
    const most = (Math.max(0.3, -away) - away) / give
    const blow = clamp(most, 0, size)
    for (let i = 0; i < gain.length; i++) gain[i] *= blow
    const move = rotate(s.rotation, [gain[0], gain[1], gain[2]])
    const swing = rotate(s.rotation, [gain[3], gain[4], gain[5]])
    s.velocity = add(s.velocity, move)
    s.spin = add(s.spin, swing)
    s.speed = s.speed.map((v, k) => v + gain[6 + k])
    s.position = add(s.position, [move[0], 0, move[2]], dt)
    s.rotation = normalize(multiply(turn([0, 1, 0], swing[1] * dt), s.rotation))
  }

  /** World pose of every link. */
  get links(): Pose[] {
    const { position, rotation, q } = this.state
    const { poses } = this.machine.frame(q)
    return this.machine.links.map((_, i) => compose({ position, rotation }, poses[i]))
  }
  /** How far each sprung mount is off its rest pose, in its joint's axes. */
  get bends(): LinkBend[] {
    const { q, speed } = this.state
    return this.machine.mounts.map(({ spec, first }) => {
      const [x, y, z, a, b, c, ...rest] = [...q.slice(first, first + 6), ...speed.slice(first)]
      const spun = multiply(multiply(turn([1, 0, 0], a), turn([0, 1, 0], b)), turn([0, 0, 1], c))
      return {
        link: spec.link,
        displacement: [x, y, z],
        rotation: turnBetween(identity, spun),
        velocity: [rest[0], rest[1], rest[2]],
        spin: [rest[3], rest[4], rest[5]],
      }
    })
  }
  /** Mass and mass centre of the robot and what it holds, in chassis axes. */
  get loaded() {
    const { weight } = this.run.prepared
    // A unit pull along each axis turns the robot by its mass centre's lever.
    const mass = weight[0]
    const center: Vec3 = [-weight[14] / mass, weight[11] / mass, weight[12] / mass]
    return { mass, center }
  }

  /** Turn this tick's contacts into the reports that games and sounds read. */
  report(index: number, dt: number) {
    const add2 = (rig: Rig, link: string, other: Party, t: Contact, sign: 1 | -1) => {
      const impulse = add(zero, t.total, sign * dt)
      const size = length(...impulse)
      const normal = add(zero, t.normal, sign)
      const found = rig.hits.find(
        (c) =>
          c.link === link &&
          c.other.type === other.type &&
          (c.other as { id: unknown }).id === (other as { id: unknown }).id &&
          (c.other as { link?: string }).link === (other as { link?: string }).link,
      )
      if (found) {
        found.loads!.push({ at: t.from, impulse })
        found.impulse! += size
        if (dot(impulse, impulse) > dot(found.normal, impulse) ** 2) found.normal = normal
        return
      }
      rig.hits.push({
        link,
        other,
        at: t.from,
        normal,
        speed: 0,
        impulse: size,
        loads: [{ at: t.from, impulse }],
      })
    }
    for (const t of this.run.contacts) {
      if (t.total === zero) continue
      const link = this.machine.links[t.link]
      if (t.party) add2(this, link, t.party, t, 1)
      if (t.other) {
        const { id, rig, link: far } = t.other
        const theirs = rig.machine.links[far]
        add2(this, link, { type: 'robot', id, link: theirs }, t, 1)
        add2(rig, theirs, { type: 'robot', id: index, link }, t, -1)
      }
    }
  }

  /** Keep what the next tick and the field need to know. */
  end() {
    const { machine, run } = this
    for (const { meeting } of run.contacts) meeting.deep = 0
    for (const { meeting, near, depth, slack } of run.contacts)
      if (near) meeting.deep = Math.max(meeting.deep, depth + slack)
    this.wheels = run.wheels
    this.gaps = run.gaps
    this.drives = run.modules.map(({ angle, speed }, k) => ({ angle, speed, ...run.drives[k] }))
    this.structure = run.structure
    this.efforts = run.effort
    this.surfaces = [
      ...run.tyres.map((t) => ({ ...t, link: 'base' })),
      ...run.contacts.map((t) => ({ ...t, link: machine.links[t.link] })),
    ]
      .filter((t) => t.total !== zero && t.party)
      .map((t) => ({
        party: t.party!,
        link: t.link,
        at: t.from,
        force: add(zero, t.total, -1),
      }))
    this.state = {
      ...this.state,
      late: run.late,
      watts: run.watts,
      ask: { ...this.state.ask },
      treads: this.small.map((w): [number, number] => [w.part, w.speed]),
      modules: run.modules.map(({ angle, turn, speed, trim, creep }) => ({
        angle,
        turn,
        speed,
        trim,
        creep: [...creep],
      })),
      met: run.meetings,
      creep: run.contacts
        .filter((t) => t.creep !== zero)
        .map((t): [string, Vec3] => [t.key, t.creep]),
    }
  }
}

/** Advance every robot together, so that each push is felt by both at once. */
export function stepRigs(
  rigs: readonly Rig[],
  inputs: readonly RigInput[],
  dt: number,
  /** Jointed field parts, already given this tick's loads from pieces. */
  joints: readonly Jointed[] = [],
) {
  if (rigs.length !== inputs.length) throw new Error('Expected one input per robot')
  rigs.forEach((r, i) => r.begin(dt, inputs[i]))
  rigs.forEach((r, i) => {
    for (let j = i; j < rigs.length; j++) r.face(rigs[j], j, dt)
  })
  const count = Math.max(1, Math.ceil(dt * rate))
  const h = dt / count
  for (let i = 0; i < count; i += refresh) {
    const steps = Math.min(refresh, count - i)
    const span = steps * h
    for (const r of rigs) r.open(i * h, span, h)
    for (const r of rigs) r.approach(i * h, span)
    for (const r of rigs) r.meet(span, h)
    for (const r of rigs) r.ease(h)
    for (let j = 0; j < steps; j++) {
      for (const r of rigs) r.rest()
      for (const r of rigs) r.strain(j === 0, h)
      for (const r of rigs) r.close(h)
      for (const joint of joints) joint.close(h)
    }
    for (const r of rigs) r.settle(count)
  }
  for (const r of rigs) r.end()
  // Report each contact to both robots.
  rigs.forEach((r, i) => r.report(i, dt))
}

/** An attitude after turning at this rate for a moment. */
function turned(from: Quat, spin: Vec3, seconds: number): Quat {
  const [x, y, z] = add(zero, spin, seconds / 2)
  return normalize(multiply([x, y, z, 1], from))
}
/** Whether this direction is square to one side of a box. */
function flat(part: Pick<Part, 'box' | 'pose'>, now: Pose, normal: Vec3) {
  if (!part.box) return false
  const own = rotate(conjugate(compose(now, part.pose).rotation), normal)
  return Math.max(...own.map(Math.abs)) > 0.9999
}
/** How thick a solid is along a direction. */
function thickness({ half, pose }: Pick<Part, 'half' | 'pose'>, now: Pose, way: Vec3) {
  const own = rotate(conjugate(compose(now, pose).rotation), way)
  return 2 * own.reduce((sum, v, k) => sum + Math.abs(v) * half[k], 0)
}
/** A thin bar that a blow has pushed more than halfway through another one would
 * come out on the far side, and two robots would hang on each other like hooks.
 * Push it back to the side that it came from. */
function crossed(
  known: Meeting | undefined,
  hit: NonNullable<ReturnType<typeof gap>>,
  part: Part,
  now: Pose,
  wall: Wall,
) {
  if (!known || hit.distance >= 0 || dot(known.normal, hit.normal) > -0.5) return hit
  const normal = add(zero, hit.normal, -1)
  const behind = thickness(wall, wall.now, normal)
  return {
    normal,
    at: add(hit.at, normal, behind),
    distance: -hit.distance - behind - thickness(part, now, normal),
  }
}
const margin = 0.012 // m around each robot in which it looks for contacts
const fastest = 10 // m/s. Nothing on a robot closes any faster.
const hasty = 1.5 // m/s that a blow can add before contacts are looked at again
const parting = 0.15 // m/s at which crushed solids may be eased apart
function meet(
  known: Meeting | undefined,
  { normal }: { normal: Vec3 },
  points: readonly { at: Vec3; from: Vec3 }[],
  dt: number,
): Meeting {
  const deep = Math.max(0, ...points.map(({ at, from }) => dot(add(from, at, -1), normal)))
  let slack = deep
  if (known && dot(known.normal, normal) > 0.7)
    // So does a corner that turns up deeper than the last tick left the two.
    slack = Math.max(0, known.slack - parting * dt) + Math.max(0, deep - known.deep - settled)
  return { normal, slack: Math.min(slack, deep), deep }
}
const normal3 = (v: Vec3): Vec3 => add(zero, v, 1 / length(...v))
function lay(rows: Float64Array, start: number, a: Vec3, b: Vec3) {
  for (let k = 0; k < 3; k++) {
    rows[start + k] = a[k]
    rows[start + 3 + k] = b[k]
  }
}
/** Working values of a contact that has not borne any load yet. */
function idle(normal: Vec3, cells: number) {
  const [x, y, z] = normal
  const side = normal3(Math.abs(y) < 0.7 ? [z, 0, -x] : [0, -z, y])
  return {
    total: zero,
    mass: 0,
    ends: [] as readonly Vec3[],
    stiffness: 0,
    firm: 0,
    damping: 0,
    shear: 0,
    rub: 0,
    sides: [side, cross(normal, side)] as [Vec3, Vec3],
    rows: new Float64Array(cells),
    near: false,
    depth: 0,
    now: new Float64Array(9),
  }
}
/** Whether two boxes, each a low and a high corner, are further apart than `room`. */
function apart(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number, room: number) {
  return (
    a[i] - b[j + 3] > room ||
    a[i + 1] - b[j + 4] > room ||
    a[i + 2] - b[j + 5] > room ||
    b[j] - a[i + 3] > room ||
    b[j + 1] - a[i + 4] > room ||
    b[j + 2] - a[i + 5] > room
  )
}
