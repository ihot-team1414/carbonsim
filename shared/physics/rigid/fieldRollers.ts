// Fixed shafts use the same contact patches and inertia as a player's
// intake. They never acquire a hand, a robot seat or a piece attachment.
import { add, clamp, compose, dot, identity, rotate, type Vec3 } from './math'
import { surfaceOf } from './shapes'
import { motorTarget, sampleMotor } from './treadSweep'
import { couple, transmissions, unloaded } from './rollerDrive'
import type { FieldRoller, Fixture } from './types'
import {
  pressTogether,
  treadMass,
  type Press,
  type PressLoad,
  type Shaft,
  type Support,
  type TreadReaction,
} from './wheels'

const rest: Vec3 = [0, 0, 0]

export type FieldOutput = {
  fixture: string
  id: string
  /** Signed command fraction and achieved tread speed in m/s. */
  duty: number
  speed: number
  /** Sum of the normal impulses on the treads divided by the tick, N. */
  load: number
}

function mount({ id, at = rest, rotation = identity, rollers }: Fixture) {
  return (rollers ?? []).map((r) => ({
    fixture: id,
    roller: r,
    strips: strips(r),
    center: add(at, rotate(rotation, r.at)),
    axis: rotate(rotation, r.axis),
  }))
}

// Long tubes need more than three samples when the piece is a box or a
// ring. Spheres use the continuous physical band directly, including ends.
function strips(roller: FieldRoller) {
  const { wheels, width, treads } = roller
  const limit = Math.floor(64 / wheels.length)
  if (width <= 0.04 || limit === 1) return { wheels, width, treads, profile: roller }
  const firstStrip: number[] = []
  const centres: number[] = []
  const bands: NonNullable<Shaft['treads']>[number][] = []
  let widest = 0
  wheels.forEach((offset, i) => {
    const band = treads?.[i]
    const span = band?.width ?? width
    const n = Math.min(limit, Math.ceil(span / 0.04))
    const step = span / n
    widest = Math.max(widest, step)
    firstStrip.push(centres.length)
    for (let j = 0; j < n; j++) {
      centres.push(offset + (j + 0.5 - n / 2) * step)
      if (band) bands.push({ ...band, width: step })
    }
  })
  return {
    wheels: centres,
    width: widest,
    treads: treads && bands,
    profile: { ...roller, firstStrip },
  }
}

export class FieldDrives {
  readonly cores: Backing[]
  private readonly mounts: ReturnType<typeof mount>[]
  private readonly drives: ReturnType<typeof transmissions>[]
  readonly state: FieldOutput[][]

  constructor(fixtures: readonly Fixture[], saved?: FieldOutput[][]) {
    const driven = fixtures.filter((f) => f.rollers?.length)
    this.cores = driven.map(backing)
    this.mounts = driven.map(mount)
    this.drives = driven.map((f) =>
      transmissions({ rollers: f.rollers!, rollerDrives: f.rollerDrives }),
    )
    if (
      saved &&
      (saved.length !== this.mounts.length ||
        this.mounts.some(
          (row, i) =>
            row.length !== saved[i]?.length ||
            row.some(
              ({ fixture, roller }, j) =>
                saved[i][j].fixture !== fixture || saved[i][j].id !== roller.id,
            ),
        ))
    )
      throw new Error('Saved world has different field rollers')
    this.state =
      saved ??
      this.mounts.map((row) =>
        row.map(({ fixture, roller }) => ({
          fixture,
          id: roller.id,
          duty: roller.duty ?? 1,
          speed: 0,
          load: 0,
        })),
      )
  }

  get(fixture: string, id: string) {
    const state = this.state.find((row) => row[0].fixture === fixture)?.find((s) => s.id === id)
    if (!state) throw new Error('No field roller ' + id + ' on ' + fixture)
    return state
  }

  command(fixture: string, id: string, duty: number) {
    const state = this.get(fixture, id)
    const i = this.state.findIndex((row) => row[0].fixture === fixture)
    const row = this.state[i]
    const drive = this.drives[i]?.find((d) => d.gears.some((g) => row[g.index] === state))
    if (drive) for (const { index } of drive.gears) row[index].duty = duty
    else state.duty = duty
  }

  // Each row has its own broad-phase bound. A shaft can be shared by
  // multiple pieces, but spends its entire motor budget only once.
  append(shafts: Shaft[][], dt: number) {
    this.mounts.forEach((row, i) => {
      const rolled = row.map(({ roller, center, axis, strips }, j) => {
        const state = this.state[i][j]
        state.load = 0
        const { radius, stiffness, friction, pull = 80 } = roller
        const shaft: Shaft = {
          radius,
          ...strips,
          stiffness,
          friction,
          center,
          axis,
          velocity: rest,
          axisVelocity: rest,
          speed: state.speed,
          target: 0,
          pull,
        }
        return shaft
      })
      if (this.drives[i])
        couple(
          this.drives[i],
          rolled,
          this.state[i].map((r) => r.duty),
        )
      rolled.forEach((s, j) => {
        if (!s.coupling) {
          const speed = row[j].roller.speed
          sampleMotor(s, speed * this.state[i][j].duty, speed, dt)
        }
      })
      shafts.push(rolled)
    })
  }

  finish(shafts: readonly Shaft[][], loaded: ReadonlySet<Shaft>, dt: number) {
    const base = shafts.length - this.state.length
    this.state.forEach((row, i) =>
      row.forEach((state, j) => {
        const shaft = shafts[base + i][j]
        const limit = (shaft.pull * dt) / treadMass
        state.speed = loaded.has(shaft)
          ? shaft.speed
          : shaft.coupling
            ? unloaded(shaft, dt)
            : shaft.speed + clamp(shaft.target - shaft.speed, -limit, limit)
      }),
    )
  }
}

// A sphere can reach the rigid backing between consecutive world steps.
// Use exact distance fields for the local prediction. A hull's plane test
// underestimates distance outside corners, so retain its rigid solve alone.
function backing({ parts, at = rest, rotation = identity, moving }: Fixture) {
  if (moving) return []
  return parts.flatMap((p) => {
    if (!p.coreOf || p.shape.type === 'hull') return []
    const pose = compose(
      { position: at, rotation },
      { position: p.at ?? rest, rotation: p.rotation ?? identity },
    )
    return [surfaceOf([{ shape: p.shape, at: pose.position, rotation: pose.rotation }])]
  })
}
type Backing = ReturnType<typeof backing>

export type StationLoad = PressLoad & { radius?: number }
// Fraction of the world step at the centre of the normal impulse.
type StationPress = Press & { centroid?: number }

// A 25 mm wheel can be in contact for less than one game tick. Predict
// successive short displacements of the ball and both motor trains, keeping
// the hard contact solve in the world. The prediction sees the support
// planes only until the sphere separates. Their impulses stay local.
export function pressStation(
  shafts: readonly Shaft[],
  loads: readonly StationLoad[],
  dt: number,
  gravity: number,
  cores: Backing = [],
): (StationPress | undefined)[] {
  if (loads.some((l) => !l.radius)) return pressTogether(shafts, loads, dt, gravity)
  const count = Math.min(64, Math.ceil(480 * dt))
  const h = dt / count
  const row = shafts.map((shaft) => ({ ...shaft }))
  const probe = { d: 0, x: 0, y: 0, z: 0, part: 0 }
  let tick = 0
  const inputs = loads.map(({ body, radius, react, braces }) => {
    const report: TreadReaction | undefined =
      react &&
      ((i, at, impulse, normal, depth, wheel) =>
        react(i, at, impulse, normal, tick === count - 1 ? depth : 0, wheel))
    return {
      body: { ...body, midpointRadius: radius },
      braces,
      supports: [] as Support[],
      react: report,
    }
  })
  const results: (StationPress | undefined)[] = loads.map(() => undefined)
  for (; tick < count; tick++) {
    for (const wheel of row) if (wheel.motor) wheel.target = motorTarget(wheel, h)
    inputs.forEach((input, i) => {
      const { body } = input
      const original = loads[i]
      const radius = original.radius!
      body.center = add(body.center, body.velocity, h / 2)
      // A free midpoint can already be through a sleeve. Stop only the
      // incoming motion of this half step before sampling the tread.
      // Rapier still supplies the entire hard reaction in the world.
      for (const core of cores) {
        core(...body.center, probe)
        const overlap = radius - probe.d
        if (overlap <= 0) continue
        const n: Vec3 = [-probe.x, -probe.y, -probe.z]
        const approach = dot(n, body.velocity)
        if (approach <= 0) continue
        body.center = add(body.center, n, -Math.min(overlap, (approach * h) / 2))
        body.velocity = add(body.velocity, n, -approach)
      }
      if (!original.supports.length && !cores.length) return
      const moved = add(body.center, original.body.center, -1)
      const supports = input.supports
      supports.length = 0
      for (const s of original.supports) {
        const relative = add(moved, s.velocity, -h * (tick + 0.5))
        if (dot(relative, s.normal) < -0.001) continue
        supports.push({ ...s, at: add(body.center, s.normal, radius) })
      }
      // In the remaining half step a closing speed of 2 * gap / h
      // just reaches the core. Faster motion needs frictionless backing
      // even if the preceding rigid step had no contact manifold.
      for (const core of cores) {
        core(...body.center, probe)
        const gap = probe.d - radius
        if (gap >= radius) continue
        const normal: Vec3 = [-probe.x, -probe.y, -probe.z]
        supports.push({
          at: add(body.center, normal, radius),
          normal,
          friction: 0,
          velocity: gap <= 0 ? rest : add(rest, normal, (2 * gap) / h),
        })
      }
    })
    const slice = pressTogether(row, inputs, h, gravity, true)
    slice.forEach((p, i) => {
      const { body } = inputs[i]
      body.center = add(body.center, body.velocity, h / 2)
      if (!p) return
      const f: StationPress = (results[i] ??= {
        force: 0,
        impulse: rest,
        twist: rest,
        torsion: 0,
        traction: 0,
        shafts: shafts.map(() => 0),
        speeds: [],
      })
      f.centroid = (f.centroid ?? 0) + (p.force * (tick + 0.5)) / (count * count)
      f.impulse = add(f.impulse, p.impulse)
      f.twist = add(f.twist, p.twist)
      f.force += p.force / count
      f.torsion += p.torsion / count
      f.traction += p.traction / count
      p.shafts.forEach((v, j) => (f.shafts[j] += v / count))
    })
  }
  const speeds = row.map((s) => s.speed)
  for (const p of results)
    if (p) {
      p.speeds = speeds
      if (p.centroid) p.centroid /= p.force
    }
  return results
}
