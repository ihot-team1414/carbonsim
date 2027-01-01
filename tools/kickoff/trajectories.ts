import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { neutral, type Alliance } from '../../shared/game'
import {
  contactParties,
  loadPhysics,
  type Party,
  type RigidWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import {
  AirbornePairs,
  descent,
  distribution,
  landing,
  PieceMotion,
} from '../../shared/trial/trajectories'
import { minHeightM, minImpulseNs } from '../../shared/trial/flights'
import { Match } from '../../src/2026/game'
import { clearOfHub, inside } from '../../src/2026/hub'
import {
  along,
  center,
  ends,
  halfHub,
  hub,
  length,
  opening,
  rim,
  sign,
} from '../../src/2026/measurements'
import { lip, outletCrossing } from '../../src/2026/returns'
import { hopper } from '../../src/2026/robot'
import { duration, teleop, zero } from '../../src/2026/rules'

const rate = 60
const help = `bun tools/kickoff/trajectories.ts [--seed 12,13] [--seconds 23] [--json]
  Run all six 2026 pilots at 60 Hz. Default through Auto assessment, 166 s for a match.
  --seed       One unsigned 32-bit seed or a comma-separated list
  --seconds    Stop at the last complete step within this duration
  --json       Include individual balls, shots, funnel entries and airborne encounters
  --motion-csv Write a new CSV with one row per seed and Fuel ID
  See docs/kickoff/trajectories.md for sample definitions and limits.`

type Shot = {
  id: number
  robot: number
  side: Alliance
  tick: number
  volley: number | null
  hoodCommanded: boolean
  massKg: number
  radiusM: number
  free?: {
    timeS: number
    position: Vec3
    velocity: Vec3
    speedMps: number
    elevationDeg: number
    apexM: number
  }
  lip?: {
    timeS: number
    position: Vec3
    inOpening: boolean
    travelM: number
    flightS: number
  }
}

type Outlet = {
  lane: number
  exit?: { timeS: number; z: number }
  interrupted?: { timeS: number; other: Party }
  landing?: { timeS: number; travelM: number; driftM: number; speedMps: number }
}

// A single passage can outlive the collection lock. Follow the ID after the
// sensor, even if several neighbours overtake it. Keep intercepted returns
// in the raw record but out of the clear-flight video comparison.
export class ReturnFlight {
  private velocity?: Vec3
  constructor(
    readonly side: Alliance,
    readonly outlet: Outlet,
  ) {}

  sample(
    world: Pick<RigidWorld, 'time' | 'dt' | 'contacts' | 'knocks'>,
    id: number,
    a: Vec3,
    p: Vec3,
    velocity: Vec3,
    radius: number,
  ) {
    const { side, outlet } = this
    const { time, dt } = world
    const incoming = this.velocity
    this.velocity = velocity
    if (!outlet.exit) {
      const face = outletCrossing(side, a, p)
      if (!face) return false
      outlet.exit = { timeS: time - (1 - face.t) * dt, z: face.z }
    }
    let floor = false
    for (const other of contactParties(world, id)) {
      if (other.type === 'fixture') {
        if (other.id === side + '-hub' && along(side, a[0]) <= hub + halfHub + radius) continue
        if (other.id === 'carpet' && p[1] < 2 * radius) {
          floor = true
          continue
        }
      }
      outlet.interrupted = { timeS: time, other }
      return true
    }
    if (!floor || !incoming || incoming[1] >= 0) return false
    const hit = landing(a, incoming, radius, time, dt)
    const duration = hit.timeS - outlet.exit.timeS
    if (duration > 0) {
      const travelM = along(side, hit.position[0]) - hub - halfHub
      outlet.landing = {
        timeS: hit.timeS,
        travelM,
        driftM: sign(side) * (hit.position[2] - outlet.exit.z),
        speedMps: travelM / duration,
      }
    }
    return true
  }
}

type CounterEvent = {
  id: number
  side: Alliance
  counterS: number
  counterGapS?: number
  outlet?: Outlet
}

type Entry = {
  id: number
  side: Alliance
  shotTick?: number
  entryS: number
  reentries: number
  counterS?: number
  counterGapS?: number
  outlet?: Outlet
}

/** Retain the first descent into the opening through rebounds. Match the
 * counter by the same id, even when neighbours leave in a different order. */
export class HubPassages {
  readonly entries: Entry[] = []
  readonly unpaired: CounterEvent[] = []
  readonly processed = zero()
  private pending = new Map<number, Entry>()
  private fresh = new Set<number>()
  private last: Partial<Record<Alliance, number>> = {}

  enter(id: number, side: Alliance, entryS: number, shotTick?: number) {
    const current = this.pending.get(id)
    if (current?.side === side) {
      current.reentries++
      return
    }
    const entry = { id, side, entryS, shotTick, reentries: 0 }
    this.entries.push(entry)
    this.pending.set(id, entry)
  }

  clear(id: number) {
    this.pending.delete(id)
  }

  // The game flags each freshly processed ball until outside contact. This
  // signal persists across steps, including at a dark Hub.
  observe(id: number, side: Alliance, timeS: number, canCollect: boolean, lane?: number) {
    if (canCollect) {
      this.fresh.delete(id)
      return
    }
    if (this.fresh.has(id)) return
    this.fresh.add(id)
    this.processed[side]++
    const entry = this.pending.get(id)
    const event: CounterEvent = { id, side, counterS: timeS }
    if (lane !== undefined) event.outlet = { lane }
    const last = this.last[side]
    if (last !== undefined) event.counterGapS = timeS - last
    if (entry?.side === side) Object.assign(entry, event)
    else this.unpaired.push(event)
    this.last[side] = timeS
    this.clear(id)
    return event.outlet
  }
}

const sideOf = (x: number) => (x < length / 2 ? 'blue' : 'red')

function sample(seed: number, ticks: number) {
  const match = new Match({ seed, auto: true })
  try {
    const {
      simulation: { world },
      magazines,
      counters,
    } = match
    if (world.rate !== rate) throw new Error('Expected a 60 Hz REBUILT match')
    // PieceState objects are live. Their vectors are replaced on movement.
    const fuel = world.pieces.filter((p) => p.kind === 'fuel')
    const motion = new PieceMotion()
    for (const p of fuel) motion.sample(0, p)
    const specimens = new Map(
      fuel.map(({ id }) => {
        const { mass, body } = world.pieceSpec(id)
        const { shape } = body[0]
        if (shape.type !== 'ball') throw new Error('Expected spherical Fuel')
        const specimen = {
          massKg: mass,
          radiusM: shape.radius,
          hoppers: new Set<number>(),
          hopperTicks: 0,
          lastAboard: -1,
          exits: 0,
          uncommanded: 0,
        }
        return [id, specimen] as const
      }),
    )
    const launches: Shot[] = []
    const live = new Map<number, Shot>()
    const feed = magazines.map(() => ({ ready: false, volley: 0, fired: 0 }))
    const passages = new HubPassages()
    const returning = new Map<number, ReturnFlight>()
    const pairs = new AirbornePairs(minImpulseNs)
    const heights = new Map<number, number>()
    for (let tick = 1; tick <= ticks; tick++) {
      match.step(neutral)
      const now = world.time
      if (now !== tick * world.dt) throw new Error('Expected one solved step per sample')
      for (const [robot, mag] of magazines.entries()) {
        const state = feed[robot]
        if (mag.ready && !state.ready) state.volley++
        state.ready = mag.ready
        state.fired += mag.exits.length
        if (state.fired !== mag.fired) throw new Error('Shooter exit IDs disagree with fired')
        for (const id of mag.inside) {
          const piece = specimens.get(id)
          if (!piece || piece.lastAboard === tick)
            throw new Error('Invalid hopper membership for Fuel ' + id)
          piece.lastAboard = tick
          piece.hopperTicks++
          piece.hoppers.add(robot)
          live.delete(id)
        }
        for (const id of mag.exits) {
          const piece = specimens.get(id)
          if (!piece || live.get(id)?.tick === tick) throw new Error('Invalid Fuel exit ' + id)
          const hoodCommanded = mag.drivingHood
          piece.exits++
          if (!hoodCommanded) piece.uncommanded++
          const shot: Shot = {
            id,
            robot,
            side: mag.side,
            tick,
            volley: mag.ready ? state.volley : null,
            hoodCommanded,
            massKg: piece.massKg,
            radiusM: piece.radiusM,
          }
          launches.push(shot)
          live.set(id, shot)
          passages.clear(id)
          returning.delete(id)
        }
      }

      heights.clear()
      for (let i = 0; i < fuel.length; i++) {
        const { id, position: p, velocity, holder, gate } = fuel[i]
        if (world.get(id) !== fuel[i] || holder !== undefined || gate !== undefined)
          throw new Error('Lost or attached Fuel ' + id + ' at tick ' + tick)
        const a = motion.sample(tick, fuel[i])
        const side = sideOf(p[0])
        const low = Math.min(a[1], p[1])
        if (low >= minHeightM) {
          const { radiusM } = specimens.get(id)!
          if (clearOfHub(a, radiusM) && clearOfHub(p, radiusM)) heights.set(id, low)
        }

        const shot = live.get(id)
        if (shot && !shot.lip) {
          const [vx, vy, vz] = velocity
          if (!shot.free && vy > 0 && !world.touching(id).some((o) => o.type === 'robot')) {
            shot.free = {
              timeS: now,
              position: p,
              velocity,
              speedMps: Math.hypot(vx, vy, vz),
              elevationDeg: (Math.atan2(vy, Math.hypot(vx, vz)) * 180) / Math.PI,
              apexM: p[1],
            }
          }
          if (shot.free) shot.free.apexM = Math.max(shot.free.apexM, p[1])
        }
        const crossing = descent(a, p, rim, now, world.dt)
        if (crossing) {
          const [x, , z] = crossing.position
          const inOpening = inside(along(side, x) - hub, z - center, opening)
          if (shot?.free && !shot.lip) {
            const [x0, , z0] = shot.free.position
            shot.lip = {
              ...crossing,
              inOpening,
              travelM: Math.hypot(x - x0, z - z0),
              flightS: crossing.timeS - shot.free.timeS,
            }
          }
          if (inOpening) passages.enter(id, side, crossing.timeS, shot?.tick)
        }
        const canCollect = counters.canCollect(id)
        const outlet = passages.observe(id, side, now, canCollect, counters.outlet(id))
        if (outlet) returning.set(id, new ReturnFlight(side, outlet))
        const path = returning.get(id)
        if (path?.sample(world, id, a, p, velocity, specimens.get(id)!.radiusM))
          returning.delete(id)
        if (p[1] < lip) passages.clear(id)
        if (!canCollect || p[1] < hopper.deck) live.delete(id)
      }
      for (const side of ends)
        if (passages.processed[side] !== counters.processed[side])
          throw new Error('Counter ID signal disagrees with processed at tick ' + tick)
      pairs.sample(world, heights)
    }
    if (fuel.length !== 504 || fuel.length !== world.pieces.length)
      throw new Error('Expected the original set of live Fuel IDs')
    const bodies = [...motion.bodies.values()].map((row) => {
      const { massKg, radiusM, hoppers, hopperTicks, exits, uncommanded } = specimens.get(row.id)!
      return { ...row, massKg, radiusM, hoppers: [...hoppers], hopperTicks, exits, uncommanded }
    })
    return {
      seed,
      worldHash: world.hash(),
      fuel: fuel.length,
      bodies,
      movedDiameter: bodies.filter((b) => b.maxDisplacementM > 2 * b.radiusM).length,
      aboard: bodies.filter((b) => b.hoppers.length).length,
      multipleHoppers: bodies.filter((b) => b.hoppers.length > 1).length,
      uniqueLaunched: new Set(launches.map((s) => s.id)).size,
      processed: { ...counters.processed },
      scored: { ...counters.fuel },
      launches,
      entries: passages.entries,
      unpairedCounters: passages.unpaired,
      encounters: pairs.encounters,
    }
  } finally {
    match.dispose()
  }
}

type Run = ReturnType<typeof sample>

function summarize(runs: Run[]) {
  const launches = runs.flatMap((r) => r.launches)
  const releases = launches.flatMap((s) => s.free ?? [])
  const flights = launches.flatMap(({ free, lip }) => (free && lip ? [{ free, lip }] : []))
  const entries = runs.flatMap((r) => r.entries)
  const transit = entries.flatMap((e) => (e.counterS === undefined ? [] : e.counterS - e.entryS))
  const counters = [...entries, ...runs.flatMap((r) => r.unpairedCounters)]
  const outlets = counters.flatMap((e) => e.outlet ?? [])
  const clear = outlets.flatMap((o) =>
    o.exit && o.landing ? [{ ...o.landing, duration: o.landing.timeS - o.exit.timeS }] : [],
  )
  const encounters = runs.flatMap((r) => r.encounters)
  const confirmed = encounters.filter((e) => e.confirmed)
  const gaps: number[] = []
  const rates: number[] = []
  for (const run of runs) {
    const volleys = new Map<string, number[]>()
    for (const { tick, robot, volley } of run.launches) {
      if (volley === null) continue
      const key = robot + '/' + volley
      const ticks = volleys.get(key) ?? []
      if (ticks.length) gaps.push((tick - ticks[ticks.length - 1]) / rate)
      ticks.push(tick)
      volleys.set(key, ticks)
    }
    for (const ticks of volleys.values()) {
      const span = ticks[ticks.length - 1] - ticks[0]
      if (span) rates.push(((ticks.length - 1) * rate) / span)
    }
  }
  return {
    launches: launches.length,
    uniqueLaunched: runs.reduce((n, r) => n + r.uniqueLaunched, 0),
    outsideFeed: launches.filter((s) => s.volley === null).length,
    uncommanded: launches.filter((s) => !s.hoodCommanded).length,
    sameTickGaps: gaps.filter((x) => !x).length,
    free: releases.length,
    descents: flights.length,
    firstInOpening: flights.filter((s) => s.lip.inOpening).length,
    entries: entries.length,
    paired: transit.length,
    processed: runs.reduce((n, r) => n + r.processed.blue + r.processed.red, 0),
    outletCrossings: outlets.filter((o) => o.exit).length,
    intercepted: outlets.filter((o) => o.interrupted).length,
    clearReturns: clear.length,
    possibleOnly: encounters.length - confirmed.length,
    confirmed: confirmed.length,
    confirmedAboveRim: confirmed.filter((e) => e.heightM >= rim).length,
    distributions: {
      exitGapS: distribution(gaps),
      volleyFuelPerS: distribution(rates),
      allFreeSpeedMps: distribution(releases.map((s) => s.speedMps)),
      startHeightM: distribution(flights.map((s) => s.free.position[1])),
      speedMps: distribution(flights.map((s) => s.free.speedMps)),
      elevationDeg: distribution(flights.map((s) => s.free.elevationDeg)),
      apexM: distribution(flights.map((s) => s.free.apexM)),
      travelM: distribution(flights.map((s) => s.lip.travelM)),
      flightS: distribution(flights.map((s) => s.lip.flightS)),
      entryToCounterS: distribution(transit),
      counterGapS: distribution(counters.flatMap((e) => e.counterGapS ?? [])),
      entryToOutletS: distribution(
        entries.flatMap((e) => (e.outlet?.exit ? e.outlet.exit.timeS - e.entryS : [])),
      ),
      counterToOutletS: distribution(
        counters.flatMap((e) =>
          e.outlet?.exit && e.counterS !== undefined ? e.outlet.exit.timeS - e.counterS : [],
        ),
      ),
      outletToCarpetS: distribution(clear.map((f) => f.duration)),
      returnTravelM: distribution(clear.map((f) => f.travelM)),
      returnSpeedMps: distribution(clear.map((f) => f.speedMps)),
      absReturnDriftM: distribution(clear.map((f) => Math.abs(f.driftM))),
      impulseNs: distribution(confirmed.map((e) => e.peakNs)),
      contactHeightM: distribution(confirmed.map((e) => e.heightM)),
    },
  }
}

export async function trajectories(seeds: number[], seconds: number) {
  if (
    !seeds.length ||
    seeds.some((s) => !Number.isInteger(s) || s < 0 || s > 0xffffffff) ||
    new Set(seeds).size !== seeds.length
  )
    throw new Error('Expected distinct unsigned 32-bit integers for --seed')
  const ticks = Math.floor(seconds * rate + 1e-9)
  if (!(ticks >= 1 && seconds <= duration))
    throw new Error('Expected --seconds between one tick and ' + duration)
  await loadPhysics()
  const runs = seeds.map((seed) => sample(seed, ticks))
  return {
    version: 1,
    rate,
    ticks,
    seconds: ticks / rate,
    rimM: rim,
    minHeightM,
    minImpulseNs,
    summary: summarize(runs),
    runs,
  }
}

function motionCsv(runs: Run[]) {
  const rows = [
    'seed,id,radius_m,mass_kg,start_x_m,start_y_m,start_z_m,end_x_m,end_y_m,end_z_m,samples,held_samples,gated_samples,active_samples,path_m,max_displacement_m,max_step_m,peak_speed_mps,hopper_seconds,hopper_seats,hood_exits,uncommanded_exits',
  ]
  for (const { seed, bodies } of runs) {
    for (const b of bodies)
      rows.push(
        [
          seed,
          b.id,
          b.radiusM,
          b.massKg,
          ...b.start,
          ...b.end,
          b.samples,
          b.heldSamples,
          b.gatedSamples,
          b.activeSamples,
          b.pathM,
          b.maxDisplacementM,
          b.maxStepM,
          b.peakSpeedMps,
          b.hopperTicks / rate,
          b.hoppers.join(' '),
          b.exits,
          b.uncommanded,
        ].join(','),
      )
  }
  return rows.join('\n') + '\n'
}

export async function runTrajectories(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      seed: { type: 'string', multiple: true, default: ['12,13'] },
      seconds: { type: 'string', default: String(teleop) },
      json: { type: 'boolean' },
      'motion-csv': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return help
  const seeds = values.seed
    .flatMap((list) => list.split(','))
    .map((s) => (s.trim() ? Number(s) : NaN))
  const report = await trajectories(seeds, Number(values.seconds))
  if (values['motion-csv'] !== undefined)
    await writeFile(values['motion-csv'], motionCsv(report.runs), { flag: 'wx' })
  if (values.json) return JSON.stringify(report, null, 2)
  const { summary: s } = report
  const lines = [
    `REBUILT · ${report.seconds} s at ${rate} Hz · all six pilots`,
    ...report.runs.map(
      (r) =>
        `Seed ${r.seed} · ${r.launches.length} exits from ${r.uniqueLaunched} of ${r.fuel} Fuel · ` +
        `processed Blue ${r.processed.blue}, Red ${r.processed.red} · scored Blue ${r.scored.blue}, Red ${r.scored.red}`,
    ),
    ...report.runs.map(
      (r) =>
        `Seed ${r.seed} · ${r.movedDiameter} moved over one diameter · ${r.aboard} rode in hoppers · ${r.multipleHoppers} visited multiple robots`,
    ),
    `${s.sameTickGaps} same-tick gaps · ${s.outsideFeed} exits outside ready volleys · ${s.uncommanded} with hood drive off`,
    `${s.free} rising free · ${s.descents} descended to rim height · ${s.firstInOpening} inside on first descent`,
    `${s.entries} funnel entries · ${s.paired} paired to ${s.processed} counter events`,
    `${s.outletCrossings} outlet crossings · ${s.clearReturns} clear first landings · ${s.intercepted} interrupted`,
    `Airborne Fuel pairs ≥ ${minHeightM} m · ${s.possibleOnly} possible only · ${s.confirmed} CONFIRMED ≥ ${minImpulseNs} N s · ${s.confirmedAboveRim} above rim height`,
    '',
    'Pooled samples       n     mean      min      p10   median      p90      p95      max',
  ]
  for (const [name, d] of Object.entries(s.distributions)) {
    const cells = [d.mean, d.min, d.p10, d.median, d.p90, d.p95, d.max]
    lines.push(
      name.padEnd(16) +
        String(d.n).padStart(6) +
        cells.map((v) => (v === null ? '—' : v.toFixed(3)).padStart(9)).join(''),
    )
  }
  lines.push(
    'Use --json for raw IDs and timings. Definitions and limits in docs/kickoff/trajectories.md.',
  )
  return lines.join('\n')
}

if (import.meta.main)
  runTrajectories(process.argv.slice(2))
    .then(console.log)
    .catch((error) => {
      console.error(error.message)
      process.exitCode = 2
    })
