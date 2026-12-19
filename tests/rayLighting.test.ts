import { expect, test } from 'bun:test'
import * as T from 'three'
import { HAND, L1, L2, ROLLER_HALF_SPACING, ROLLER_RADIUS } from '../src/2023/kinematics'
import { bindRayLighting } from '../src/2023/renderer/rayLighting'

function rig() {
  const base = new T.Group(),
    upper = new T.Group(),
    lower = new T.Group(),
    hand = new T.Group()
  base.add(upper)
  upper.add(lower)
  lower.add(hand)
  lower.position.x = L1
  hand.position.x = L2
  const cube = new T.Group(),
    cone = new T.Group(),
    pivot = new T.Group()
  cube.add(pivot)
  pivot.position.y = 0.121
  const metal = new T.MeshStandardMaterial({ metalness: 0.7 })
  const cloth = new T.MeshPhysicalMaterial({ sheen: 0.4 })
  const carpet = new T.MeshStandardMaterial()
  base.add(new T.Mesh(new T.BoxGeometry(), cloth))
  const deck = new T.MeshPhysicalMaterial()
  base.add(new T.Mesh(new T.BoxGeometry(), [deck, metal]))
  upper.add(new T.Mesh(new T.CylinderGeometry(), metal))
  hand.add(new T.Mesh(new T.CylinderGeometry(), metal))
  const probe = new T.CubeTexture()
  metal.onBeforeCompile = (shader) => {
    shader.uniforms.arenaMap = { value: probe }
  }
  const mirror = deck.onBeforeCompile
  const update = bindRayLighting(
    { base, upper, lower, hand, cargo: { cube, cone } },
    carpet,
    T.ShaderChunk.shadowmap_pars_fragment,
  )
  const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  metal.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return {
    base,
    upper,
    lower,
    hand,
    cube,
    cone,
    pivot,
    probe,
    mirror,
    deck,
    shader,
    update,
    cloth,
    carpet,
  }
}

test('cloth, chassis and carpet share the same moving contact frame', () => {
  const { base, cloth, carpet, shader, update } = rig()
  const compile = (mat: T.MeshStandardMaterial) => {
    const s = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    mat.onBeforeCompile(s, {} as T.WebGLRenderer)
    return s
  }
  const bumper = compile(cloth)
  const floor = compile(carpet)
  expect(floor.defines?.TRACE_CARPET).toBe(1)
  expect(bumper.defines?.TRACE_CARPET).toBeUndefined()
  expect(bumper.defines?.TRACE_METAL).toBeUndefined()
  expect(bumper.uniforms.toBase).toBe(shader.uniforms.toBase)
  expect(bumper.uniforms.toBase).toBe(floor.uniforms.toBase)
  for (const pitch of [-0.26, 0, 0.26]) {
    base.position.set(-1.3, 0.21, 0.05)
    base.rotation.set(0, 1.1, pitch, 'YZX')
    update()
    const edge = new T.Vector3(0.45, 0.062, 0)
    const measured = base.localToWorld(edge.clone()).applyMatrix4(floor.uniforms.toBase.value)
    expect(measured.distanceTo(edge)).toBeLessThan(1e-7)
  }
})

test('ray uniforms follow the same frame as the articulated CAD and the rolling piece', () => {
  const { base, upper, lower, hand, cube, cone, pivot, shader, update } = rig()
  const u = shader.uniforms
  for (const angle of [0, 0.8, -1.1]) {
    base.position.set(-6 + angle, 0.15, 2)
    base.rotation.set(-0.1, angle, 0.19, 'YZX')
    upper.rotation.z = 1.3 + angle
    lower.rotation.z = -1.6
    hand.rotation.z = 0.41 - angle
    cube.position.set(-5, 0, 1.4)
    pivot.rotation.z = angle
    update()
    const front = (u.tube.value as T.Vector4[]).findIndex((t) => t.w === ROLLER_RADIUS)
    const center = new T.Vector3(HAND, -ROLLER_HALF_SPACING, 0.001)
    hand.localToWorld(center)
    expect(center.distanceTo(new T.Vector3().copy(u.tube.value[front]))).toBeLessThan(1e-7)
    const axis = new T.Vector3(0, 0, 1).transformDirection(hand.matrixWorld)
    expect(axis.distanceTo(new T.Vector3().copy(u.axisLength.value[front]))).toBeLessThan(1e-7)
    const point = new T.Vector3(0.1, 0.2, 0.3)
    const projected = pivot.localToWorld(point.clone()).applyMatrix4(u.toPiece.value)
    expect(projected.distanceTo(point)).toBeLessThan(1e-7)
    expect(
      base.localToWorld(point.clone()).applyMatrix4(u.toBase.value).distanceTo(point),
    ).toBeLessThan(1e-7)
  }
  cube.visible = false
  cone.position.x = 3
  update()
  expect(u.pieceKind.value).toBe(2)
  expect(cone.position.clone().applyMatrix4(u.toPiece.value).length()).toBeLessThan(1e-7)
  cone.visible = false
  update()
  expect(u.pieceKind.value).toBe(0)
})

test('shared hardware keeps the arena probe, and the deck retains its mirror pass', () => {
  const { shader, probe, deck, mirror } = rig()
  expect(shader.uniforms.arenaMap.value).toBe(probe)
  expect(deck.onBeforeCompile).toBe(mirror)
  expect(shader.fragmentShader.match(/radiance = traceLocal\(/g)).toHaveLength(1)
  expect(shader.defines?.TRACE_METAL).toBe(1)
})
