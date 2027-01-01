import { expect, test } from 'bun:test'
import * as T from 'three'
import type { Detail, GameField } from '../shared/game'
import { turn } from '../shared/physics/rigid/math'
import { fieldCarpet, gamePhotos } from '../shared/view/gameHall'
import { carpetSize, ground } from '../shared/view/ground'
import { field as powerUp } from '../src/2018/field'
import { field as deepSpace } from '../src/2019/field'
import { field as rapidReact } from '../src/2022/field'
import { field as rebuilt } from '../src/2026/field'
import { hub, length } from '../src/2026/measurements'

// Sample the same centre-relative X/Z metre coordinates as ground.ts.
function sample(texture: T.DataTexture, x: number, z: number, channel = 0) {
  const { width, height, data } = texture.image
  const col = Math.floor((0.5 + x / carpetSize.x) * width)
  const row = Math.floor((0.5 - z / carpetSize.y) * height)
  return (data as Uint8Array)[4 * (row * width + col) + channel]
}

test('the shared stage has an offline slab and probe and decodable swatches', async () => {
  for (const path of [gamePhotos.floor, gamePhotos.probe]) {
    expect(path).toContain('/shared/view/hall/')
    expect(await Bun.file(path).slice(8, 12).text()).toBe('WEBP')
  }
  for (const url of [gamePhotos.light, gamePhotos.wear])
    expect(decodeURIComponent(url)).toStartWith('data:image/svg+xml,<svg')
})

const post: Detail = { shape: { type: 'box', half: [0.6, 0.18, 0.12] }, at: [1, 0.18, 0] }
function practice(x: number, z: number): GameField {
  return {
    walls: { bounds: [x - 4, x + 4, z - 3, z + 3] },
    fixtures: [
      { id: 'rack', at: [x + 2, 0, z], rotation: turn([0, 1, 0], -Math.PI / 2), parts: [post] },
    ],
    details: [
      {
        fixture: 'rack',
        at: [2.3, 0.1, 0],
        shape: { type: 'cylinder', radius: 0.2, halfHeight: 0.1 },
      },
    ],
  }
}

test('fixture and trim follow their local frame under translated bounds, with positive Z down', () => {
  const a = fieldCarpet(practice(0, 0)),
    b = fieldCarpet(practice(-17, 49))
  expect(sample(a.light, 2, 1.4)).toBeLessThan(65)
  expect(sample(a.light, 2, 2.3)).toBeLessThan(65)
  expect(sample(a.light, 2, -1.4)).toBeGreaterThan(170)
  expect(sample(a.light, 2.4, 1)).toBeGreaterThan(145)
  for (const key of ['light', 'wear'] as const) {
    expect(a[key].flipY).toBeFalse()
    expect(a[key].colorSpace).toBe(T.NoColorSpace)
    const one = a[key].image.data,
      two = b[key].image.data
    if (!one || !two) throw Error('Missing ' + key + ' texture data')
    expect(one).not.toBe(two)
    expect(Bun.hash(one)).toBe(Bun.hash(two))
  }
  a.dispose()
  b.dispose()
})

test('moving rigs, hidden colliders and flush carpet leave no permanent shadow', () => {
  const field = practice(0, 0)
  const { light, wear, dispose } = fieldCarpet({
    ...field,
    fixtures: [
      { ...field.fixtures[0], moving: true },
      { id: 'hidden', parts: [{ ...post, hidden: true }] },
      {
        id: 'floor',
        parts: [
          { shape: { type: 'box', half: [4, 0.025, 3] }, at: [0, -0.025, 0], surface: 'carpet' },
        ],
      },
    ],
  })
  for (const [x, z] of [
    [2, 1],
    [2, 2.3],
    [1, 0],
    [0, 0],
  ])
    expect(sample(light, x, z)).toBeGreaterThan(165)
  expect(sample(light, 0, 0)).toBeGreaterThan(sample(light, 0, 4))
  expect(wear.generateMipmaps).toBeTrue()
  expect(wear.minFilter).toBe(T.LinearMipmapLinearFilter)
  expect(wear.anisotropy).toBeGreaterThan(1)
  let disposed = 0
  for (const t of [light, wear]) t.addEventListener('dispose', () => disposed++)
  dispose()
  expect(disposed).toBe(2)
})

test('clear stock transmits light, a raised deck sees side lamps and a ring has an open centre', () => {
  const box = { type: 'box', half: [0.45, 0.16, 0.36] } as const
  const { light, dispose } = fieldCarpet({
    walls: { bounds: [-8, 8, -4, 4] },
    fixtures: [
      {
        id: 'samples',
        parts: [
          { shape: box, at: [-2, 0.16, -0.5], surface: 'polycarbonate' },
          { shape: box, at: [2, 0.16, -0.5], surface: 'steel' },
          { shape: box, at: [2, 1.6, 1], surface: 'steel' },
          {
            shape: { type: 'torus', radius: 0.58, tube: 0.1 },
            at: [0, 0.1, 1.5],
            surface: 'rubber',
          },
        ],
      },
    ],
  })
  const clear = sample(light, -2, -0.5)
  expect(clear).toBeGreaterThan(160)
  expect(clear).toBeLessThan(sample(light, 0, -0.5))
  expect(sample(light, 2, -0.5)).toBeLessThan(60)
  expect(sample(light, 2, 1)).toBeGreaterThan(135)
  expect(sample(light, 0, 1.5)).toBeGreaterThan(165)
  expect(sample(light, 0.58, 1.5)).toBeLessThan(90)
  dispose()
})

test('rubber, brushed pile and soiling vary independently and tyre marks stop at the boards', () => {
  const field = practice(0, 0)
  const before = [ground.groundLight.value, ground.groundWear.value]
  const carpet = fieldCarpet(field)
  const { wear } = carpet
  const low = [255, 255, 255],
    high = [0, 0, 0]
  for (let j = -28; j <= 28; j++)
    for (let i = -38; i <= 38; i++) {
      for (let c = 0; c < 3; c++) {
        const n = sample(wear, i / 10, j / 10, c)
        low[c] = Math.min(low[c], n)
        high[c] = Math.max(high[c], n)
      }
    }
  for (let i = -38; i <= 38; i++) expect(sample(wear, i / 10, 3.2)).toBeLessThan(20)
  expect(high[0]).toBeGreaterThan(100)
  expect(low[1]).toBeLessThan(110)
  expect(high[1]).toBeGreaterThan(145)
  expect(high[2] - low[2]).toBeGreaterThan(65)
  expect(ground.groundLight.value).toBe(before[0])
  expect(ground.groundWear.value).toBe(before[1])
  carpet.dispose()
})

for (const [fixture, field, x] of [
  ['Power Up platform', powerUp, 0],
  ['Deep Space cargo ship', deepSpace, 1.3],
  ['Rapid React hub', rapidReact, 0],
  ['Rebuilt hub', rebuilt, hub - length / 2],
] as const) {
  test(`the ${fixture} blocks the rig while the adjacent lane stays lit`, () => {
    const { light, dispose } = fieldCarpet(field)
    expect(sample(light, x, 0)).toBeLessThan(70)
    expect(sample(light, 2.5, 1.5)).toBeGreaterThan(150)
    dispose()
  })
}
