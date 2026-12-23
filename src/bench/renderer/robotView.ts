// Draws whichever robot is on the bench. Every kind answers to the same call.
import * as T from 'three'
import type { Pose, TrackedRobot } from '../../../shared/physics/rigid'
import type { RobotSpec } from '../../../shared/robot'
import { CadRobot } from '../../2023/renderer/team/cad'
import type { Robot } from '../robots'
import { robotShapes } from './shapes'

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
  wheel.rotation.z += Math.max(-0.5, Math.min(0.5, (inward * tread * dt) / radius))
}
const rollerOf = ({ rollers }: RobotSpec, id: string) => rollers.findIndex((r) => r.id === id)

async function carbon(spec: RobotSpec): Promise<RobotView> {
  const { loadCarbon } = await import('./charged')
  const { base, mount, upper, lower, hand, rollers } = await loadCarbon()
  mount.rotation.set(0, 0, 0)
  const order = ['front lower', 'front upper'].map((id) => rollerOf(spec, id))
  return {
    root: base,
    pose({ links, joints, treads }, seconds) {
      stand(base, links.base)
      ;[upper, lower, hand].forEach((link, i) => (link.rotation.z = joints[i]))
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
    pose({ links, joints, treads }, seconds) {
      stand(root, links.base)
      carriage.rotation.z = -joints[0]
      pinion.rotation.z = 8 * carriage.rotation.z
      rollers.forEach((r, i) => spin(r, spec, order[i], treads[order[i]], seconds))
    },
    dispose: () => root.removeFromParent(),
  }
}
async function packed(spec: RobotSpec): Promise<RobotView> {
  const root = new T.Group()
  const cad = new CadRobot(root, [])
  cad.show(spec, { team: spec.team, alliance: 'blue' })
  const patience = performance.now() + 30_000
  while (!cad.model) {
    if (performance.now() > patience) throw new Error(`The mesh of ${spec.name} did not load.`)
    await new Promise((done) => setTimeout(done, 16))
  }
  return {
    root,
    pose({ links, joints }) {
      stand(root, links.base)
      cad.pose(joints)
    },
    dispose() {
      root.removeFromParent()
      cad.show(undefined, { team: spec.team, alliance: 'blue' })
    },
  }
}
function shapes(spec: RobotSpec): RobotView {
  const view = robotShapes(spec)
  return {
    root: view.root,
    pose: ({ links, treads }, seconds) => view.pose(links, treads, seconds),
    dispose: view.dispose,
  }
}

export async function loadRobotView({ look, spec }: Robot): Promise<RobotView> {
  if (look === 'carbon') return carbon(spec)
  if (look === 'encore') return encore(spec)
  if (look === 'mesh') return packed(spec)
  return shapes(spec)
}
