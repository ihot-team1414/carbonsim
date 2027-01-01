import type { Knock, Party, PieceState, RigidWorld, Vec3 } from '../physics/rigid'
import { AirbornePairs, type Encounter } from './trajectories'

/** A common height and impulse threshold for comparing airborne contacts.
 * Time above this plane is only part of a shot's time of flight. */
export const minHeightM = 1
export const minImpulseNs = 0.05

type Point = { position: Vec3; velocity: Vec3; spin: Vec3 }
type Observation = Point & { near: Party[] }
export type FlightFrame = { pieces: Map<number, Observation>; knocks: Knock[] }
export type Flight = {
  piece: number
  firstStep: number
  peak: number
  samples: Point[]
}
export type FlightTrace = {
  firstStep: number
  rate: number
  flights: Flight[]
  impacts: Encounter[]
}
export type ClearAir = (point: Vec3, radius: number) => boolean

/** Keep the sparse part of each tick that a rendered track cannot recover.
 * The solver replaces pose vectors on motion and returns fresh contact lists.
 * A nearby wall or roller disqualifies a frame, even without a hard impact. */
export function flightFrame(
  world: RigidWorld,
  pieces: readonly Readonly<PieceState>[],
  clear?: ClearAir,
): FlightFrame | undefined {
  let frame: FlightFrame | undefined
  for (const { id, position, velocity, spin, holder, gate, asleep } of pieces) {
    if (position[1] < minHeightM || holder !== undefined || gate !== undefined || asleep) continue
    if (clear) {
      const shape = world.pieceSpec(id).body[0].shape
      if (!clear(position, shape.type === 'ball' ? shape.radius : 0)) continue
    }
    const near = world.touching(id)
    if (near.some((other) => other.type !== 'piece')) continue
    frame ??= { pieces: new Map(), knocks: [] }
    frame.pieces.set(id, { position, velocity, spin, near })
  }
  if (!frame) return
  // CCD can resolve an impact and separate before the end of this tick.
  for (const hit of world.knocks) {
    if (hit.other.type !== 'piece') frame.pieces.delete(hit.piece)
    else if (frame.pieces.has(hit.piece) && frame.pieces.has(hit.other.id)) frame.knocks.push(hit)
  }
  return frame.pieces.size ? frame : undefined
}

/** Rebuild events on demand. Rewind and editing truncate ordinary tick rows,
 * so a future collision cannot leak into the current branch of a recording. */
export function flightsFrom(
  frames: readonly (FlightFrame | undefined)[],
  firstStep: number,
  rate: number,
): FlightTrace {
  const flights: Flight[] = []
  const latest = new Map<number, Flight>()
  const pairs = new AirbornePairs(minImpulseNs)
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    if (!frame && !frames[i - 1]) continue
    const step = firstStep + i
    const heights = new Map<number, number>()
    if (frame)
      for (const [id, { position, velocity, spin }] of frame.pieces) {
        let flight = latest.get(id)
        if (!flight || flight.firstStep + flight.samples.length !== step) {
          flight = { piece: id, firstStep: step, peak: 0, samples: [] }
          latest.set(id, flight)
          flights.push(flight)
        }
        const { samples } = flight
        if (samples.length) {
          heights.set(id, Math.min(samples.at(-1)!.position[1], position[1]))
          if (position[1] > samples[flight.peak].position[1]) flight.peak = samples.length
        }
        samples.push({ position: [...position], velocity: [...velocity], spin: [...spin] })
      }
    pairs.sample(
      {
        time: step / rate,
        touching: (id) => frame?.pieces.get(id)?.near ?? [],
        knocks: frame?.knocks ?? [],
      },
      heights,
    )
  }
  return {
    firstStep,
    rate,
    flights: flights.filter((f) => f.samples.length > 1),
    impacts: pairs.encounters.filter((e) => e.confirmed),
  }
}

/** One row per airborne sample. If multiple pairs peak together the sample
 * repeats once for each partner. The last two columns are empty at other times. */
export function flightCsv({ rate, flights, impacts }: FlightTrace) {
  const lines = [
    'time_s,piece_id,x_m,y_m,z_m,vx_m_s,vy_m_s,vz_m_s,wx_rad_s,wy_rad_s,wz_rad_s,other_id,peak_impulse_N_s',
  ]
  const hits = new Map<string, string[]>()
  for (const { pair, peakS, peakNs } of impacts) {
    for (const [j, id] of pair.entries()) {
      const key = Math.round(peakS * rate) + '/' + id
      const partners = hits.get(key) ?? []
      partners.push(pair[1 - j] + ',' + peakNs.toFixed(7))
      hits.set(key, partners)
    }
  }
  for (const { piece, firstStep, samples } of flights) {
    for (const [i, { position, velocity, spin }] of samples.entries()) {
      const step = i + firstStep
      const row = [
        (step / rate).toFixed(7),
        piece,
        ...[...position, ...velocity, ...spin].map((v) => v.toFixed(7)),
      ].join(',')
      for (const match of hits.get(step + '/' + piece) ?? [',']) lines.push(row + ',' + match)
    }
  }
  return lines.join('\n') + '\n'
}
