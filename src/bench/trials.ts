// Each entry builds a fresh setup. The bench replays these like a user's
// recording, including saving, inspecting a contact and taking over mid-run.
import { springTrial } from '../2025/springTrial'
import { placementTrial } from '../2025/placement'
import { reefBranch, type BranchLevel } from '../2025/reef'
import { algaeTrial, coralTrial, reefPickup } from '../2025/trial'
import { robots } from './robots'
import { restore, type Sample, type Setup } from './setup'
import stationary from './recordings/loft.json'
import moving from './recordings/loft-contact.json'
import rising from './recordings/loft-rising.json'
import driven from './recordings/loft-r-drive.json'

type Example = {
  id: string
  name: string
  create: () => Setup
}
const atoll = robots.get('atoll')!
function branch(level: BranchLevel, side: 1 | -1): Example {
  const offset = reefBranch(level, side).tip[0] - reefBranch(level).tip[0]
  return {
    id: 'atoll-' + level.toLowerCase() + (side === 1 ? '' : '-left'),
    name: level + (side === 1 ? ' right' : ' left'),
    create: () => ({
      ...placementTrial(level, offset),
      robot: atoll,
      piece: 'coral',
      place: '2025',
      pose: 'pickup',
      invented: [],
    }),
  }
}

const levels = ['L4', 'L3', 'L2'] as const
export const reefTrials = levels.flatMap((level) => [branch(level, -1), branch(level, 1)])
export const pickupTrials: Example[] = (['low', 'high'] as const).map((level) => ({
  id: 'atoll-algae-' + level,
  name: level === 'low' ? 'Low Algae pickup' : 'High Algae pickup',
  create: () => ({
    ...reefPickup(level),
    robot: atoll,
    piece: 'algae',
    place: '2025',
    pose: '',
    invented: [],
  }),
}))
export const targetTrials: Example[] = (['net', 'processor'] as const).map((target) => ({
  id: 'atoll-' + target + '-target',
  name: target === 'net' ? 'Shoot into the Net' : 'Feed the Processor',
  create: () => ({
    ...algaeTrial(target, true),
    robot: atoll,
    piece: 'algae',
    place: target === 'net' ? '2025-net' : '2025-processor',
    pose: 'algae_low',
    invented: [],
  }),
}))
export const handlingTrials: Example[] = [
  {
    id: 'atoll',
    name: 'Coral pickup and handoff',
    create: () => ({
      ...coralTrial(),
      robot: atoll,
      piece: 'coral',
      place: 'empty',
      pose: 'pickup',
      invented: [],
    }),
  },
  ...(['net', 'processor'] as const).map((target): Example => ({
    id: 'atoll-' + target,
    name: target === 'net' ? 'Algae net shot' : 'Algae processor release',
    create: () => ({
      ...algaeTrial(target),
      robot: atoll,
      piece: 'algae',
      place: 'empty',
      pose: 'algae_low',
      invented: [],
    }),
  })),
]
// Recorded controller inputs and initial poses only. Replaying with another
// sample deliberately uses the same feed timing even if a ball stalls.
export const loftTrials: Example[] = (
  [
    ['loft', 'Stationary volley', stationary],
    ['loft-contact', 'Moving volley', moving],
    ['loft-rising', 'Rising pair', rising],
    ['loft-r-drive', 'Geared shooter', driven],
  ] as const
).map(([id, name, data]) => ({
  id,
  name,
  create() {
    const setup = restore(data)
    if (typeof setup === 'string') throw new Error(setup)
    return setup
  },
}))
export function springSetup(
  { start, run }: ReturnType<typeof springTrial>,
  sample?: Sample,
): Setup {
  const robot = robots.get('atoll-spring')!
  return {
    start,
    run,
    robot,
    piece: 'coral',
    place: '2025',
    pose: 'pickup',
    invented: [],
    sample: { mode: 'nominal', seed: 0, physicsRate: robot.physicsRate, ...sample },
  }
}

export const springTrials: Example[] = levels.map((level) => ({
  id: 'atoll-spring-' + level.toLowerCase(),
  name: 'Loose ' + level,
  create: () => springSetup(springTrial(level)),
}))
export const atollTrials = [...reefTrials, ...pickupTrials, ...targetTrials, ...handlingTrials]
export const trials = [...atollTrials, ...springTrials, ...loftTrials]
export function trialSetup(id: string | null, sample?: Sample | null) {
  const setup = trials.find((trial) => trial.id === id)?.create()
  // Enable wheel support, recoil, flex and swept contacts even in a
  // deterministic design check. Only recordings without a sample are legacy.
  if (setup && sample !== null) {
    const base = setup.sample ?? { mode: 'nominal', seed: 0 }
    setup.sample = sample ? { ...base, ...sample } : base
  }
  return setup
}
