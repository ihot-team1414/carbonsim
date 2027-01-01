import * as T from 'three'
import type { GamePiece } from '../game'
import { materials } from '../materials'
import type { createFrcMaterials } from './frcMaterials'
import { hatch, ringSection, tube } from './pieces/annulus'
import { powerCube } from './pieces/powerCube'
import { geometryOf, placeSolid } from './shapes'

/** A template in the piece's frame. Each child can become one instanced
 * batch. The caller owns the geometries and borrows materials from paint. */
export function gamePieceModel(
  piece: GamePiece,
  paint: ReturnType<typeof createFrcMaterials>,
): T.Group {
  const root = new T.Group()
  root.name = piece.name
  const { body } = piece.spec
  const solid = body.length === 1 ? body[0] : undefined
  const shape = solid?.shape
  function add(name: string, geometry: T.BufferGeometry, material: T.Material, local = solid) {
    const mesh = new T.Mesh(geometry, material)
    mesh.name = name
    if (local) placeSolid(mesh, local)
    mesh.updateMatrix()
    mesh.castShadow = !material.transparent
    mesh.receiveShadow = true
    root.add(mesh)
  }

  const { material, color } = piece
  // Flexible pieces need a one-to-one mapping between segments and meshes.
  const style = piece.spec.bends ? undefined : piece.style
  if (shape?.type === 'ball' && (style === 'cargo' || style === 'algae' || style === 'fuel')) {
    // The material resolves the bond, valve or mould seam from local position.
    // Hundreds of fuel balls can be in view at once.
    const sphere =
      style === 'fuel'
        ? new T.SphereGeometry(shape.radius, 20, 14)
        : new T.SphereGeometry(shape.radius, 40, 28)
    add(piece.name, sphere, paint.get(material, color))
    return root
  }
  if (style === 'powerCube' && shape?.type === 'box') {
    const { cover, webbing, trim, thread } = powerCube(shape.half, shape.round)
    const cloth = paint.get(material, color)
    const binding = cloth.color.clone().multiplyScalar(0.69).getHex()
    const yarn = cloth.color.clone().lerp(new T.Color(0xfff8db), 0.46).getHex()
    add('Canvas cover', cover, cloth)
    add('Webbing', webbing, paint.get('nylon', binding))
    add('Zip and piping', trim, paint.get('nylon', 0x292526))
    add('Stitching and worn yarn', thread, paint.get('nylon', yarn))
    return root
  }
  if (style === 'coral' && shape?.type === 'cylinder') {
    const cavity = ringSection(piece.spec.cavity, shape.radius)
    const bore = cavity?.bore ?? (shape.radius * 2) / 2.25
    const pipe = tube({ ...shape, bore }, (shape.radius - bore) * 0.18)
    add('Pipe', pipe, paint.get(material, color))
    return root
  }
  if (style === 'hatch') {
    const section =
      shape?.type === 'cylinder'
        ? { ...shape, bore: (shape.radius * 3) / 9.625 }
        : ringSection(body)
    if (section) {
      const { sheet, tape, gold, black } = hatch(section)
      const face = material === 'hatch' ? 'vinyl' : material
      add('Clear sheet', sheet, paint.get('polycarbonate'))
      add('Loop tape', tape, paint.get('hatch', 0xf7f5ef))
      add('Gold film', gold, paint.get(face, color ?? materials[material].color))
      add('Black film', black, paint.get('vinyl', 0x18191b))
      return root
    }
  }

  for (const part of body) {
    add(piece.name, geometryOf(part.shape), paint.get(material, color), part)
  }
  return root
}
