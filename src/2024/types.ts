import type { Policy, Strategy, Variant } from './strategy'
import type { fieldZone } from './zones'
import type { Body, Twist } from '../../shared/physics'
import type { Quat } from '../../shared/physics/rigid'
import type { Alliance, XZ } from './field'
import type { Match2024 } from './rules'

export type DecisionPoint = XZ & { label: string; chosen: boolean }
export type Landing = XZ & { id: number; at: number; bearing?: number }
export type Goal = 'speaker' | 'amp'
export type Aim = Goal | 'pass'
export type Mode2024 = 'auto' | 'manual'

export type Defense = Strategy | 'flex' | 'contain' | 'press' | 'mixed' | 'source' | 'raid' | 'off'
export type Role = 'cleanup' | 'passer' | 'defender' | 'stage' | 'cycler'

// Seconds on the match clock, measured from the start of Auto.
export type Rotation = Readonly<{ start: number; finish: number }>
export type Comms = 'classic' | 'instant' | 'noisy'
export type Difficulty = 'standard' | 'overpowered'
// Matched controls for the interception study. Both alliances get the same setting.
export type PassPolicy = 'original' | 'intercept' | 'adapt'
// The previous setting preserves the original camera and relay capabilities.
export type PassVision = 'area' | 'previous'
export type GameOptions = {
  passVision?: PassVision
  passPolicy?: PassPolicy
  /** Equal hardware for matched research controls and historical fixtures. */
  equalRobots?: boolean
  comms?: Comms
  difficulty?: Difficulty
  policy?: Policy
  opponentPolicy?: Policy
  rotation?: Rotation
  opponentRotation?: Rotation
  role?: Role
  defense?: Defense | 'random' | 'adaptive' // legacy rival links resolve to a seeded, fixed plan
  homeDefense?: Defense | 'adaptive'
  side?: Alliance
  seed?: number
  mode?: Mode2024
  traffic?: boolean
}

// Field velocity (m/s), yaw rate (rad/s). Aim takes the yaw axis only.
// Shooting without aim leaves the driver's heading in control.
export type Command2024 = Partial<Twist> & {
  intake?: boolean
  aim?: boolean
  preparePass?: Pick<ShotSolution, 'pitch' | 'speed'>
  shoot?: boolean
  target?: Aim
  amplify?: boolean
  climb?: boolean
}

export type Launch = XZ & {
  player: '1414' | 'P1' | 'P2' | 'R1' | 'R2' | 'R3'
  id: number
  target: Aim
  time: number
  zone: ReturnType<typeof fieldZone>
  driveSpeed: number
  scored?: Goal
  intercepted?: boolean
  receivedBy?: Launch['player']
}

/** A Note as it is in the physics world. Nothing outside notes.ts writes to it. */
export type Note = XZ & {
  id: number
  /** Piece in the physics world. */
  piece: number
  /** `out` left the field and was picked up by the people beside it. */
  state: 'floor' | 'intake' | 'held' | 'feed' | 'flight' | 'scored' | 'out'
  y: number
  vx: number
  vy: number
  vz: number
  rotation: Quat
  /** How each segment of the foam is turned from the frame above. */
  bend?: readonly number[]
  asleep?: boolean
  scoredFor?: Alliance
}

// Desired chassis heading, elevation above the rearward (-X) axis, tread speed of
// the flywheels and seconds in the air.
export type ShotSolution = {
  yaw: number
  pitch: number
  speed: number
  time: number
  reachable: boolean
}

// The controller receives odometry, sensors, the scoreboard and observations.
// No live references to the other bodies, the note inventory or their routes.
export type AutoView = {
  pullback?: XZ
  cleanupVariant?: Variant
  roam?: boolean
  resupply?: boolean
  ampOwner?: boolean
  waitForCharge?: boolean
  // Assigned passers for automatic amplification. A pair of independent
  // scorers has no dedicated supplier until it commits to a relay.
  suppliers?: 0 | 1 | 2
  receive?: XZ & { standby?: boolean }
  landings?: readonly Landing[]
  variation?: number
  time: number
  side: Alliance
  seed: number
  robot: Body
  notes: readonly (XZ & { id: number })[]
  peers: readonly (XZ & { vx: number; vz: number })[]
  held: Note['state'] | undefined
  ready: boolean
  target: Aim
  traffic: boolean
  canClimb: boolean
  autoAmplify: boolean
  passes: number
  passTarget: XZ
  margin: number
  solution: ShotSolution
  match: Readonly<Match2024>
}
