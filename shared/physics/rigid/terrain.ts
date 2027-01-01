// Ramps, decks and plates described by their top face. Robots drive on the
// resulting solids like on any other part of the field.
import { Reader } from '../../robot/reader'
import { multiply, turn, type Vec3 } from './math'
import type { Fixture } from './types'

/** Metres and radians. The pivot is the centre of the TOP, not the box.
 * Length is measured up the slope, width across it and thickness normal to it. */
export type TerrainPanel = {
  id: string
  at: Vec3
  length: number
  width: number
  thickness: number
  yaw?: number
  pitch?: number
  surface?: string
}
const maxTilt = Math.PI / 4
const keys = ['at', 'yaw', 'pitch', 'id', 'length', 'width', 'thickness', 'surface']

/** Parse data only. The field package owns the material and fixture namespaces. */
export function readTerrain(value: unknown): TerrainPanel[] {
  const r = new Reader(true)
  const ids = new Set<string>()
  const panels = r.list(value, 'terrain', 256, (item, path) => {
    const source = r.object(item, path)
    for (const key of Object.keys(source))
      if (!keys.includes(key)) r.say('Unknown setting ' + path + '.' + key)
    const name = (key: string) => {
      const id = r.name(source[key], path + '.' + key)
      if (id.length > 128) r.say(path + '.' + key + ' exceeds 128 characters')
      return id
    }
    const id = name('id')
    if (ids.has(id)) r.say('Duplicate terrain id ' + id + ' at ' + path)
    ids.add(id)
    const size = (key: string) => r.number(source[key], path + '.' + key, 0.0002, 100)
    const angle = (key: 'yaw' | 'pitch', most: number) =>
      source[key] === undefined
        ? {}
        : { [key]: r.number(source[key], path + '.' + key, -most, most) }
    return {
      id,
      at: r.vector(source.at, path + '.at', -100, 100),
      ...angle('yaw', 2 * Math.PI),
      ...angle('pitch', maxTilt),
      length: size('length'),
      width: size('width'),
      thickness: size('thickness'),
      ...(source.surface !== undefined && { surface: name('surface') }),
    }
  })
  if (r.problems.length) throw new Error(r.problems.join('\n'))
  return panels
}

/** The solids of these panels. As for a robot, pitch raises the +X end. */
export function terrainFixtures(input: readonly TerrainPanel[]): Fixture[] {
  return readTerrain(input).map(
    ({ id, at, yaw = 0, pitch = 0, length, width, thickness, surface }) => ({
      id,
      at,
      rotation: multiply(turn([0, 1, 0], -yaw), turn([0, 0, 1], pitch)),
      parts: [
        {
          shape: { type: 'box', half: [length / 2, thickness / 2, width / 2] },
          at: [0, -thickness / 2, 0],
          ...(surface !== undefined && { surface }),
        },
      ],
    }),
  )
}
