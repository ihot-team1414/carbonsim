import * as T from 'three'
import type { Season } from '../game'
import { solidPoses, type TrackedPiece } from '../physics/rigid'
import type { createFrcMaterials } from './frcMaterials'
import { gamePieceModel } from './gamePiece'
import { BallCaps, piecePressure, pressureMaterial } from './piecePressure'

/** One draw per part and finish, independent of how many balls are in play.
 * Slots are assigned from the frame, so the same batch works backward in time,
 * after a return chute respawns a piece, or across a rematch. */
export function gameBatches(
  pieces: Season['pieces'],
  paint: ReturnType<typeof createFrcMaterials>,
) {
  const root = new T.Group()
  const p = new T.Vector3(),
    q = new T.Quaternion(),
    scale = new T.Vector3(),
    center = new T.Vector3()
  const pose = new T.Matrix4(),
    matrix = new T.Matrix4()
  const press = piecePressure()
  const sets = new Map(
    Object.entries(pieces).map(([name, piece]) => {
      const template = gamePieceModel(piece, paint)
      const parts = template.children as T.Mesh<T.BufferGeometry, T.Material>[]
      const { spec } = piece
      const solid = spec.body.length === 1 && !spec.bends ? spec.body[0] : undefined
      const caps =
        solid?.shape.type === 'ball' && !solid.at?.some(Boolean) && !spec.center?.some(Boolean)
          ? new BallCaps()
          : undefined
      if (!spec.bends)
        for (const part of parts) part.material = pressureMaterial(part.material, !!caps)
      return [
        name,
        { spec, parts, caps, items: [] as TrackedPiece[], meshes: [] as T.InstancedMesh[] },
      ]
    }),
  )
  function release(meshes: T.InstancedMesh[]) {
    for (const batch of meshes) {
      batch.removeFromParent()
      batch.dispose()
    }
    meshes.length = 0
  }
  function show(states: readonly TrackedPiece[]) {
    for (const { items } of sets.values()) items.length = 0
    for (const state of states) {
      const set = sets.get(state.kind)
      if (!set) throw new Error('Missing game piece ' + state.kind)
      set.items.push(state)
    }
    for (const { spec, parts, items, meshes, caps } of sets.values()) {
      if (items.length > (meshes[0]?.instanceMatrix.count ?? 0)) {
        release(meshes)
        const capacity = Math.max(8, T.MathUtils.ceilPowerOfTwo(items.length))
        caps?.allocate(parts[0].geometry, capacity)
        for (const part of parts) {
          const batch = new T.InstancedMesh(part.geometry, part.material, capacity)
          batch.name = part.name
          batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
          batch.castShadow = part.castShadow
          batch.receiveShadow = part.receiveShadow
          batch.frustumCulled = false
          if (caps) batch.customDepthMaterial = caps.shadow
          batch.layers.enable(1)
          root.add(batch)
          meshes.push(batch)
        }
      }
      caps?.clear()
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        scale.setScalar(item.scale ?? 1)
        // solidPoses already includes each segment's nominal offset in
        // world space. Grow those offsets about the piece's own origin.
        if (spec.bends) {
          const solids = solidPoses(spec, item)
          center.fromArray(item.position)
          for (const [j, { position, rotation }] of solids.entries()) {
            p.fromArray(position)
            if (item.scale !== undefined) p.sub(center).multiplyScalar(item.scale).add(center)
            meshes[j].setMatrixAt(i, pose.compose(p, q.fromArray(rotation), scale))
          }
          continue
        }
        pose.compose(p.fromArray(item.position), q.fromArray(item.rotation), scale)
        if (item.strain) {
          press(pose, spec, item.strain)
          caps?.set(i, item, q.multiply(parts[0].quaternion).invert())
        }
        for (let j = 0; j < meshes.length; j++)
          meshes[j].setMatrixAt(i, matrix.multiplyMatrices(pose, parts[j].matrix))
      }
      for (const batch of meshes) {
        batch.count = items.length
        batch.instanceMatrix.needsUpdate = true
      }
    }
  }
  function dispose() {
    for (const { meshes, parts, spec, caps } of sets.values()) {
      release(meshes)
      caps?.shadow.dispose()
      for (const part of parts) {
        part.geometry.dispose()
        if (!spec.bends) part.material.dispose()
      }
    }
    root.removeFromParent()
  }
  return { root, show, dispose }
}
