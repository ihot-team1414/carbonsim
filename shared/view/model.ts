import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

type Parent = T.Object3D
function group(parent: Parent, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
function physical(
  color: number,
  metalness = 0,
  roughness = 0.55,
  other: T.MeshStandardMaterialParameters = {},
) {
  return new T.MeshStandardMaterial({ color, metalness, roughness, ...other })
}
function mesh(
  parent: Parent,
  geometry: T.BufferGeometry,
  material: T.Material,
  x = 0,
  y = 0,
  z = 0,
) {
  const m = new T.Mesh(geometry, material)
  m.position.set(x, y, z)
  parent.add(m)
  m.castShadow = m.receiveShadow = true
  return m
}
function box(
  parent: Parent,
  m: T.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r = 0,
) {
  return mesh(
    parent,
    r ? new RoundedBoxGeometry(w, h, d, 3, r) : new T.BoxGeometry(w, h, d),
    m,
    x,
    y,
    z,
  )
}
function cylinder(
  parent: Parent,
  m: T.Material,
  x: number,
  y: number,
  z: number,
  r: number,
  l: number,
  axis = 'z',
  top = r,
) {
  const o = mesh(parent, new T.CylinderGeometry(top, r, l, 40), m, x, y, z)
  if (axis === 'z') o.rotation.x = Math.PI / 2
  if (axis === 'x') o.rotation.z = Math.PI / 2
  return o
}
// Build small opaque details that move together, then draw them once per
// material. The vertices are baked into the parent's frame.
function batch(parent: Parent, build: (parts: T.Group) => void) {
  const parts = new T.Group()
  build(parts)
  const batches = new Map<T.Material, T.BufferGeometry[]>()
  for (const part of parts.children as T.Mesh<T.BufferGeometry, T.Material>[]) {
    part.updateMatrix()
    // Rounded boxes have no index. Merging needs every part to match.
    const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry
    if (!batches.has(part.material)) batches.set(part.material, [])
    batches.get(part.material)!.push(g.applyMatrix4(part.matrix))
  }
  for (const [material, shapes] of batches) mesh(parent, mergeGeometries(shapes), material)
}
function texture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  draw(cv.getContext('2d')!)
  const map = new T.CanvasTexture(cv)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return map
}
function noise(size: number) {
  const map = texture(size, size, (ctx) => {
    const px = ctx.createImageData(size, size)
    let seed = 813
    for (let i = 0; i < px.data.length; i += 4) {
      seed = (seed * 16807) % 2147483647
      const c = (seed % 126) + 126
      px.data.set([c, c, c, 255], i)
    }
    ctx.putImageData(px, 0, 0)
  })
  map.colorSpace = T.NoColorSpace
  map.wrapS = map.wrapT = T.RepeatWrapping
  return map
}
function shadow(parent: Parent, w: number, d: number, strength: number, y = 0.002) {
  const map = texture(128, 128, (ctx) => {
    const r = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    r.addColorStop(0, '#000')
    r.addColorStop(0.56, 'rgba(0,0,0,.68)')
    r.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = r
    ctx.fillRect(0, 0, 128, 128)
  })
  const m = new T.Mesh(
    new T.PlaneGeometry(w, d),
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      opacity: strength,
      depthWrite: false,
      color: 0x090b0c,
    }),
  )
  m.rotation.x = -Math.PI / 2
  m.position.y = y
  parent.add(m)
  return m
}
const steel = physical(0xd5d6d7, 0.68, 0.29),
  rubber = physical(0x141416, 0.02, 0.79),
  blue = physical(0x204b88, 0.62, 0.39)
const black = physical(0x19191a, 0.06, 0.5),
  machined = physical(0xe5e5e4, 0.72, 0.24)

export function robotMaterials(): Record<string, T.MeshStandardMaterial> {
  return {
    steel,
    plate: physical(0xd1d1d1, 0.62, 0.32),
    machined,
    sprocket: physical(0x131313, 0.28, 0.36),
    printed: physical(0x171717, 0.02, 0.61),
    belt: rubber,
    dark: black,
    iron: physical(0xbababc, 0.65, 0.38),
    tread: physical(0x141618, 0.03, 0.85),
  }
}

export {
  group,
  physical,
  mesh,
  box,
  cylinder,
  batch,
  texture,
  noise,
  shadow,
  steel,
  black,
  blue,
  machined,
  rubber,
}
export type { Parent }
