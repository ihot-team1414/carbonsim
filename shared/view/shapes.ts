// Geometry in metres. Every axis of revolution runs along local Y.
import * as T from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { FieldRoller, Shape, Solid } from '../physics/rigid'
import { add } from '../physics/rigid/math'
import { solveLinks, type RobotSpec } from '../robot'
import { treadShape } from '../robot/treadGeometry'
import { createFrcMaterials } from './frcMaterials'
import { finish } from './fieldMaterials'
import { initialJoints, placeLinks, type WorldLinks } from './robotLinks'
import type { Team } from './traffic'

/** Compliant wheels share a local frame with their rigid fixture cores. */
export function fieldTreads(shaft: FieldRoller) {
  const { at, axis, wheels } = shaft
  const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...axis))
  return wheels.flatMap((offset, i) => {
    const band = shaft.treads?.[i]
    const { radius, width } = band ?? shaft
    const crown = band?.crown ?? shaft.crown
    const tread = (position: number, shape: Shape) => ({
      at: add(at, axis, position),
      rotation: [q.x, q.y, q.z, q.w] as const,
      shape,
      surface: band?.surface ?? shaft.surface ?? ('rubber' as const),
    })
    if (!crown) return [tread(offset, { type: 'cylinder', radius, halfHeight: width / 2 })]
    const halfHeight = width / 4
    return [
      tread(offset - halfHeight, {
        type: 'taper',
        bottom: radius - crown,
        top: radius,
        halfHeight,
      }),
      tread(offset + halfHeight, {
        type: 'taper',
        bottom: radius,
        top: radius - crown,
        halfHeight,
      }),
    ]
  })
}

export function geometryOf(shape: Shape): T.BufferGeometry {
  switch (shape.type) {
    case 'box': {
      const [x, y, z] = shape.half
      return shape.round
        ? new RoundedBoxGeometry(2 * x, 2 * y, 2 * z, 3, shape.round)
        : new T.BoxGeometry(2 * x, 2 * y, 2 * z)
    }
    case 'ball':
      return new T.SphereGeometry(shape.radius, 32, 20)
    case 'capsule':
      return new T.CapsuleGeometry(shape.radius, 2 * shape.halfHeight, 8, 32)
    case 'cylinder':
      return new T.CylinderGeometry(shape.radius, shape.radius, 2 * shape.halfHeight, 32)
    case 'taper':
      return new T.CylinderGeometry(shape.top, shape.bottom, 2 * shape.halfHeight, 32)
    case 'torus':
      return new T.TorusGeometry(shape.radius, shape.tube, 16, 48).rotateX(Math.PI / 2)
    case 'hull':
      return new ConvexGeometry(shape.points.map((p) => new T.Vector3(...p)))
  }
}

/** Sharp edges alone would leave a smooth ball invisible. Keep a few rings on
 * round parts and a single spoke on each cap to see a cylinder turning. */
export function outlineOf(shape: Shape) {
  if (shape.type === 'box' || shape.type === 'hull') {
    const surface = geometryOf(shape)
    const edges = new T.EdgesGeometry(surface, 1)
    surface.dispose()
    return edges
  }
  const points: number[] = []
  function ring(radius: number, y: number, turn?: T.Matrix4) {
    const point = new T.Vector3()
    for (let i = 0; i < 32; i++) {
      for (const k of [i, i + 1]) {
        const angle = (k * Math.PI) / 16
        point.set(radius * Math.cos(angle), y, radius * Math.sin(angle))
        if (turn) point.applyMatrix4(turn)
        points.push(point.x, point.y, point.z)
      }
    }
  }
  switch (shape.type) {
    case 'cylinder':
    case 'taper': {
      const h = shape.halfHeight
      const top = shape.type === 'cylinder' ? shape.radius : shape.top
      const bottom = shape.type === 'cylinder' ? shape.radius : shape.bottom
      ring(top, h)
      ring(bottom, -h)
      for (const sign of [-1, 1]) {
        points.push(sign * bottom, -h, 0, sign * top, h, 0)
        points.push(0, -h, sign * bottom, 0, h, sign * top)
      }
      points.push(0, h, 0, top, h, 0, 0, -h, 0, bottom, -h, 0)
      break
    }
    case 'ball':
      ring(shape.radius, 0)
      ring(shape.radius, 0, new T.Matrix4().makeRotationX(Math.PI / 2))
      ring(shape.radius, 0, new T.Matrix4().makeRotationZ(Math.PI / 2))
      break
    case 'torus':
      for (const sign of [-1, 1]) {
        ring(shape.radius + sign * shape.tube, 0)
        ring(shape.radius, sign * shape.tube)
      }
      break
    case 'capsule': {
      const surface = new T.CapsuleGeometry(shape.radius, 2 * shape.halfHeight, 3, 12)
      const edges = new T.EdgesGeometry(surface, 1)
      surface.dispose()
      return edges
    }
  }
  return new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(points, 3))
}

export function placeSolid<O extends T.Object3D>(
  object: O,
  { at = [0, 0, 0], rotation }: Omit<Solid, 'shape'>,
) {
  object.position.set(...at)
  if (rotation) object.quaternion.set(...rotation)
  return object
}

export type LinkedView = {
  root: T.Group
  pose(links: WorldLinks, treads: readonly number[], seconds: number): void
  dispose(): void
}

const up = new T.Vector3(0, 1, 0)
const line = (color: number, opacity: number) =>
  new T.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
  })

function linked(
  spec: RobotSpec,
  outline: boolean,
  alliance: Team['alliance'] = 'blue',
): LinkedView {
  const root = new T.Group()
  root.name = spec.name
  const links = new Map<string, T.Group>()
  for (const [name, pose] of solveLinks(spec, initialJoints(spec))) {
    const link = new T.Group()
    link.name = name
    link.position.copy(pose.position)
    link.quaternion.copy(pose.rotation)
    root.add(link)
    links.set(name, link)
  }
  const nodes = [...links.values()]
  // Own one geometry per distinct shape and one finish per surface. A second
  // robot can be removed independently, even while this one is still drawing.
  const geometries = new Map<string, T.BufferGeometry>()
  const materials = outline
    ? { plate: line(0xffffff, 0.42), shell: line(0x7fb0ff, 0.38), tread: line(0xffb74a, 0.95) }
    : {
        plate: finish('plate', 0xaab0b8),
        shell: finish('glass'),
        tread: finish('rubber', 0x2a2c30),
      }
  const paint = !outline && spec.colliders.some((c) => c.surface) ? createFrcMaterials() : undefined
  const pad = outline
    ? materials.plate
    : finish('plastic', alliance === 'red' ? 0xb51526 : 0x2456c4)
  function part(shape: Shape, material: T.Material) {
    const key = JSON.stringify(shape)
    let geometry = geometries.get(key)
    if (!geometry) {
      geometry = outline ? outlineOf(shape) : geometryOf(shape)
      geometries.set(key, geometry)
    }
    if (outline) {
      const lines = new T.LineSegments(geometry, material)
      lines.renderOrder = 20
      return lines
    }
    const mesh = new T.Mesh(geometry, material)
    mesh.castShadow = material !== materials.shell && !material.transparent
    mesh.receiveShadow = true
    mesh.layers.enable(1)
    return mesh
  }
  for (const c of spec.colliders) {
    const material =
      c.surface && paint
        ? paint.get(c.surface)
        : c.link === 'base' && c.at[1] < 0.16
          ? pad
          : materials.plate
    links.get(c.link)!.add(placeSolid(part(c.shape, material), c))
  }
  // A shell stops against the field and other arms. Pieces pass through it.
  for (const c of spec.shell ?? []) {
    const shell = placeSolid(part(c.shape, materials.shell), c)
    shell.name = 'Shell'
    links.get(c.link)!.add(shell)
  }
  if (!spec.colliders.some((c) => c.link === 'base')) {
    const bumper = part(
      { type: 'box', half: [spec.halfLength ?? spec.half, 0.0635, spec.half] },
      pad,
    )
    bumper.name = 'Bumper'
    bumper.position.y = 0.127
    links.get('base')!.add(bumper)
  }
  const shafts = spec.rollers.map((r) => {
    const shaft = placeSolid(new T.Group(), r)
    shaft.name = r.id
    links.get(r.link)!.add(shaft)
    const along = new T.Group()
    along.quaternion.setFromUnitVectors(up, new T.Vector3(...r.axis))
    shaft.add(along)
    for (const [i, at] of r.wheels.entries()) {
      const wheel = part(treadShape(r, i), materials.tread)
      wheel.position.y = at
      along.add(wheel)
    }
    return along
  })
  let disposed = false
  return {
    root,
    pose(world, treads, seconds) {
      placeLinks(root, nodes, world)
      for (let i = 0; i < shafts.length; i++) {
        const { inward, radius } = spec.rollers[i]
        shafts[i].rotateY((inward * treads[i] * seconds) / radius)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      root.removeFromParent()
      paint?.dispose()
      for (const geometry of geometries.values()) geometry.dispose()
      for (const material of new Set([pad, ...Object.values(materials)])) material.dispose()
    },
  }
}

/** The collision model, including field-only shells, in front of the CAD. */
export const robotOutline = (spec: RobotSpec) => linked(spec, true)

/** A working prototype before a mesh is available. */
export const robotShapes = (spec: RobotSpec, alliance?: Team['alliance']) =>
  linked(spec, false, alliance)
