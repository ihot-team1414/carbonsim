// Every robot with a description, from every season, plus any loaded here.
import { drivenJoints, mounted, programsOf, solveLinks, type RobotSpec } from '../../shared/robot'
import { carbon } from '../2023/pieces'
import { robots as visitors } from '../2023/robots'
import { robots as crescendo } from '../2024/robots'

import { atoll } from '../2025/robots/atoll'
import { atollSpring } from '../2025/robots/atollSpring'
import { atollSleeves } from '../2025/robots/atollSleeves'
import { loft } from '../2026/loft'
import { loftRDrive } from '../2026/loftRDrive'
import { robot as peregrine } from '../2026/robot'
import { seasons } from './seasons'

export type Robot = {
  id: string
  spec: RobotSpec
  /** For the list, beside the name. */
  from: string
  /** What draws it: its season's own model, a packed mesh, or its shapes. */
  look: 'carbon' | 'encore' | 'mesh' | 'shapes' | 'competition'
  /** Stock assembly under a removable set of tread sleeves, for display only. */
  sleevesOver?: RobotSpec
  /** Suggested whole-system rate for this rig, if the operator hasn't chosen one. */
  physicsRate?: number
  loaded?: boolean
}
const { encore } = crescendo
const list: Robot[] = [
  { id: carbon.id, spec: carbon, from: '1414 · 2023', look: 'carbon' },
  { id: encore.id, spec: encore, from: '1414 · 2024', look: 'encore' },
  { id: atoll.id, spec: atoll, from: '1414 · 2025', look: 'mesh' },
  {
    id: atollSpring.id,
    spec: atollSpring,
    from: '2025 · prototype',
    look: 'mesh',
    physicsRate: 960,
  },
  {
    id: atollSleeves.id,
    spec: atollSleeves,
    from: '2025 · prototype',
    look: 'mesh',
    sleevesOver: atoll,
  },
  ...seasons.map(({ year, robot }): Robot => ({
    id: robot.id,
    spec: robot,
    from: String(year),
    look: robot.mesh ? 'mesh' : 'competition',
  })),
  // Keep the original two-shaft hopper available for saved recordings.
  { id: peregrine.id, spec: peregrine, from: '2026 · prototype', look: 'competition' },
  { id: loft.id, spec: loft, from: '2026 · prototype', look: 'competition' },
  { id: loftRDrive.id, spec: loftRDrive, from: '2026 · prototype', look: 'competition' },
  ...Object.values(visitors)
    .sort((a, b) => a.team - b.team)
    .map((spec): Robot => ({ id: spec.id, spec, from: `${spec.team} · 2023`, look: 'mesh' })),
]
export const robots: ReadonlyMap<string, Robot> = new Map(list.map((r) => [r.id, r]))

/** Built-in comparisons use the exact same command layout and initial pose.
 * A local design that happens to have the same name keeps its own hardware. */
export function comparison(robot: Robot) {
  if (robot.spec === atoll)
    return { robot: robots.get(atollSleeves.id)!, label: 'Replay with 3/32″ sleeves' }
  if (robot.spec === atollSleeves)
    return { robot: robots.get(atoll.id)!, label: 'Replay with stock wheels' }
}

/** `floor cone` and `ground:cone` read better as sentences. */
export function poseName(id: string) {
  const text = id.replace(/[:_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
  return text[0].toUpperCase() + text.slice(1)
}
/** Poses for this kind of piece first, then the rest. */
export function posesFor(spec: RobotSpec, piece: string) {
  const names = Object.keys(spec.poses)
  const known = spec.handles[piece] ?? []
  const other = new Set(Object.values(spec.handles).flat())
  const general = names.filter((n) => !other.has(n))
  const rest = names.filter((n) => other.has(n) && !known.includes(n))
  return { known: [...known], general, rest }
}
/** Pose that collects this piece from the carpet. A piece nobody planned for
 *  gets the last such pose, which on most robots holds the hand level. */
export function floorPose(spec: RobotSpec, piece: string) {
  const low = (n: string) => /floor|ground|intake|pick[ -]?up/i.test(n)
  return spec.handles[piece]?.find(low) ?? Object.keys(spec.poses).findLast(low)
}
export function restPose(spec: RobotSpec) {
  const names = Object.keys(spec.poses)
  return names.find((n) => /stow/i.test(n)) ?? names[0] ?? ''
}
/** How far ahead of the chassis a piece has to lie for a pose to land on it. */
export function reachOf(spec: RobotSpec, pose: string | undefined, piece: string) {
  if (pose === undefined || !spec.rollers.length) return (spec.halfLength ?? spec.half) + 0.5
  const links = solveLinks(spec, spec.poses[pose])
  const seat = spec.pockets.find((p) => p.piece === piece)
  if (seat && spec.handles[piece]?.includes(pose)) return mounted(links, seat).position.x
  const hubs = spec.rollers.map((r) => mounted(links, r).position.x)
  return hubs.reduce((a, b) => a + b, 0) / hubs.length
}
/** Wheel programs that are not named after a piece throw instead of releasing. */
export function programs(spec: RobotSpec, pieces: readonly string[]) {
  const all = programsOf(spec.rollers).filter((n) => !spec.manualStrokes?.includes(n))
  const throws = all.filter((n) => !pieces.includes(n) && !spec.handles[n])
  return { feed: all.filter((n) => !throws.includes(n)), throws }
}
export const jointNames = (spec: RobotSpec) => drivenJoints(spec).map((j) => poseName(j.id))

/** Robot files read from disk and from a setup use the same canonical reader.
 * A local Blob URL never travels in a setup. */
export function sameDesign(a: Robot, b: Robot) {
  if (a.spec === b.spec) return true
  if (a.id !== b.id || !a.loaded || !b.loaded) return false
  return (
    JSON.stringify({ ...a.spec, mesh: undefined }) ===
    JSON.stringify({ ...b.spec, mesh: undefined })
  )
}
