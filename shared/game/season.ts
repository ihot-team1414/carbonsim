// The seam between a season and the common match viewer. A season is ordinary
// Bun code. No scene graph, browser, wall-clock time or other years live here.
import { Simulation, checkField, checkSolid } from '../physics/rigid'
import { materials, surfaces } from '../materials'
import type { SimulationSpec, PieceSpec, Fixture, Solid, Pose, Vec3 } from '../physics/rigid'
import { checkRobot, type RobotSpec } from '../robot'
import type { MaterialId } from '../materials'
import { estimatedTolerances } from '../physics/rigid/tolerances'
import type { PieceTolerance } from '../physics/rigid/variation'

export type Alliance = 'blue' | 'red'
export type GamePiece = {
  name: string
  spec: PieceSpec
  material: MaterialId
  /** Dimensionless property factors about the nominal design, by specimen. */
  tolerance?: PieceTolerance
  /** Full inspection bounds for stress trials. */
  limits?: PieceTolerance
  color?: number
  /** Surface detailing of an otherwise plain physics shape. */
  style?: 'cargo' | 'fuel' | 'powerCube' | 'hatch' | 'coral' | 'algae'
}
export type Finish = { surface?: MaterialId; color?: number; hidden?: boolean; light?: string }
export type GameFixture = Omit<Fixture, 'parts'> & {
  parts: readonly (Fixture['parts'][number] & Finish)[]
}
/** Additional visible parts in world coordinates, or local to the named fixture.
 * Keep the surfaces that touch a game piece in the actual fixture itself. */
export type Detail = Solid & Finish & { fixture?: string }
export type GameField = Omit<SimulationSpec, 'pieces' | 'fixtures'> & {
  fixtures: readonly GameFixture[]
  details?: readonly Detail[]
}
export type Input = {
  /** Field relative m/s and rad/s. Positive yaw turns +X toward +Z. */
  vx: number
  vz: number
  omega: number
  /** Level inputs held until the driver lets go. */
  intake: boolean
  eject: boolean
  assist: boolean
  /** A new selection once, only on the tick it changes. */
  pose?: string
  /** Optional season action while held, e.g. climb. */
  special: boolean
}
export const neutral: Input = {
  vx: 0,
  vz: 0,
  omega: 0,
  intake: false,
  eject: false,
  assist: false,
  special: false,
}
export type Score = {
  blue: number
  red: number
  phase: string
  /** Short live cue for the player, e.g. 'Charging shooter'. */
  status: string
  /** Up to three brief game-specific readouts. */
  stats?: readonly { label: string; value: string | number }[]
  /** Guidance marker, X/Y/Z in metres. */
  target?: Vec3
  /** Current local-to-world transforms of any moving field fixtures. */
  fixtures?: Readonly<Record<string, Pose>>
  lights?: Readonly<Record<string, number>>
}
export type MatchOptions = {
  seed: number
  /** When true the robot drives itself the entire game. */
  auto: boolean
}
export type GameMatch = {
  simulation: Simulation
  /** Blue driver in slot zero. Supply a side for every other slot too. */
  sides: readonly Alliance[]
  /** Commands and refereeing for exactly one simulation.world.dt. */
  step(input: Input): void
  score(): Score
  dispose(): void
}
export type Season = {
  year: number
  name: string
  /** Packed sRGB for the launch page and controls. */
  accent?: number
  /** Alliance on the minimum-X side of the venue. Defaults to blue. */
  blueAtLeft?: boolean
  /** A one-sentence goal and a short hint per action, for the controls. */
  objective: string
  controls: { intake: string; eject: string; assist: string; special?: string }
  /** Keys 1–9 in this order, each value a key of robot.poses. */
  poses: readonly string[]
  /** Time until manual controls engage, if the season starts with autonomous. */
  autoSeconds?: number
  /** Optional time included after the buzzer for scoring pieces in flight. */
  assessmentSeconds?: number
  duration: number
  field: GameField
  pieces: Readonly<Record<string, GamePiece>>
  robot: RobotSpec
  create(options: MatchOptions): GameMatch
}

/** The same field and pieces go to the referee, renderer and practice bench. */
function equipment(field: GameField, pieces: Season['pieces']): SimulationSpec {
  const { details: _, ...physics } = field
  return {
    ...physics,
    surfaces: { ...surfaces, ...field.surfaces },
    pieces: Object.fromEntries(Object.entries(pieces).map(([id, p]) => [id, p.spec])),
  }
}

/** A match seed fixes this particular field, hardware and supply of pieces.
 * Leave it out to reproduce a nominal engineering reference run. */
export function makeSimulation(field: GameField, pieces: Season['pieces'], seed?: number) {
  const spec = equipment(field, pieces)
  spec.portableMath = true
  if (seed !== undefined) {
    const profiles: Record<string, PieceTolerance> = {}
    for (const [id, p] of Object.entries(pieces)) if (p.tolerance) profiles[id] = p.tolerance
    spec.variation ??= { seed: seed >>> 0, profiles }
    spec.tolerances ??= estimatedTolerances(seed >>> 0)
    spec.sweptBalls ??= true
  }
  return new Simulation(spec)
}

/** Catch broken references before allocating the first world or loading WebGL. */
export function checkSeason(season: Season): string[] {
  const { field, robot, pieces, poses, autoSeconds = 0, assessmentSeconds = 0, duration } = season
  const issues = [...checkField(equipment(field, pieces)), ...checkRobot(robot)]
  const [x0, x1, z0, z1] = field.walls.bounds
  if (!field.walls.bounds.every(Number.isFinite) || x0 >= x1 || z0 >= z1)
    issues.push('Field bounds need finite, increasing X and Z ranges')
  if (!Number.isInteger(season.year) || !season.name.trim())
    issues.push('Expected a year and a season name')
  if (
    season.accent !== undefined &&
    (!Number.isInteger(season.accent) || season.accent < 0 || season.accent > 0xffffff)
  )
    issues.push('Expected an RGB accent from 0 to 0xffffff')
  if (
    ![autoSeconds, assessmentSeconds, duration].every(Number.isFinite) ||
    autoSeconds < 0 ||
    assessmentSeconds < 0 ||
    duration <= 0 ||
    autoSeconds + assessmentSeconds > duration
  )
    issues.push('Match duration must cover both autonomous and scoring assessment')
  const rate = field.rate ?? 120
  for (const seconds of [autoSeconds, assessmentSeconds, duration]) {
    const ticks = seconds * rate
    if (!Number.isSafeInteger(Math.round(ticks)) || Math.abs(ticks - Math.round(ticks)) > 1e-8) {
      issues.push('Match and phase lengths must span whole physics ticks')
      break
    }
  }
  for (const [kind, piece] of Object.entries(pieces)) {
    if (!piece.name.trim()) issues.push('Missing piece name for ' + kind)
    if (!Object.hasOwn(materials, piece.material))
      issues.push('Unknown piece material ' + piece.material + ' on ' + kind)
  }
  if (poses.length > 9 || new Set(poses).size !== poses.length)
    issues.push('Provide at most nine unique pose bindings')
  for (const pose of poses)
    if (!Object.hasOwn(robot.poses, pose)) issues.push('Unknown robot pose ' + pose)
  const fixtures = new Set(field.fixtures.map((f) => f.id))
  for (const [index, detail] of (field.details ?? []).entries()) {
    issues.push(...checkSolid(detail, 'details[' + index + ']'))
    if (detail.fixture !== undefined && !fixtures.has(detail.fixture))
      issues.push('Unknown fixture for field detail ' + detail.fixture)
    if (detail.surface !== undefined && !Object.hasOwn(materials, detail.surface))
      issues.push('Unknown detail material ' + detail.surface)
  }
  return issues
}
