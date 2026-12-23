// What the physics sees: colliders as outlines and wheels as rings. The same
// shapes, filled in, stand in for a robot that came without a mesh.
import * as T from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Pose, Shape, Solid } from '../../../shared/physics/rigid'
import { finish } from '../../../shared/view/fieldMaterials'
import type { RobotSpec } from '../../../shared/robot'

export function geometryOf(shape: Shape): T.BufferGeometry {
  switch (shape.type) {
    case 'box': {
      const [x, y, z] = shape.half
      return shape.round
        ? new RoundedBoxGeometry(2 * x, 2 * y, 2 * z, 3, shape.round)
        : new T.BoxGeometry(2 * x, 2 * y, 2 * z)
    }
    case 'ball':
      return new T.SphereGeometry(shape.radius, 24, 16)
    case 'capsule':
      return new T.CapsuleGeometry(shape.radius, 2 * shape.halfHeight, 6, 20)
    case 'cylinder':
      return new T.CylinderGeometry(shape.radius, shape.radius, 2 * shape.halfHeight, 28)
    case 'taper':
      return new T.CylinderGeometry(shape.top, shape.bottom, 2 * shape.halfHeight, 28)
    case 'torus':
      return new T.TorusGeometry(shape.radius, shape.tube, 12, 48).rotateX(Math.PI / 2)
    case 'hull':
      return new ConvexGeometry(shape.points.map((p) => new T.Vector3(...p)))
  }
}
function placed<O extends T.Object3D>(
  object: O,
  { at = [0, 0, 0], rotation }: Omit<Solid, 'shape'>,
) {
  object.position.set(...at)
  if (rotation) object.quaternion.set(...rotation)
  return object
}
const up = new T.Vector3(0, 1, 0)
function wheels(spec: RobotSpec['rollers'][number], build: (width: number) => T.Object3D) {
  const shaft = placed(new T.Group(), spec)
  const along = new T.Group()
  along.quaternion.setFromUnitVectors(up, new T.Vector3(...spec.axis))
  shaft.add(along)
  for (const at of spec.wheels) {
    const wheel = build(spec.width ?? 0.05)
    wheel.position.y = at
    along.add(wheel)
  }
  return { shaft, along }
}

type Links = Readonly<Record<string, Pose>>
export type LinkedView = {
  root: T.Group
  pose(links: Links, treads: readonly number[], seconds: number): void
  dispose(): void
}
function linked(
  robot: RobotSpec,
  fill: (link: T.Group, id: string) => void,
  spinning: { along: T.Object3D; radius: number; inward: number; index: number }[],
): LinkedView {
  const root = new T.Group()
  const links = ['base', ...robot.joints.map((j) => j.id)].map((id) => {
    const link = new T.Group()
    link.name = id
    fill(link, id)
    root.add(link)
    return link
  })
  return {
    root,
    pose(poses, treads, seconds) {
      for (const link of links) {
        const { position, rotation } = poses[link.name]
        link.position.set(...position)
        link.quaternion.set(...rotation)
      }
      // Treads can pass a point many times a frame. Slow them to what reads.
      for (const { along, radius, inward, index } of spinning) {
        const turn = (inward * treads[index] * seconds) / radius
        along.rotateY(Math.max(-0.5, Math.min(0.5, turn)))
      }
    },
    dispose() {
      root.removeFromParent()
      root.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.LineSegments) o.geometry.dispose()
      })
    },
  }
}

const line = (color: number, opacity: number) =>
  new T.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false })
const plates = line(0xffffff, 0.42),
  treadLine = line(0xffb74a, 0.95),
  fixtureLine = line(0x7fb0ff, 0.2),
  pieceLine = line(0xffffff, 0.7)
function outline(geometry: T.BufferGeometry, material: T.LineBasicMaterial, angle = 20) {
  const lines = new T.LineSegments(new T.EdgesGeometry(geometry, angle), material)
  lines.renderOrder = 20
  geometry.dispose()
  return lines
}

export function robotOutline(robot: RobotSpec): LinkedView {
  const spinning: Parameters<typeof linked>[2] = []
  return linked(
    robot,
    (link, id) => {
      for (const part of robot.colliders)
        if (part.link === id) link.add(placed(outline(geometryOf(part.shape), plates), part))
      if (id === 'base' && !robot.colliders.some((c) => c.link === 'base')) {
        const bumper: Shape = { type: 'box', half: [robot.half, 0.0635, robot.half] }
        link.add(placed(outline(geometryOf(bumper), plates), { at: [0, 0.127, 0] }))
      }
      robot.rollers.forEach((roller, index) => {
        if (roller.link !== id) return
        const { shaft, along } = wheels(roller, (width) =>
          // Six sides show that it turns.
          outline(new T.CylinderGeometry(roller.radius, roller.radius, width * 0.9, 6), treadLine),
        )
        spinning.push({ along, radius: roller.radius, inward: roller.inward, index })
        link.add(shaft)
      })
    },
    spinning,
  )
}

/** A plain model from the description alone. */
export function robotShapes(robot: RobotSpec): LinkedView {
  const plate = finish('plate', 0xaab0b8),
    pad = finish('plastic', 0x2456c4),
    tread = finish('rubber', 0x2a2c30)
  const spinning: Parameters<typeof linked>[2] = []
  const solid = (geometry: T.BufferGeometry, material: T.Material) => {
    const mesh = new T.Mesh(geometry, material)
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  return linked(
    robot,
    (link, id) => {
      for (const part of robot.colliders)
        if (part.link === id)
          link.add(
            placed(
              solid(geometryOf(part.shape), id === 'base' && part.at[1] < 0.16 ? pad : plate),
              part,
            ),
          )
      if (id === 'base' && !robot.colliders.some((c) => c.link === 'base'))
        link.add(
          placed(solid(new T.BoxGeometry(2 * robot.half, 0.127, 2 * robot.half), pad), {
            at: [0, 0.127, 0],
          }),
        )
      robot.rollers.forEach((roller, index) => {
        if (roller.link !== id) return
        const { shaft, along } = wheels(roller, (width) =>
          solid(new T.CylinderGeometry(roller.radius, roller.radius, width * 0.92, 24), tread),
        )
        spinning.push({ along, radius: roller.radius, inward: roller.inward, index })
        link.add(shaft)
      })
    },
    spinning,
  )
}

// Few enough sides that every edge is sharp, or the outline would leave it out.
const edged = (shape: Shape) =>
  shape.type === 'capsule'
    ? new T.CapsuleGeometry(shape.radius, 2 * shape.halfHeight, 2, 8)
    : geometryOf(shape)
export function solidsOutline(solids: readonly Solid[], kind: 'piece' | 'fixture') {
  const root = new T.Group()
  for (const part of solids)
    root.add(placed(outline(edged(part.shape), kind === 'piece' ? pieceLine : fixtureLine), part))
  return root
}
