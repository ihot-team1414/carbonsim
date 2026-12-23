// Places to test on. Each keeps its season's own coordinates.
import { emptyField, turn, type Field, type Pose } from '../../shared/physics/rigid'
import type { Field as Walls } from '../../shared/physics/field'
import {
  FIELD_CENTER_X,
  FIELD_CENTER_Z,
  FIELD_MAX_X,
  FIELD_MAX_Z,
  FIELD_MIN_X,
  FIELD_MIN_Z,
} from '../2023/fieldLayout'
import { alliances, field as chargedUp, stationPoses } from '../2023/pieces'
import { stationTilts, terrainPose } from '../2023/terrain'
import { AMPS, FIELD, LENGTH, SOURCES, SPEAKERS, WIDTH } from '../2024/field'
import { field as crescendo } from '../2024/pieces'

type Base = { x: number; z: number; yaw: number }
/** Where a robot can start, and whether its piece begins ahead of it on the
 *  carpet, in its hand, or in a feeder whose name starts like this. */
export type Spot = Base & { piece?: 'hand' | (string & {}) }
export type FieldId = 'empty' | '2023' | '2024'
export type Place = {
  id: FieldId
  name: string
  game: string
  physics: Field
  walls: Walls
  center: { x: number; z: number }
  /** The first is the default. */
  spots: Readonly<Record<string, Spot>>
  /** Height and lean of a chassis here, and where that puts moving fixtures. */
  ground?: (body: Base & { mass: number }) => {
    y: number
    pitch: number
    roll: number
    moves: { id: string; pose: Pose }[]
  }
}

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

let level = ''
let moves: { id: string; pose: Pose }[] = []
export const places: Record<FieldId, Place> = {
  empty: {
    id: 'empty',
    name: 'Empty carpet',
    game: 'No field',
    physics: emptyField,
    walls: { bounds: [-11, 11, -4.4, 4.4] },
    center: { x: 0, z: 0 },
    spots: { 'Open carpet': { x: -0.7, z: 0, yaw: 0 } },
  },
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
    ground(body) {
      const tilts = stationTilts([body])
      const { height, pitch, roll } = terrainPose(body.x, body.z, body.yaw, tilts)
      const key = tilts.join()
      if (key !== level) {
        level = key
        moves = alliances.flatMap((name, i) => stationPoses(name, tilts[i]))
      }
      return { y: height, pitch, roll, moves }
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
}
export const upright = (yaw: number) => turn([0, 1, 0], -yaw)
