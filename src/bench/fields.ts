// Places to test on. Each keeps its season's own coordinates.
import { compileFieldPackage, readFieldPackage } from '../../shared/game/fieldPackage'
import type { GameField } from '../../shared/game'
import { surfaces } from '../../shared/materials'
import type { Base } from '../../shared/physics'
import { cos, emptyField, sin, turn, type FieldJoint, type Vec3 } from '../../shared/physics/rigid'
import type { TrialField } from '../../shared/trial'
import * as power from '../2018/dimensions'
import { portal } from '../2018/stations'
import { hab, middle, rocket, ship, stations } from '../2019/layout'
import { fenders, hangarAxis, hangarDepth, hub, terminal } from '../2022/layout'
import {
  FIELD_CENTER_X,
  FIELD_CENTER_Z,
  FIELD_MAX_X,
  FIELD_MAX_Z,
  FIELD_MIN_X,
  FIELD_MIN_Z,
} from '../2023/fieldLayout'
import { field as chargedUp } from '../2023/pieces'
import { AMPS, FIELD, LENGTH, SOURCES, SPEAKERS, WIDTH } from '../2024/field'
import { field as crescendo } from '../2024/pieces'
import { placementTrial } from '../2025/placement'
import { algaeStart } from '../2025/trial'
import * as rebuilt from '../2026/measurements'
import { clearOfHub, HubPassages } from '../2026/hub'
import { practiceFields } from './seasons'

/** Where a robot can start, and whether its piece begins ahead of it on the
 *  carpet, in its hand, or in a feeder whose name starts like this. */
export type Spot = Base & { piece?: 'hand' | (string & {}) }
export type FieldId = 'empty' | '2023' | '2024' | keyof typeof practiceFields
type PlaceDetails = TrialField & {
  name: string
  game: string
  center: { x: number; z: number }
  /** Look across a nearby practice target instead of through its back wall. */
  observer?: { eye: Vec3; target: Vec3; station?: { robot: string; radius: number } }
  /** The first is the default. */
  spots: Readonly<Record<string, Spot>>
}
type BuiltinPlace = PlaceDetails & { id: FieldId }
export type ImportedPlace = ReturnType<typeof compileFieldPackage> &
  Pick<PlaceDetails, 'observer'> & { id: 'local'; game: string }
export type Place = BuiltinPlace | (PlaceDetails & ImportedPlace)

/** A local field belongs to its setup. Loading another never replaces it. */
export type FieldChoice = FieldId | ImportedPlace

export function fieldOf(choice: FieldChoice): Place {
  return typeof choice === 'string' ? places[choice] : choice
}

export function localField(value: unknown): ImportedPlace {
  const field = compileFieldPackage(readFieldPackage(value))
  const place: ImportedPlace = { ...field, id: 'local', game: 'Local field' }
  // View a practice opening from the approach side so both jambs are visible.
  // Full fields, moving targets and vertical shots keep the normal robot view.
  const sensor = field.sensors?.length === 1 && field.sensors[0]
  if (sensor && sensor.type === 'passage' && !sensor.fixture) {
    const gate = sensor.gates[0]
    const [x, y, z] = gate.at
    const [nx, ny, nz] = gate.normal
    const start = Object.values(field.spots)[0]
    if (start && Math.abs(ny) < 0.1 && Math.hypot(x - start.x, z - start.z) < 2.5) {
      const half = 'radius' in gate ? gate.radius : Math.hypot(...gate.half)
      place.observer = {
        eye: [-1.65 * nx - 3.2 * nz, 1.5, 3.2 * nx - 1.65 * nz],
        target: [(x + start.x) / 2, (y + half + 0.05) / 2, (z + start.z) / 2],
      }
    }
  }
  return place
}

// Keep the field's contacts and goals. The bench supplies its own piece
// catalog and 120 Hz clock, and the renderer handles the decorative details.
function venue(id: keyof typeof practiceFields, spots: BuiltinPlace['spots']): BuiltinPlace {
  const {
    name,
    field,
    sensors,
    joints,
  }: { name: string; field: GameField; joints?: readonly FieldJoint[] } & Pick<
    TrialField,
    'sensors'
  > = practiceFields[id]
  const { feeders, regions, robot, walls } = field
  const jointed = new Map(joints?.map((j) => [j.id, j]))
  const fixtures = field.fixtures?.map((f) => {
    const joint = jointed.get(f.id)
    return joint ? { ...f, joint } : f
  })
  const [left, right, near, far] = walls.bounds
  const physics = {
    fixtures,
    feeders,
    regions,
    robot,
    surfaces: { ...surfaces, ...field.surfaces },
  }
  return {
    id,
    name,
    game: id.startsWith('2025') ? '2025 practice' : `${id} field`,
    physics,
    sensors,
    walls,
    center: { x: (left + right) / 2, z: (near + far) / 2 },
    spots,
  }
}

// Stand off from a face whose local +X points out onto the carpet.
function facing({ x, z, yaw }: Base, distance: number, piece?: Spot['piece']): Spot {
  return {
    x: x + distance * cos(yaw),
    z: z + distance * sin(yaw),
    yaw: yaw > 0 ? yaw - Math.PI : yaw + Math.PI,
    piece,
  }
}

const corner = portal('blue', -1)
const loading = stations[0]
const fender = { ...hub, yaw: fenders[2] }
const side = { x: 8.2705, z: 4.0081 }
const grid = 6.8926 // front edge, from the centre
const at = (x: number, z: number, degrees: number, piece?: Spot['piece']): Spot => ({
  x: FIELD_CENTER_X + x,
  z: FIELD_CENTER_Z + z,
  yaw: (degrees * Math.PI) / 180,
  piece,
})
// [from, to] in X and Z from the centre, on both halves of the field.
const both = (x0: number, x1: number, z0: number, z1: number) =>
  [1, -1].map(
    (s) =>
      [
        FIELD_CENTER_X + Math.min(s * x0, s * x1),
        FIELD_CENTER_X + Math.max(s * x0, s * x1),
        FIELD_CENTER_Z + z0,
        FIELD_CENTER_Z + z1,
      ] as const,
  )

export const places: Record<FieldId, BuiltinPlace> = {
  empty: {
    id: 'empty',
    name: 'Empty carpet',
    game: 'No field',
    physics: emptyField,
    walls: { bounds: [-11, 11, -4.4, 4.4] },
    center: { x: 0, z: 0 },
    spots: { 'Open carpet': { x: -0.7, z: 0, yaw: 0 } },
  },
  '2018': venue('2018', {
    'Open carpet': { x: 2.5, z: 1.08, yaw: 0 },
    Switch: {
      x: power.switchX - 1.6,
      z: power.center + power.switchEdge - power.trayHalfZ,
      yaw: 0,
      piece: 'hand',
    },
    Scale: {
      x: power.mid - 1.6,
      z: power.center + power.scaleEdge - 0.26,
      yaw: 0,
      piece: 'hand',
    },
    Exchange: { x: 1.2, z: power.exchangeZ('blue'), yaw: Math.PI, piece: 'hand' },
    Portal: facing(corner, 2.05, corner.id),
    Platform: { x: 5.8, z: power.center + 0.72, yaw: 0, piece: 'hand' },
  }),
  '2019': venue('2019', {
    'Open carpet': { x: 7, z: 6.2, yaw: 0 },
    'Cargo ship': { x: ship.bow - 1.3, z: middle + ship.span / 2, yaw: 0, piece: 'hand' },
    Rocket: { x: rocket.x, z: rocket.edge + 1.2, yaw: -Math.PI / 2, piece: 'hand' },
    'Loading station': facing(loading, 2, loading.id),
    'HAB approach': { x: hab.line + 1.1, z: middle, yaw: Math.PI, piece: 'hand' },
  }),
  '2022': venue('2022', {
    'Open carpet': { x: 4.65, z: 6.8, yaw: 0 },
    'Upper Hub': facing(fender, 4, 'hand'),
    'Lower Hub': facing(fender, 1.95, 'hand'),
    // Stage the piece on the field side of the human player's return ramp.
    Terminal: facing(terminal('blue'), 2.2),
    Hangar: { x: hangarDepth + 1.1, z: hangarAxis, yaw: Math.PI, piece: 'hand' },
  }),
  '2023': {
    id: '2023',
    name: 'Charged Up',
    game: '2023 field',
    physics: chargedUp,
    walls: {
      bounds: [FIELD_MIN_X, FIELD_MAX_X, FIELD_MIN_Z, FIELD_MAX_Z],
      obstacles: [
        ...both(grid, side.x, -side.z, 1.4842),
        ...both(4.911, grid, 1.479, 1.492),
        ...both(7.951, side.x, 1.5257, 3.961),
      ],
    },
    center: { x: FIELD_CENTER_X, z: FIELD_CENTER_Z },
    spots: {
      'Open carpet': at(-0.7, 1.6, 0),
      Grid: at(6.35, -0.7014, 0, 'hand'),
      'Single substation': at(-5.9555, 2.6, 90, 'blue chute'),
      'Double substation': at(-6.3, 1.9144, 180, 'blue shelf 1'),
      'Charge station': at(2.3, -1.2645, 0, 'hand'),
    },
  },
  '2024': {
    id: '2024',
    name: 'Crescendo',
    game: '2024 field',
    physics: crescendo,
    walls: FIELD,
    center: { x: LENGTH / 2, z: WIDTH / 2 },
    spots: {
      'Open carpet': { x: LENGTH / 2 - 1.3, z: WIDTH / 2 + 0.84, yaw: 0 },
      Speaker: { x: 1.4, z: SPEAKERS.blue.z, yaw: 0, piece: 'hand' },
      Amp: { x: AMPS.blue.x, z: 0.52, yaw: -Math.PI / 2, piece: 'hand' },
      Source: {
        x: SOURCES.blue.feed.x - 0.8,
        z: SOURCES.blue.feed.z - 1.4,
        yaw: Math.atan2(1.4, 0.8),
        piece: 'blue source 2',
      },
    },
  },
  '2025': {
    ...venue('2025', {
      'Open carpet': { x: -0.75, z: 1.5, yaw: 0 },
      Reef: placementTrial().start.robot,
    }),
    observer: { eye: [3.45, 1.52, 1.75], target: [0, 0.96, 0] },
  },
  '2025-net': {
    ...venue('2025-net', {
      'Open carpet': { x: -0.75, z: 2.25, yaw: 0 },
      'Near rail': { ...algaeStart('net'), piece: 'hand' },
    }),
    observer: { eye: [3.65, 2.65, 1.85], target: [0, 1.46, 0.1] },
  },
  '2025-processor': {
    ...venue('2025-processor', {
      'Open carpet': { x: -0.75, z: 2.25, yaw: 0 },
      'Face plate': { ...algaeStart('processor'), piece: 'hand' },
    }),
    observer: { eye: [2.95, 1.62, 2.1], target: [0, 0.68, 0.25] },
  },
  '2026': {
    counter: () => new HubPassages((side) => (side === 'blue' ? 'Blue Hub' : 'Red Hub')),
    clearAir: clearOfHub,
    observer: {
      target: [rebuilt.hub - 1.23, 1.94, rebuilt.center + 0.6],
      eye: [1.45, 1.05, 4.0],
      station: { robot: 'loft', radius: 2.6 },
    },
    ...venue('2026', {
      'Open carpet': { x: rebuilt.length / 2 - 1.15, z: rebuilt.center, yaw: 0 },
      Hub: { x: 2.46, z: rebuilt.center, yaw: 0, piece: 'hand' },
      Depot: { x: 2.62, z: rebuilt.depot, yaw: Math.PI },
      Outpost: { x: 2.05, z: rebuilt.outpost, yaw: Math.PI, piece: 'blue-outpost-2' },
      Bump: {
        x: rebuilt.hub - 1.6,
        z: (rebuilt.bumpStart + rebuilt.center - rebuilt.halfHub) / 2,
        yaw: 0,
        piece: 'hand',
      },
      Trench: { x: rebuilt.hub - 1.6, z: rebuilt.trench / 2, yaw: 0, piece: 'hand' },
      // Back up to put a rear hook against the rungs.
      Tower: { x: rebuilt.barX + 1.1, z: rebuilt.tower, yaw: 0, piece: 'hand' },
    }),
  },
}
export const fieldIds: readonly FieldId[] = [
  'empty',
  ...Object.values(places)
    .map(({ id }) => id)
    .filter((id) => id !== 'empty'),
]
export const upright = (yaw: number) => turn([0, 1, 0], -yaw)
