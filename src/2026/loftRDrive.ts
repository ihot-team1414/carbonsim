// The Bench version retains its own pivot, guides and firing programs.
// Geometry in metres and drive limits at the input after estimated losses.
import type { Alliance } from '../../shared/game'
import type { Body } from '../../shared/physics'
import { motors } from '../../shared/physics/powertrain'
import type { RigidRobot, RigidWorld, Vec3 } from '../../shared/physics/rigid'
import type { LinkCollider, RobotSpec, Roller, RollerDrive } from '../../shared/robot'
import { bank, loft, LoftFeeder } from './loft'
import { transmission } from './pair'
import { deckDrives } from './robot'

// Steel tubes 20/16 and 22/18 with 12 covered foam wheels on each.
// Inertia includes tube, tires, output pulley and journals, in kg m².
const entry = {
  offset: 9,
  ...transmission.entry,
  gap: 120,
  shaft: 0.01,
  inertia: 0.0005371009507343225,
}
const exit = {
  offset: 106,
  ...transmission.exit,
  gap: 119,
  shaft: 0.011,
  inertia: 0.0009431061087303255,
}
const center = (s: typeof entry, sign: number): Vec3 => [
  -s.offset * 0.001,
  Math.sign(sign) * (s.radius * 0.001 + s.gap * 0.0005),
  0,
]

// Two hood motors per side. Opposite sides drive the two shafts in a pair.
// Enclose each body, bevel, coupling and 90-tooth 3 mm belt in a hard guard.
function guards() {
  const result: LinkCollider[] = []
  for (const side of [-1, 1])
    for (const input of [true, false]) {
      const sign = input ? side : -side
      const x = input ? -9 : -106
      const y = input ? 98.1 : 104.5
      const pinion = input ? -58.468980368271865 : -44.32219581838656
      const small = (3 * 24) / (2 * Math.PI),
        large = (3 * (input ? 48 : 32)) / (2 * Math.PI)
      function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
        result.push({
          link: 'hood',
          at: [(x0 + x1) / 2000, (sign * (y0 + y1)) / 2000, (side * (z0 + z1)) / 2000],
          surface: 'aluminum',
          shape: { type: 'box', half: [(x1 - x0) / 2000, (y1 - y0) / 2000, (z1 - z0) / 2000] },
        })
      }
      box(20, 130, 3, 67, 351, 415)
      box(pinion - 20, pinion + 20, 15, 55, 366, 410)
      box(pinion + 20, 20, 28, 42, 376, 390)
      box(
        Math.min(pinion - small, x - large) - 4,
        Math.max(pinion + small, x + large) + 4,
        35 - small - 4,
        y + large + 4,
        350.5,
        362.5,
      )
    }
  return result
}

function build(): RobotSpec {
  const spec = structuredClone(loft)
  spec.id = 'loft-r-drive'
  spec.name = 'Loft R Drive'
  // Loaded pivot assembly, with 147 × 262 × 8 mm side plates.
  const hood = spec.balance!.moving!.find((p) => p.link === 'hood')!
  hood.mass = 10.446502720860783
  hood.at = [-0.030915530008182642, 0, 0]
  spec.mass = 53.9 + hood.mass
  const joint = spec.joints.find((j) => j.id === 'hood')!
  joint.origin = [-0.156, joint.origin[1], 0]
  spec.rollers = spec.rollers.filter((r) => !r.id.startsWith('mid1'))
  spec.colliders = spec.colliders.filter(
    (c) => c.link !== 'hood' || c.shape.type !== 'cylinder' || c.at[0] !== -bank.guide.offset,
  )
  for (const c of spec.colliders) {
    if (c.link !== 'hood') continue
    if (c.shape.type === 'box') c.shape.half = [0.0735, 0.131, 0.004]
    if (c.shape.type === 'cylinder') {
      const s = c.at[0] === 0 ? entry : exit
      c.at = center(s, c.at[1])
      c.shape = { ...c.shape, radius: s.shaft }
    }
  }
  spec.colliders = [...spec.colliders, ...guards()]
  const trains: RollerDrive[] = []
  function connect(
    motor: 'krakenX60' | 'krakenX44' | 'neo',
    gears: number,
    rotor: number,
    pull: number,
    brake: number,
    shafts: Roller[],
    moment: (r: Roller) => number,
  ) {
    const lever = shafts[0].radius / gears
    const curve = motors[motor]
    trains.push({
      inertia: rotor,
      freeSpeed: (curve.rpm * Math.PI) / 30,
      stall: curve.stall * 0.88,
      limit: pull * lever,
      brake: brake * lever,
      shafts: shafts.map((r) => {
        delete r.pull
        return { roller: r.id, ratio: r.inward / gears, inertia: moment(r) }
      }),
    })
  }
  for (const r of spec.rollers) {
    if (r.link === 'hood') {
      const s = r.id.startsWith('feed') ? entry : exit
      const target = s === entry ? 3.2 : 9.97 + 0.4 * Math.sign(r.at[1])
      r.at = center(s, r.at[1])
      r.radius = s.radius * 0.001
      r.speed = (((motors.krakenX60.rpm * Math.PI) / 30) * r.radius) / s.gears
      const duty = target / r.speed
      const strokes: Record<string, number> = { ...r.strokes, 'fuel out': -duty }
      for (const key of spec.manualStrokes!) strokes[key] = duty
      r.strokes = strokes
      connect('krakenX60', s.gears, 0.00004, 22, 5, [r], () => s.inertia)
    } else if (r.id === 'kicker' || r.id.startsWith('deck')) {
      const kicker = r.id === 'kicker'
      if (!kicker) r.width = 0.042
      const strokes = { ...r.strokes }
      for (const key of spec.manualStrokes!)
        if (key.startsWith('Feed ')) strokes[key] *= kicker ? 0.62 : 0.56
      r.strokes = strokes
    }
  }
  const kicker = spec.rollers.find((r) => r.id === 'kicker')!
  connect('krakenX44', 27 / 4, 0.00002, 24, 7.5, [kicker], () => 0.0007294878920803222)
  // Each deck lane shares one motor. The front roller belongs to lane 1.
  const sleeves = new Map([
    [3, 0.00002064011178914719],
    [4, 0.000026186815718862916],
    [13, 0.00007610715108630449],
  ])
  for (const ids of deckDrives) {
    const group = spec.rollers.filter((r) => ids.includes(r.id))
    connect('neo', 29 / 7, 0.00003, 5.04 * group.length, 2.25 * group.length, group, (r) =>
      sleeves.get(r.wheels.length)!,
    )
  }
  spec.rollerDrives = trains
  return spec
}
export const loftRDrive = build()

// Pause the deck and kicker on a loaded bearing. Preserve the original
// trigger, spin ramp, phase clock, pressure-armed beam and jam recovery.
export class LoftRDriveFeeder extends LoftFeeder {
  private resume = 0
  constructor(
    side: Alliance,
    bot: RigidRobot,
    private readonly clock: RigidWorld,
  ) {
    super(side, bot, clock)
  }
  override step(body: Readonly<Body>, fire: boolean, dt = this.clock.dt) {
    const { bot, clock } = this
    const normal = bot.gripping
    if (
      bot.spec.rollers.some(
        (r, i) => r.link === 'hood' && normal.reduce((n, b) => n + b.rollers[i], 0) > 8,
      )
    )
      this.resume = clock.time + 0.065
    const command = super.step(body, fire, dt)
    if (clock.time < this.resume && command.program !== 'Spin up') {
      command.program = 'Spin up'
      bot.runRollers(command.program, command.output)
    }
    return command
  }
}
