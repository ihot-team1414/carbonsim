import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { finish } from '../../../shared/view/fieldMaterials'
import { mesh } from '../../../shared/view'

// The simplified CAD leaves the motors and cameras as rough polyhedra, which is
// all you see from close by. Swap each for a turned body at the same centre.
// Positions are in the assembly frame, in metres.
type Kind = 'kraken' | 'drive' | 'steer' | 'camera'
type Part = { kind: Kind; at: [number, number, number]; yaw?: number }

const mirrored = (kind: Kind, x: number, y: number, z: number): Part[] => [
  { kind, at: [x, y, z] },
  { kind, at: [x, y, -z] },
]
const parts: Record<'base' | 'shooter', Part[]> = {
  base: [
    ...mirrored('kraken', 0.334, 0.2605, 0.26),
    ...mirrored('drive', 0.255, 0.124, 0.324),
    ...mirrored('drive', -0.255, 0.124, 0.324),
    ...mirrored('steer', 0.2225, 0.146, 0.2915),
    ...mirrored('steer', -0.2225, 0.146, 0.2915),
    { kind: 'camera', at: [-0.19, 0.227, 0.297], yaw: 2.36 },
    { kind: 'camera', at: [-0.19, 0.227, -0.297], yaw: -2.36 },
    { kind: 'camera', at: [0.151, 0.221, -0.295], yaw: -0.8 },
    { kind: 'camera', at: [0.151, 0.227, 0.295], yaw: 0.8 },
    { kind: 'camera', at: [-0.248, 0.234, 0], yaw: Math.PI },
  ],
  shooter: [
    ...mirrored('kraken', 0.0395, 0.2265, 0.128),
    ...mirrored('kraken', 0.3335, 0.2765, 0.124),
  ],
}
// Half extents that a leftover component has to fall inside to be replaced.
const reach: Record<Kind, [number, number, number]> = {
  kraken: [0.036, 0.034, 0.06],
  drive: [0.038, 0.05, 0.034],
  steer: [0.025, 0.028, 0.025],
  camera: [0.048, 0.03, 0.048],
}

/** Drop every connected piece of the mesh that sits inside a replaced part. */
export function withoutMotors(geometry: T.BufferGeometry, body: string) {
  const list = parts[body as keyof typeof parts]
  if (!list) return geometry
  const position = geometry.attributes.position
  const index = geometry.index!
  const weld = new Map<string, number>()
  const id = Array.from({ length: position.count }, (_, i) => {
    const key = [position.getX(i), position.getY(i), position.getZ(i)]
      .map((v) => Math.round(v * 2500))
      .join()
    if (!weld.has(key)) weld.set(key, weld.size)
    return weld.get(key)!
  })
  const parent = Array.from({ length: weld.size }, (_, i) => i)
  const find = (a: number) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]]
    return a
  }
  for (let i = 0; i < index.count; i += 3) {
    const a = find(id[index.getX(i)])
    parent[find(id[index.getX(i + 1)])] = a
    parent[find(id[index.getX(i + 2)])] = a
  }
  const boxes = new Map<number, T.Box3>()
  const p = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    const root = find(id[i])
    if (!boxes.has(root)) boxes.set(root, new T.Box3())
    boxes.get(root)!.expandByPoint(p.fromBufferAttribute(position, i))
  }
  const holders = list.map(({ kind, at }) => {
    const half = new T.Vector3(...reach[kind]).addScalar(0.002)
    const centre = new T.Vector3(...at)
    return new T.Box3(centre.clone().sub(half), centre.clone().add(half))
  })
  const gone = new Set<number>()
  for (const [root, box] of boxes) if (holders.some((h) => h.containsBox(box))) gone.add(root)
  const kept: number[] = []
  for (let i = 0; i < index.count; i += 3)
    if (!gone.has(find(id[index.getX(i)])))
      kept.push(index.getX(i), index.getX(i + 1), index.getX(i + 2))
  geometry.setIndex(kept)
  return geometry
}

const turned = (profile: [number, number][], segments = 40) =>
  new T.LatheGeometry(
    profile.map(([r, y]) => new T.Vector2(r, y)),
    segments,
  ).toNonIndexed()

/** Turned about Y with the output shaft toward +Y. Hard edges are doubled. */
function motor(radius: number, length: number, finned: boolean) {
  const h = length / 2,
    c = 0.0016
  const edge = (r: number, y: number): [number, number][] => [
    [r, y],
    [r, y],
  ]
  const can: [number, number][] = [
    [0, -h],
    ...edge(radius * 0.52, -h),
    ...edge(radius * 0.54, -h + 0.002),
    ...edge(radius - c, -h + 0.002),
    ...edge(radius, -h + 0.002 + c),
  ]
  if (finned)
    for (let i = 0; i < 9; i++) {
      const y = -h + length * (0.16 + 0.055 * i)
      can.push(...edge(radius, y), ...edge(radius - 0.0022, y + 0.0006))
      can.push(...edge(radius - 0.0022, y + 0.0036), ...edge(radius, y + 0.0042))
    }
  can.push(...edge(radius, h - 0.012), ...edge(radius * 0.965, h - 0.0115))
  can.push(...edge(radius * 0.965, h - 0.0085), ...edge(radius, h - 0.008))
  can.push(...edge(radius, h - c), ...edge(radius - c, h), ...edge(radius * 0.36, h))
  can.push(...edge(radius * 0.34, h + 0.0022), [0, h + 0.0022])
  return turned(can)
}
const screws = (radius: number, y: number, count: number, size = 0.0024) =>
  Array.from({ length: count }, (_, i) =>
    new T.CylinderGeometry(size, size, 0.0016, 8)
      .translate(
        radius * Math.cos(((i + 0.5) * 2 * Math.PI) / count),
        y,
        radius * Math.sin(((i + 0.5) * 2 * Math.PI) / count),
      )
      .toNonIndexed(),
  )
const block = (x: number, y: number, z: number, w: number, h: number, d: number) =>
  new T.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z)

/** Add the replacements to one body of the assembly. */
export function addMotors(group: T.Group, body: 'base' | 'shooter') {
  const housing: T.BufferGeometry[] = []
  const metal: T.BufferGeometry[] = []
  const glass: T.BufferGeometry[] = []
  const place = new T.Object3D()
  for (const { kind, at, yaw = 0 } of parts[body]) {
    place.position.set(...at)
    place.rotation.set(0, 0, 0)
    // The mechanism motors lie across the robot and face its centreline.
    if (kind === 'kraken') place.rotation.x = at[2] > 0 ? -Math.PI / 2 : Math.PI / 2
    if (kind === 'camera') place.rotation.y = -yaw
    place.updateMatrix()
    const put = (list: T.BufferGeometry[], ...shapes: T.BufferGeometry[]) =>
      list.push(...shapes.map((g) => g.applyMatrix4(place.matrix)))
    if (kind === 'camera') {
      put(housing, block(0, 0, 0, 0.022, 0.05, 0.078), block(-0.014, 0, 0, 0.008, 0.044, 0.07))
      put(
        housing,
        new T.CylinderGeometry(0.013, 0.0145, 0.012, 28)
          .toNonIndexed()
          .rotateZ(-Math.PI / 2)
          .translate(0.016, 0.004, 0),
      )
      put(
        glass,
        new T.SphereGeometry(0.0125, 24, 8, 0, 2 * Math.PI, 0, 0.75)
          .toNonIndexed()
          .rotateZ(-Math.PI / 2)
          .translate(0.0125, 0.004, 0),
      )
      for (const y of [-0.021, 0.021])
        for (const z of [-0.035, 0.035])
          put(
            metal,
            new T.CylinderGeometry(0.0018, 0.0018, 0.0014, 8)
              .toNonIndexed()
              .rotateZ(Math.PI / 2)
              .translate(0.0115, y, z),
          )
      continue
    }
    const [radius, length] =
      kind === 'kraken' ? [0.03, 0.108] : kind === 'drive' ? [0.0298, 0.092] : [0.0175, 0.048]
    put(housing, motor(radius, length, kind !== 'steer'))
    put(metal, ...screws(radius * 0.78, -length / 2 + 0.0026, kind === 'steer' ? 4 : 6))
    put(metal, ...screws(radius * 0.7, length / 2 + 0.0006, 6))
    put(
      metal,
      turned(
        [
          [0, length / 2],
          [0.004, length / 2],
          [0.004, length / 2 + 0.009],
          [0, length / 2 + 0.009],
        ],
        12,
      ),
    )
    // Lead-out for the power wires on the back shoulder.
    if (kind !== 'steer')
      put(housing, block(radius * 0.86, -length / 2 + 0.012, 0, 0.014, 0.018, 0.024))
  }
  const strip = (list: T.BufferGeometry[]) =>
    list.map((g) => {
      g.deleteAttribute('uv')
      return g
    })
  mesh(group, mergeGeometries(strip(housing)), finish('anodised', 0x15161a)).name =
    body + ' · motors'
  mesh(group, mergeGeometries(strip(metal)), finish('steel')).name = body + ' · motor hardware'
  if (glass.length) {
    const lens = new T.MeshPhysicalMaterial({ color: 0x05060a, roughness: 0.06, clearcoat: 1 })
    mesh(group, mergeGeometries(strip(glass)), lens).name = body + ' · lenses'
  }
}
