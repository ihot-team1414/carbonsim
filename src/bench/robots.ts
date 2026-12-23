// Every robot with a description, from either season, plus any loaded here.
import { drivenJoints, mounted, solveLinks, type RobotSpec } from '../../shared/robot'
import { carbon } from '../2023/pieces'
import { robots as visitors } from '../2023/robots'
import { robots as crescendo } from '../2024/robots'

export type Robot = {
  id: string
  spec: RobotSpec
  /** For the list, beside the name. */
  from: string
  /** What draws it: its season's own model, a packed mesh, or its shapes. */
  look: 'carbon' | 'encore' | 'mesh' | 'shapes'
  loaded?: boolean
}
const { encore } = crescendo
const list: Robot[] = [
  { id: carbon.id, spec: carbon, from: '1414 · 2023', look: 'carbon' },
  { id: encore.id, spec: encore, from: '1414 · 2024', look: 'encore' },
  ...Object.values(visitors)
    .sort((a, b) => a.team - b.team)
    .map((spec): Robot => ({ id: spec.id, spec, from: `${spec.team} · 2023`, look: 'mesh' })),
]
export const robots: ReadonlyMap<string, Robot> = new Map(list.map((r) => [r.id, r]))

/** `floor cone` and `ground:cone` read better as sentences. */
export function poseName(id: string) {
  const text = id.replace(':', ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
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
  const low = (n: string) => /floor|ground|intake/i.test(n)
  return spec.handles[piece]?.find(low) ?? Object.keys(spec.poses).findLast(low)
}
export function restPose(spec: RobotSpec) {
  const names = Object.keys(spec.poses)
  return names.find((n) => /stow/i.test(n)) ?? names[0] ?? ''
}
/** How far ahead of the chassis a piece has to lie for a pose to land on it. */
export function reachOf(spec: RobotSpec, pose: string | undefined, piece: string) {
  if (pose === undefined || !spec.rollers.length) return spec.half + 0.5
  const links = solveLinks(spec, spec.poses[pose])
  const seat = spec.pockets.find((p) => p.piece === piece)
  if (seat && spec.handles[piece]?.includes(pose)) return mounted(links, seat).position.x
  const hubs = spec.rollers.map((r) => mounted(links, r).position.x)
  return hubs.reduce((a, b) => a + b, 0) / hubs.length
}
/** Wheel programs that are not named after a piece throw instead of releasing. */
export function programs(spec: RobotSpec, pieces: readonly string[]) {
  const all = new Set(spec.rollers.flatMap((r) => Object.keys(r.strokes ?? {})))
  const throws = [...all].filter((n) => !pieces.includes(n) && !spec.handles[n])
  return { feed: [...all].filter((n) => !throws.includes(n)), throws }
}
export const jointNames = (spec: RobotSpec) => drivenJoints(spec).map((j) => poseName(j.id))
