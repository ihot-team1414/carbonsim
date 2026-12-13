import { zebraMatches } from '../src/zebra'
import { defaults, plan, GRID, BUMPER, laneZ } from '../src/motion'
import { nodeInfo } from '../src/match'
import { draw } from '../src/variation'
export const sf8 = zebraMatches.find((m) => m.match.endsWith('sf8m1'))!
export const witnesses = [
  {
    name: '1416/3',
    seed: 203310021,
    epoch: 51.024816142558386,
    goal: 7,
    origin: 6,
    old: 378650576,
  },
  {
    name: '1416/17',
    seed: 2014508515,
    epoch: 208.96135827950536,
    goal: 26,
    origin: 14,
    old: 3806301230,
  },
  {
    name: '4461/11',
    seed: 3356804635,
    epoch: 106.4120878595714,
    goal: 16,
    origin: 5,
    old: 3939778543,
  },
  { name: 'direct', seed: 1416, epoch: 106.1, goal: 7, origin: 6, old: 378650576 },
  {
    name: 'pulley',
    seed: 1407971224,
    epoch: 213.35411721406487,
    goal: 7,
    origin: 6,
    old: 378650576,
  },
]
export function witness({ seed, epoch, goal, origin, old }: (typeof witnesses)[number]) {
  const node = nodeInfo(origin)
  const p = plan(
    {
      ...defaults,
      ...nodeInfo(goal),
      piece: 'cube',
      toss: true,
      distance: 0.8,
      seed,
      gap: 0.064 * draw(seed, 4) ** 2,
    },
    {
      mode: 'cycle',
      x: GRID - BUMPER - 0.064 * draw(old, 4) ** 2,
      z: laneZ(node.section, node.col),
      yaw: 0,
    },
  )
  const peers = (t: number) =>
    sf8.teams.slice(1).map((_, i) => sf8.pose(i + 1, epoch + (t - p.feedStart)))
  return { p, peers }
}
