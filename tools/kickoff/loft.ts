// Fire a real, loose hopper into the 2026 Hub. The controller never reads
// these measurements. Only the season's own outlet counters award points.
import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { makeSimulation, type Alliance } from '../../shared/game'
import { cos, sin, loadPhysics, type PieceState, type Vec3 } from '../../shared/physics/rigid'
import { mix } from '../../shared/physics/rigid/math'
import { rate as benchRate, type Run } from '../../shared/trial'
import { AirbornePairs, type Encounter } from '../../shared/trial/trajectories'
import { minHeightM, minImpulseNs } from '../../shared/trial/flights'
import { field } from '../../src/2026/field'
import { pieces } from '../../src/2026/fuel'
import { clearOfHub, Counters } from '../../src/2026/hub'
import { Indexer } from '../../src/2026/indexer'
import { loft, LoftFeeder } from '../../src/2026/loft'
import { loftRDrive, LoftRDriveFeeder } from '../../src/2026/loftRDrive'
import { across, along, center, homeYaw, hub, rim, sign } from '../../src/2026/measurements'
import { robot, shotYaw } from '../../src/2026/robot'
import { seasonPieces } from '../../src/bench/pieces'
import type { Setup } from '../../src/bench/setup'

// Sacramento Q21, 751, frames 290 to 333. The other three tracks start
// below the free part of this shooter's path. Do not extrapolate to them.
// See docs/kickoff/observations/2026-flight.md for measurement limits.
export const film = {
  speed: 8.1,
  angle: 77,
  apexTime: 0.78,
  apex: 3.76,
  rimTime: 1.43,
  travel: 2.52,
  down: 74,
}
export const allowance = {
  speed: 0.4,
  angle: 2,
  apexTime: 0.07,
  apex: 0.1,
  rimTime: 0.07,
  travel: 0.12,
  down: 3,
}
export const startHeight = 0.72
const elevation = ([x, y, z]: Vec3) => (Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI
type State = { t: number; p: Vec3; v: Vec3; w: Vec3 }
const read = (ball: Readonly<PieceState>, t: number): State => ({
  t,
  p: ball.position,
  v: ball.velocity,
  w: ball.spin,
})
const interpolate = (a: State, b: State, f: number): State => ({
  t: a.t + f * (b.t - a.t),
  p: mix(a.p, b.p, f),
  v: mix(a.v, b.v, f),
  w: mix(a.w, b.w, f),
})
const atHeight = (a: State, b: State, y: number) =>
  interpolate(a, b, (y - a.p[1]) / (b.p[1] - a.p[1]))

export function compare(start: State, apex: State, end: State) {
  const measured = {
    speed: Math.hypot(...start.v),
    angle: elevation(start.v),
    apexTime: apex.t - start.t,
    apex: apex.p[1],
    rimTime: end.t - start.t,
    travel: Math.hypot(end.p[0] - start.p[0], end.p[2] - start.p[2]),
    down: -elevation(end.v),
  }
  const match = (Object.keys(film) as (keyof typeof film)[]).every(
    (k) => Math.abs(measured[k] - film[k]) <= allowance[k],
  )
  return { measured, match }
}

type Shot = {
  id: number
  release: State
  distance: number
  drive: number
  peak: number
  pinch: number
  pinchSteps: number
  start?: State
  apex?: State
  end?: State
  contact?: { other: string; t: number }
  comparison?: ReturnType<typeof compare>
  outlet?: number
}

export type Volley = {
  seed: number
  rate?: number
  control?: number
  stock?: boolean
  loftRDrive?: boolean
  sweptTreads?: boolean
  side?: Alliance
  range?: number
  azimuth?: number
  yaw?: number
  radial?: number
  count?: number
  limits?: boolean
  seconds?: number
}

export function fire(q: Volley, record = false) {
  const {
    seed,
    stock = false,
    sweptTreads = !!q.loftRDrive,
    rate = 60,
    control = q.loftRDrive ? 60 : rate,
    side = 'blue',
    range = 2.7,
    azimuth = 0.36,
    yaw = 0,
    radial = 0,
    count = 8,
    limits = false,
    seconds = 7.5,
  } = q
  if (stock && q.loftRDrive) throw Error('Choose either Peregrine or Loft R Drive')
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw Error('Expected an unsigned 32-bit seed')
  if (!Number.isInteger(rate) || rate < 60 || rate > 4800)
    throw Error('Expected integer Hz between 60 and 4800')
  if (!Number.isInteger(control) || control < 60 || rate % control || (stock && control !== rate))
    throw Error('Control Hz must divide physics Hz. Use the native rate on Peregrine.')
  if (side !== 'red' && side !== 'blue') throw Error('Choose blue or red')
  if (
    ![range, azimuth, yaw, radial, seconds].every(Number.isFinite) ||
    !(range >= 1.3 && range <= 3.5) ||
    !(seconds >= 0.5 && seconds <= 15) ||
    Math.abs(radial) > 0.5
  )
    throw Error('Invalid volley geometry or timing')
  if (!Number.isInteger(count) || count < 1 || count > 16) throw Error('Use 1 to 16 loose balls')
  if (record && (stock || rate !== benchRate)) throw Error('Bench export requires Loft at 120 Hz')
  const supply = limits ? { fuel: { ...pieces.fuel, tolerance: pieces.fuel.limits } } : pieces
  // The bench registers the full catalog even when no other pieces are in
  // play. RigidWorld.variants creates separate fixture surfaces by stock.
  // Keep that exact ordering for repeatable, command-only recordings.
  const catalog = record
    ? Object.fromEntries(
        seasonPieces.map((p) => [
          p.id,
          p.game ?? {
            name: p.name,
            spec: p.spec,
            material: p.draft.material!,
          },
        ]),
      )
    : {}
  const sim = makeSimulation({ ...field, rate, sweptTreads }, { ...catalog, ...supply }, seed)
  try {
    const { world } = sim
    const pose = stock ? 'stow' : 'loft'
    const spec = stock ? robot : q.loftRDrive ? loftRDrive : loft
    const start = {
      x: along(side, hub - range * cos(azimuth)),
      z: across(side, center - range * sin(azimuth)),
      yaw: homeYaw(side) + azimuth + shotYaw + yaw,
    }
    const bot = sim.addRobot(spec, start, pose)
    const body = sim.bodies[0]
    const counters = new Counters(seed)
    const Feeder = q.loftRDrive ? LoftRDriveFeeder : LoftFeeder
    const feeder = stock ? new Indexer(side, bot, world) : new Feeder(side, bot, world)
    feeder.preload(count, seed)
    const balls = world.pieces
    if (balls.length !== count || balls.some((b) => Math.hypot(...b.velocity, ...b.spin) !== 0))
      throw Error('Expected a loose load initially at rest')
    const ticks = Math.round(seconds * rate)
    const run: Run = { length: ticks, log: [], changes: [] }
    const setup: Setup | undefined = record
      ? {
          robot: { id: spec.id, spec, from: '2026', look: 'competition', loaded: true },
          piece: 'fuel',
          place: '2026',
          sample: {
            mode: limits ? 'limits' : 'typical',
            seed,
            ...(sweptTreads && { sweptTreads }),
          },
          invented: [],
          pose,
          start: {
            robot: start,
            joints: spec.poses[pose],
            pieces: balls.map(({ kind, position, rotation }) => ({ kind, position, rotation })),
          },
          run,
        }
      : undefined
    const shafts = ['upper', 'lower'].map((name) => spec.rollers.findIndex((r) => r.id === name))
    const previous = new Map(balls.map((b) => [b.id, read(b, 0)]))
    const radii = new Map(
      balls.map(({ id }) => {
        const { shape } = world.pieceSpec(id).body[0]
        if (shape.type !== 'ball') throw Error('Expected spherical Fuel')
        return [id, shape.radius]
      }),
    )
    const heights = new Map<number, number>()
    const pairs = new AirbornePairs(minImpulseNs)
    const impacts = new Map<Encounter, { id: number; before: State; after: State }[]>()
    const pressure = new Map<number, { peak: number; steps: number }>()
    const shots: Shot[] = []
    const active = new Map<number, Shot>()
    const fresh = new Set<number>()
    const outlets: number[] = []
    let clashes = 0,
      firstFeed = -1,
      peakDrive = 0,
      maxDuty = 0
    for (let step = 0; step < ticks; step++) {
      const fire = world.time >= 0.5
      // A positive radial command moves away from the Hub for 1.5 seconds.
      const v = fire && world.time < 2 ? -sign(side) * radial : 0
      const vx = v * cos(azimuth),
        vz = v * sin(azimuth)
      if (feeder instanceof LoftFeeder) {
        if (step % (rate / control) === 0) {
          const { program, output } = feeder.step(body, fire, 1 / control)
          const last = run.log.at(-1)?.command
          if (
            setup &&
            (!last ||
              program !== last.program ||
              output !== last.output ||
              vx !== last.vx ||
              vz !== last.vz)
          )
            run.log.push({
              step,
              command: {
                vx,
                vz,
                omega: 0,
                wheels: 'run',
                program,
                output,
                joints: spec.poses[pose],
              },
            })
        }
      } else feeder.step(body, false, fire, step === 0 ? 'lob' : undefined)
      const requests = bot.requestedTreads
      for (const [i, r] of bot.spec.rollers.entries()) {
        if (r.id === 'kicker' && firstFeed < 0 && requests[i] > 0) firstFeed = world.time
        maxDuty = Math.max(maxDuty, Math.abs(requests[i] / r.speed))
      }
      counters.move(world, balls)
      sim.step([{ vx, vz, omega: 0 }])
      counters.observe(world, balls)
      feeder.sample(balls)
      const drive = Math.hypot(body.vx, body.vz)
      peakDrive = Math.max(peakDrive, drive)
      if (bot.clashes.length) clashes++
      const touching = new Set<number>()
      for (const { piece, rollers } of bot.gripping) {
        if (rollers.some((f) => f > 0.1)) touching.add(piece)
        const force = Math.min(rollers[shafts[0]], rollers[shafts[1]])
        if (force <= 0.1) continue
        const p = pressure.get(piece) ?? { peak: 0, steps: 0 }
        p.peak = Math.max(p.peak, force)
        p.steps++
        pressure.set(piece, p)
      }
      for (const id of feeder.exits) {
        const p = pressure.get(id)
        const release = read(world.get(id)!, world.time)
        const shot: Shot = {
          id,
          release,
          drive,
          distance: Math.hypot(body.x - along(side, hub), body.z - center),
          peak: release.p[1],
          pinch: p?.peak ?? 0,
          pinchSteps: p?.steps ?? 0,
        }
        shots.push(shot)
        active.set(id, shot)
        pressure.delete(id)
      }
      // Read only solved states. A CCD impact can end within one tick.
      const impactsThisStep = new Map<number, string>()
      for (const { piece, other, impulse } of world.knocks) {
        if (impulse <= 0.1 * world.dt) continue
        impactsThisStep.set(piece, other.type === 'fixture' ? other.id : other.type)
        if (other.type === 'piece') impactsThisStep.set(other.id, 'piece')
      }
      heights.clear()
      for (const { id, position } of balls) {
        const a = previous.get(id)!.p
        const low = Math.min(a[1], position[1]),
          r = radii.get(id)!
        if (low >= minHeightM && clearOfHub(a, r) && clearOfHub(position, r)) heights.set(id, low)
      }
      pairs.sample(world, heights)
      if (world.knocks.length)
        for (const e of pairs.encounters) {
          if (e.peakS === world.time && e.confirmed)
            impacts.set(
              e,
              e.pair.map((id) => ({
                id,
                before: previous.get(id)!,
                after: read(world.get(id)!, world.time),
              })),
            )
        }
      for (const ball of balls) {
        const { id } = ball
        if (ball.holder !== undefined || ball.gate !== undefined || world.get(id) !== ball)
          throw Error('Lost loose Fuel ' + id)
        const a = previous.get(id)!,
          b = read(ball, world.time)
        previous.set(id, b)
        const shot = active.get(id)
        if (counters.canCollect(id)) fresh.delete(id)
        else if (!fresh.has(id)) {
          fresh.add(id)
          outlets.push(id)
          if (shot) shot.outlet = world.time
        }
        if (!shot || shot.end || a.t < shot.release.t) continue
        if (!shot.contact) {
          const other = world.contacts(id).find((h) => h.force > 0.1)?.other
          const impact = impactsThisStep.get(id)
          if (other || impact || touching.has(id))
            shot.contact = {
              other: other?.type === 'fixture' ? other.id : (other?.type ?? impact ?? 'roller'),
              t: world.time,
            }
        }
        shot.peak = Math.max(shot.peak, b.p[1])
        if (!shot.start && a.p[1] <= startHeight && b.p[1] > startHeight)
          shot.start = atHeight(a, b, startHeight)
        if (!shot.apex && a.v[1] > 0 && b.v[1] <= 0)
          shot.apex = interpolate(a, b, a.v[1] / (a.v[1] - b.v[1]))
        if (a.p[1] >= rim && b.p[1] < rim) {
          shot.end = atHeight(a, b, rim)
          if (!shot.contact && shot.start && shot.apex && shot.start.t < shot.apex.t)
            shot.comparison = compare(shot.start, shot.apex, shot.end)
        }
      }
    }
    return {
      ...(record ? { catalog: 'bench' } : {}),
      options: {
        seed,
        rate,
        control,
        stock,
        ...(q.loftRDrive && { loftRDrive: true }),
        sweptTreads,
        side,
        range,
        azimuth,
        yaw,
        radial,
        count,
        limits,
        seconds,
      },
      distinct: new Set(shots.map((s) => s.id)).size,
      pinched: shots.filter((s) => s.pinch > 0.1).length,
      clean: shots.filter((s) => s.comparison).length,
      fits: shots.filter((s) => s.comparison?.match).length,
      scored: counters.fuel[side],
      processed: counters.processed[side],
      outlets,
      encounters: pairs.encounters.map((e) => ({ ...e, states: impacts.get(e) })),
      firstFeed,
      peakDrive,
      maxDuty,
      clashes,
      shots,
      setup,
    }
  } finally {
    sim.free()
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      seed: { type: 'string', default: '0' },
      rate: { type: 'string' },
      control: { type: 'string' },
      stock: { type: 'boolean' },
      'loft-r-drive': { type: 'boolean' },
      'swept-treads': { type: 'boolean' },
      range: { type: 'string' },
      side: { type: 'string', default: 'blue' },
      azimuth: { type: 'string' },
      yaw: { type: 'string' },
      radial: { type: 'string' },
      count: { type: 'string' },
      seconds: { type: 'string' },
      limits: { type: 'boolean' },
      bench: { type: 'string' },
      robot: { type: 'string' },
      json: { type: 'boolean' },
    },
  })
  const numeric = (value: string | undefined) => (value === undefined ? undefined : Number(value))
  await loadPhysics()
  const { setup, ...result } = fire(
    {
      seed: Number(values.seed),
      rate: numeric(values.rate) ?? (values.bench ? benchRate : 60),
      control: numeric(values.control),
      stock: values.stock,
      loftRDrive: values['loft-r-drive'],
      sweptTreads: values['swept-treads'],
      side: values.side as Alliance,
      range: numeric(values.range),
      azimuth: numeric(values.azimuth),
      yaw: numeric(values.yaw),
      radial: numeric(values.radial),
      count: numeric(values.count),
      seconds: numeric(values.seconds),
      limits: values.limits,
    },
    Boolean(values.bench),
  )
  if (values.robot)
    await writeFile(
      values.robot,
      JSON.stringify(values.stock ? robot : values['loft-r-drive'] ? loftRDrive : loft, null, 2) +
        '\n',
      { flag: 'wx' },
    )
  if (values.bench && setup) {
    const { describe } = await import('../../src/bench/setup')
    await writeFile(values.bench, JSON.stringify(describe(setup)) + '\n', { flag: 'wx' })
  }
  if (values.json) console.log(JSON.stringify(result))
  else {
    const { stock, seed, rate, control, count } = result.options
    console.log(
      stock ? 'Peregrine Lob' : values['loft-r-drive'] ? 'Loft R Drive' : 'Loft',
      result.options.sweptTreads ? '· refined rollers' : '· standard rollers',
      '· seed',
      seed,
      '·',
      rate,
      'Hz physics ·',
      control,
      'Hz control',
      setup ? '· bench catalog' : '· season catalog',
    )
    console.log(
      count,
      'loaded ·',
      result.distinct,
      'distinct exits ·',
      result.scored,
      'scored ·',
      result.fits,
      '751 matches across',
      result.clean,
      'clean tracks',
    )
    console.log(result.encounters.filter((e) => e.confirmed).length, 'confirmed airborne contacts')
    console.table(
      result.shots.map((s) => ({
        id: s.id,
        exit: s.release.t.toFixed(3),
        speed: s.comparison?.measured.speed.toFixed(2) ?? '–',
        angle: s.comparison?.measured.angle.toFixed(2) ?? '–',
        apex: s.peak.toFixed(2),
        rim: s.comparison?.measured.rimTime.toFixed(3) ?? '–',
        travel: s.comparison?.measured.travel.toFixed(2) ?? '–',
        match: s.comparison?.match ?? '–',
        contact: s.contact?.other ?? '–',
        outlet: s.outlet !== undefined,
      })),
    )
  }
}
