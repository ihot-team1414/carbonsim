// The original six-shaft Bench prototype. Retain its geometry for saved input logs.
import type { Alliance } from '../../shared/game'
import type { Body } from '../../shared/physics'
import {
  turn,
  type PieceState,
  type RigidRobot,
  type RigidWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import { relative } from '../../shared/physics/rigid/math'
import type { LinkCollider, RobotSpec, Roller } from '../../shared/robot'
import { radius } from './fuel'
import { Indexer, inZone } from './indexer'
import {
  deckDrives,
  folded,
  freeSpeed,
  hopper,
  increment,
  reach,
  robot as peregrine,
} from './robot'

const rad = Math.PI / 180
export const bank = {
  angle: 77 * rad,
  speed: 8.68,
  // Axial offset along hood -X, wheel radius, unloaded face gap, wheel
  // count per shaft, N/m per wheel, and nominal mean surface speed in m/s.
  entry: { offset: 0, radius: 0.029, gap: 0.112, count: 12, spring: 4200, speed: 1.35 },
  guide: { offset: 0.056, radius: 0.023, gap: 0.121, count: 12, spring: 4200, speed: 0.95 },
  exit: { offset: 0.117, radius: 0.038, gap: 0.125, count: 12, spring: 7600 },
}
type Stage = typeof bank.exit
const spin = 'Spin up'
const phases = [1, 3, 2, 6, 4, 12, 8, 9] // one or two overlapping deck drives
const feed = (mask: number) =>
  'Feed ' + deckDrives.flatMap((_, i) => (mask & (1 << i) ? [i + 1] : [])).join('+')
const span = 0.624
const side = 0.321

function build(): RobotSpec {
  const robot = structuredClone(peregrine)
  const colliders: LinkCollider[] = robot.colliders.map((c) => {
    if (c.link !== 'hood') return c
    if (c.shape.type === 'cylinder') {
      return { ...c, at: center(bank.exit, c.at[1]), shape: { ...c.shape, halfHeight: side } }
    }
    const half = bank.exit.offset / 2
    return {
      ...c,
      at: [-half, 0, Math.sign(c.at[2]) * side],
      shape: { type: 'box', half: [half + 0.015, 0.111, 0.003] },
    }
  })
  const motors = new Map<string, number>()
  function center(stage: Stage, sign: number): Vec3 {
    return [-stage.offset, Math.sign(sign) * (stage.gap / 2 + stage.radius), 0]
  }
  function shaft(r: Roller, stage: Stage, prefix: string, speed: number): Roller {
    const id = prefix + r.id
    const n = stage.count
    motors.set(id, speed / freeSpeed)
    return {
      ...r,
      id,
      at: center(stage, r.at[1]),
      radius: stage.radius,
      wheels: Array.from({ length: n }, (_, i) => ((i - (n - 1) / 2) * span) / n),
      width: (span / n) * 0.99,
      stiffness: stage.spring,
      friction: 1.2,
    }
  }
  const rollers: Roller[] = robot.rollers.map((r) =>
    r.link === 'hood' ? shaft(r, bank.exit, '', bank.speed + Math.sign(r.at[1]) * increment) : r,
  )
  const launch = rollers.filter((r) => r.link === 'hood')
  const axles = colliders.filter((c) => c.link === 'hood' && c.shape.type === 'cylinder')
  for (const [prefix, stage] of [
    ['feed', bank.entry],
    ['mid1', bank.guide],
  ] as const) {
    for (const r of launch) rollers.push(shaft(r, stage, prefix, stage.speed))
    for (const c of axles) colliders.push({ ...c, at: center(stage, c.at[1]) })
  }
  // One full-width front drive in place of its four sleeves, retaining
  // the original thirteen rings and real axle. It follows deck group 1.
  const index = rollers.findIndex((r) => r.id === 'deck7')
  const sleeves = rollers.slice(index, index + deckDrives.length)
  const {
    at: [x, y],
  } = sleeves[0]
  rollers.splice(index, sleeves.length, {
    ...sleeves[0],
    at: [x, y, 0],
    pull: 90,
    wheels: sleeves.flatMap((r) => r.wheels.map((z) => r.at[2] + z)),
  })
  // A fixed return behind the kicker closes the path below the rear wheel.
  colliders.push({
    link: 'base',
    at: [-0.238, 0.3, 0],
    shape: { type: 'box', half: [0.034, 0.004, 0.334] },
    surface: 'uhmw',
    rotation: turn([0, 0, 1], -57 * rad),
  })

  // Every program explicitly brakes idle shafts. The bench otherwise
  // supplies full output on a shaft with no entry for the current stroke.
  const powered = rollers.map((r) => {
    const duty = motors.get(r.id) ?? 0
    const drive = deckDrives.findIndex((ids) => ids.includes(r.id))
    const strokes: Record<string, number> = { ...r.strokes, [spin]: duty }
    if (r.link === 'hood') strokes['fuel out'] = -duty
    for (const mask of phases) {
      const active = r.id === 'kicker' || (drive >= 0 && Boolean(mask & (1 << drive)))
      strokes[feed(mask)] = active ? 1 : duty
    }
    return { ...r, strokes }
  })
  const vertical = Math.PI / 2
  return {
    ...robot,
    id: 'loft',
    name: 'Loft',
    appearance: 'competition',
    mass: 58.2,
    balance: {
      ...robot.balance!,
      moving: robot.balance!.moving!.map((m) =>
        m.link === 'hood' ? { ...m, mass: 4.3, at: [-0.064, 0.01, 0] } : m,
      ),
    },
    joints: robot.joints.map((j) =>
      j.id === 'hood' ? { ...j, origin: [j.origin[0], 0.407, 0], min: 75 * rad, max: vertical } : j,
    ),
    colliders,
    rollers: powered,
    manualStrokes: [spin, ...phases.map(feed)],
    poses: {
      stow: [0, vertical, ...folded],
      pickup: [reach, vertical, ...folded],
      loft: [0, bank.angle, ...folded],
      hook: [0, vertical, ...robot.poses.hook.slice(2)],
    },
    rear: ['loft'],
    handles: { fuel: ['pickup', 'loft'] },
  }
}
export const loft = build()

// Same spin-up, deck stagger and 150 ms recovery as the stock mechanism.
// Only chassis pose, joint angles and local pressure/exit sensors affect
// commands. Scoring and trajectory measurements live outside this controller.
export class LoftFeeder {
  private trigger = 0
  private elapsed = 0
  private sinceExit = 0
  private readonly exitShafts: number[]
  private readonly loaded = new Set<number>()
  private readonly approaching = new Set<number>()
  exits: number[] = []

  constructor(
    readonly side: Alliance,
    readonly bot: RigidRobot,
    private readonly world: RigidWorld,
  ) {
    this.exitShafts = bot.spec.rollers.flatMap((r, i) =>
      r.id === 'upper' || r.id === 'lower' ? [i] : [],
    )
  }

  preload(n: number, seed: number) {
    new Indexer(this.side, this.bot, this.world).preload(n, seed)
  }

  step(body: Readonly<Body>, fire: boolean, dt = this.world.dt) {
    const { bot } = this
    bot.aim('loft')
    this.trigger = fire && inZone(this.side, body) ? this.trigger + dt : 0
    const output = Math.min(1, this.trigger / 0.15)
    const feeding = this.trigger >= 0.16 && Math.abs(bot.joints[1] - bank.angle) < 0.005
    this.sinceExit = feeding ? this.sinceExit + dt : 0
    if (this.sinceExit >= 2 / 3 + 0.15) this.sinceExit = 0
    let mask = 0
    if (feeding && this.sinceExit < 2 / 3) {
      for (let i = 0; i < deckDrives.length; i++) {
        const t = this.elapsed - i * 0.2 + 1e-9
        if (t >= 0 && t % 0.8 < 1 / 3) mask |= 1 << i
      }
    }
    const program = mask ? feed(mask) : spin
    bot.runRollers(program, output)
    this.elapsed = feeding ? this.elapsed + dt : 0
    return { program, output }
  }

  sample(balls: readonly Readonly<PieceState>[]) {
    // Beam 50 mm beyond the last axle. A piece passing over the hopper
    // cannot arm it without a solved final-shaft load first.
    this.exits = []
    for (const { piece, rollers } of this.bot.gripping)
      if (this.exitShafts.some((i) => rollers[i] > 0)) this.loaded.add(piece)
    const hood = this.bot.link('hood')
    for (const b of balls) {
      if (b.kind !== 'fuel') continue
      const [x, y, z] = relative(hood, b).position
      const out = -x >= bank.exit.offset + 0.05
      const inside = Math.abs(y) < radius && Math.abs(z) <= hopper.halfWidth && x <= 0
      // Require the previous center to be on the inlet side of the beam.
      // A rebound can load the same shafts again from above.
      if (out && inside && this.loaded.has(b.id) && this.approaching.has(b.id)) {
        this.exits.push(b.id)
        this.sinceExit = 0
      }
      if (!inside || out) this.loaded.delete(b.id)
      if (inside && !out) this.approaching.add(b.id)
      else this.approaching.delete(b.id)
    }
  }
}
