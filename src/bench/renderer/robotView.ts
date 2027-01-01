// Draws whichever robot is on the bench. Every kind answers to the same call.
import * as T from 'three'
import type { Pose, TrackedRobot } from '../../../shared/physics/rigid'
import { relative } from '../../../shared/physics/rigid/math'
import type { RobotSpec } from '../../../shared/robot'
import { createFrcMaterials } from '../../../shared/view/frcMaterials'
import { createRobotView } from '../../../shared/view/robotView'
import { placeSolid } from '../../../shared/view/shapes'
import type { Robot } from '../robots'

export type RobotView = {
  root: T.Object3D
  pose(state: TrackedRobot, seconds: number): void
  dispose(): void
}
function stand(root: T.Object3D, { position, rotation }: Pose) {
  root.position.set(...position)
  root.quaternion.set(...rotation)
}
/** Turn a wheel of the model as its roller in the description turns. */
function spin(wheel: T.Object3D, { rollers }: RobotSpec, index: number, tread: number, dt: number) {
  const { inward, radius } = rollers[index]
  wheel.rotation.z = (wheel.rotation.z + (inward * tread * dt) / radius) % (2 * Math.PI)
}
const rollerOf = ({ rollers }: RobotSpec, id: string) => rollers.findIndex((r) => r.id === id)

async function carbon(spec: RobotSpec): Promise<RobotView> {
  const { loadCarbon } = await import('./charged')
  const { base, mount, lower, hand, rollers } = await loadCarbon()
  const order = ['front lower', 'front upper'].map((id) => rollerOf(spec, id))
  return {
    root: base,
    pose({ links, treads }, seconds) {
      stand(base, links.base)
      // The season's CAD is nested. The recorded world poses already include
      // the offset of each mount and the flex inherited from its parents.
      stand(mount, relative(links.base, links.shoulder))
      stand(lower, relative(links.shoulder, links.elbow))
      stand(hand, relative(links.elbow, links.wrist))
      rollers.forEach((r, i) => spin(r, spec, order[i], treads[order[i]], seconds))
    },
    dispose: () => base.removeFromParent(),
  }
}
async function encore(spec: RobotSpec): Promise<RobotView> {
  const { loadEncore } = await import('./crescendo')
  const { root, carriage, pinion, rollers, cloth } = await loadEncore()
  cloth.color.set(0x10379a)
  cloth.sheenColor.set(0x708ddd)
  const order = [
    'front lower',
    'flywheel rear lower',
    'flywheel front lower',
    'flywheel rear upper',
    'flywheel front upper',
  ].map((id) => rollerOf(spec, id))
  return {
    root,
    pose({ links, treads }, seconds) {
      stand(root, links.base)
      stand(carriage, relative(links.base, links.shooter))
      pinion.rotation.z = 8 * carriage.rotation.z
      rollers.forEach((r, i) => spin(r, spec, order[i], treads[order[i]], seconds))
    },
    dispose: () => root.removeFromParent(),
  }
}

/** The stock rim and both exposed shoulders stay in the CAD. Only the
 * added annulus follows the revised tread speed and width. */
async function withSleeves(
  stock: RobotSpec,
  spec: RobotSpec,
  paint?: ReturnType<typeof createFrcMaterials>,
): Promise<RobotView> {
  const base = await createRobotView(stock)
  const materials = paint ?? createFrcMaterials()
  const sleeves: { index: number; shaft: T.Group; geometry: T.LatheGeometry }[] = []
  for (const [index, r] of spec.rollers.entries()) {
    const inner = stock.rollers.find((x) => x.id === r.id)?.radius
    if (inner === undefined || r.radius <= inner) continue
    const link = base.root.getObjectByName(r.link)!
    const mount = placeSolid(new T.Group(), r)
    const shaft = new T.Group()
    shaft.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...r.axis))
    link.add(mount.add(shaft))
    const outer = r.radius,
      half = (r.width ?? 0.05) / 2
    const lip = Math.min(0.0005, (outer - inner) / 3, half / 2)
    const geometry = new T.LatheGeometry(
      [
        new T.Vector2(inner, -half),
        new T.Vector2(outer - lip, -half),
        new T.Vector2(outer, -half + lip),
        new T.Vector2(outer, half - lip),
        new T.Vector2(outer - lip, half),
        new T.Vector2(inner, half),
        new T.Vector2(inner, -half),
      ],
      64,
    )
    for (const offset of r.wheels) {
      const band = new T.Mesh(geometry, materials.get('sleeve', 0xf6ac30))
      band.name = r.id + ' sleeve'
      band.position.y = offset
      band.layers.enable(1)
      band.castShadow = band.receiveShadow = true
      shaft.add(band)
    }
    sleeves.push({ index, shaft, geometry })
  }
  base.root.name = spec.name
  let disposed = false
  return {
    root: base.root,
    pose(state, seconds) {
      base.pose(state, seconds)
      for (const { index, shaft } of sleeves) {
        const { inward, radius } = spec.rollers[index]
        shaft.rotateY((inward * state.treads[index] * seconds) / radius)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      base.dispose()
      for (const { geometry } of sleeves) geometry.dispose()
      if (!paint) materials.dispose()
    },
  }
}

export async function loadRobotView(
  { look, spec, sleevesOver }: Robot,
  paint?: ReturnType<typeof createFrcMaterials>,
): Promise<RobotView> {
  if (look === 'carbon') return carbon(spec)
  if (look === 'encore') return encore(spec)
  if (look === 'mesh' && sleevesOver) return withSleeves(sleevesOver, spec, paint)
  if (look === 'competition') {
    const { competitionRobot } = await import('../../../shared/view/competitionRobot')
    const materials = paint ?? createFrcMaterials()
    const model = competitionRobot(spec, materials, 'blue', spec.team)
    if (paint) return model
    return {
      ...model,
      dispose() {
        model.dispose()
        materials.dispose()
      },
    }
  }
  return createRobotView(spec, { shapes: look === 'shapes' })
}
