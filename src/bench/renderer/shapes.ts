import * as T from 'three'
import type { Fixture, Pose, Solid } from '../../../shared/physics/rigid'
import { fieldTreads, outlineOf, placeSolid } from '../../../shared/view/shapes'

export { geometryOf, robotOutline, robotShapes, type LinkedView } from '../../../shared/view/shapes'

const line = (color: number, opacity: number) =>
  new T.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
  })
const fixtureLine = line(0x7fb0ff, 0.2)
const pieceLine = line(0xffffff, 0.7)

export function solidsOutline(solids: readonly Solid[], kind: 'piece' | 'fixture') {
  const root = new T.Group()
  const material = kind === 'piece' ? pieceLine : fixtureLine
  for (const part of solids) {
    const lines = new T.LineSegments(outlineOf(part.shape), material)
    lines.renderOrder = 20
    root.add(placeSolid(lines, part))
  }
  return root
}

/** Keep each fixture's solids in the same local frame as its moving CAD. */
export function fixtureOutlines(fixtures: readonly Fixture[] = []) {
  const root = new T.Group()
  const moving: { group: T.Group; fixture: Fixture }[] = []
  for (const fixture of fixtures) {
    if (!fixture.moving && fixture.id === 'carpet') continue
    const parts = fixture.rollers?.length
      ? [...fixture.parts, ...fixture.rollers.flatMap(fieldTreads)]
      : fixture.parts
    const group = placeSolid(solidsOutline(parts, 'fixture'), fixture)
    group.name = fixture.id
    root.add(group)
    if (fixture.moving) moving.push({ group, fixture })
  }
  return {
    root,
    pose(poses?: Readonly<Record<string, Pose>>) {
      for (const { group, fixture } of moving) {
        const pose = poses?.[fixture.id]
        group.position.set(...(pose?.position ?? fixture.at ?? [0, 0, 0]))
        group.quaternion.set(...(pose?.rotation ?? fixture.rotation ?? [0, 0, 0, 1]))
      }
    },
    dispose() {
      root.removeFromParent()
      disposeOutlines(root)
    },
  }
}

/** The two line materials are shared. Each outline owns its geometry. */
export function disposeOutlines(root: T.Group) {
  root.traverse((object) => {
    if (object instanceof T.LineSegments) object.geometry.dispose()
  })
  root.clear()
}
