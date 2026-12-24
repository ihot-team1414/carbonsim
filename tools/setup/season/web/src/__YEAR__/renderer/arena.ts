// Everything on the carpet, drawn from field.json and design.json. The sizes in
// this file are for looks only. Nothing here affects the simulation.
import * as T from 'three'
import { box, group, physical } from '../../../shared/view'
import { fieldSurfaces } from '../../../shared/view/fieldMaterials'
import { ChassisSway } from '../../../shared/view/sway'
import { practiceTraffic } from '../../../shared/view/traffic'
import { robot as size } from '../drivetrain'
import { field, sides, type Alliance, type PieceKind } from '../field'
import type { Game__YEAR__ } from '../game'

const { length, width } = field
export const { fieldMaterial, floorIrradiance } = fieldSurfaces(
  length / 2,
  width / 2,
  length / 2,
  width / 2,
  true,
)
const paint = { blue: 0x0c3f9e, red: 0xa31420 }

export function createArena(scene: T.Scene) {
  const root = group(scene)
  root.name = 'Field'
  const rail = fieldMaterial('rail'),
    plate = fieldMaterial('plate'),
    glass = fieldMaterial('glass')
  const clear = (...at: [number, number, number, number, number, number]) => {
    const pane = box(root, glass, ...at)
    pane.castShadow = false
    pane.renderOrder = 2
  }
  // Alliance walls at the two ends, guardrails along the sides.
  for (const side of sides) {
    const x = side === 'blue' ? -0.05 : length + 0.05
    box(root, plate, x, 0.45, width / 2, 0.08, 0.9, width)
    box(root, physical(paint[side], 0.05, 0.42), x, 0.95, width / 2, 0.1, 0.1, width)
    box(root, rail, x, 2, width / 2, 0.06, 0.06, width)
    clear(x, 1.48, width / 2, 0.012, 0.98, width)
    for (let i = 0; i <= 3; i++) box(root, rail, x, 1, (i * width) / 3, 0.06, 2, 0.06)
  }
  for (const z of [-0.03, width + 0.03]) {
    for (const y of [0.04, 0.5]) box(root, rail, length / 2, y, z, length, 0.05, 0.05)
    clear(length / 2, 0.27, z, length, 0.42, 0.008)
  }
  for (const { box: b, height } of field.obstacles) block(plate, b, height)
  for (const { box: b, height, side } of field.goals) {
    const zone = height <= 0
    const m = zone ? fieldMaterial('tape', paint[side]) : physical(paint[side], 0.05, 0.42)
    block(m, b, zone ? 0.004 : height).castShadow = !zone
  }
  function block(m: T.Material, [x0, x1, z0, z1]: readonly number[], h: number) {
    return box(root, m, (x0 + x1) / 2, h / 2, (z0 + z1) / 2, x1 - x0, h, z1 - z0)
  }
  const tape = box(root, fieldMaterial('tape'), length / 2, 0.001, width / 2, 0.05, 0.002, width)
  tape.castShadow = false
  return root
}

const colors = [0xff6a2b, 0xf1efe6, 0x8d5cf0, 0xffd21f, 0x1fae98]
function pieceShape({ shape, diameter, length = diameter }: PieceKind) {
  const r = diameter / 2
  if (shape === 'sphere') return new T.SphereGeometry(r, 32, 20)
  const ring = new T.Shape().absarc(0, 0, r, 0, 2 * Math.PI)
  ring.holes.push(new T.Path().absarc(0, 0, 0.88 * r, 0, 2 * Math.PI))
  return new T.ExtrudeGeometry(ring, { depth: length, bevelEnabled: false, curveSegments: 20 })
    .translate(0, 0, -length / 2)
    .rotateY(Math.PI / 2)
}
export function createPieces(scene: T.Scene) {
  const batches = field.pieces.map((kind, i) => {
    const batch = new T.InstancedMesh(
      pieceShape(kind),
      physical(colors[i % colors.length], 0, 0.5),
      Math.max(1, kind.starts.length),
    )
    batch.name = kind.name
    batch.castShadow = batch.receiveShadow = true
    batch.frustumCulled = false
    scene.add(batch)
    return batch
  })
  const at = new T.Object3D()
  return (game: Game__YEAR__) => {
    field.pieces.forEach((kind, i) => {
      const list = game.pieces.list.filter((p) => p.kind === kind)
      batches[i].count = list.length
      list.forEach((p, j) => {
        at.position.set(p.x, p.y, p.z)
        at.rotation.y = -p.yaw
        at.updateMatrix()
        batches[i].setMatrixAt(j, at.matrix)
      })
      batches[i].instanceMatrix.needsUpdate = true
    })
  }
}

// Every robot uses the shared practice chassis, stretched to the size in design.json.
// Swap in public/__YEAR__/robot.bin for 1414 here once its CAD is exported.
export function createRobots(scene: T.Scene) {
  const count = field.starts.blue.length + field.starts.red.length
  const roster = Array.from({ length: count }, (_, i) => ({
    team: i ? 'R' + i : '1414',
    alliance: 'blue' as Alliance,
  }))
  const models = practiceTraffic(scene, roster, fieldMaterial, (kit) => {
    // PLACEHOLDER intake: two arms and a roller above the front bumper.
    for (const s of [-1, 1]) kit.link(kit.trim, [0.05, 0.17], [0.32, 0.43], s * 0.22, 0.045, 0.014)
    kit.axle(kit.rubber, [0.32, 0.43], 0, 0.024, 0.44, 0x23bca9)
    kit.axle(kit.steel, [0.1, 0.22], 0, 0.012, 0.44)
    kit.camera(-0.24, 0.29, -0.13)
    kit.signal(-0.24, 0.27, 0.14)
  })
  models.group.visible = true
  const [bottom, top] = size.bumper
  for (const model of models.group.children) {
    // The shared chassis has 0.82 m bumpers, 0.127 m tall and centred 0.1265 m up.
    model.scale.set(size.length / 0.82, 1, size.width / 0.82)
    const pads = model.children.at(-1)!
    pads.scale.y = (top - bottom) / 0.127
    pads.position.y = (top + bottom) / 2 - 0.1265 * pads.scale.y
  }
  const sway = roster.map(() => new ChassisSway())
  let shown: Game__YEAR__ | undefined
  return (game: Game__YEAR__) => {
    if (shown !== game) {
      shown = game
      game.robots.forEach((r, i) => (roster[i] = { team: r.name, alliance: r.side }))
      models.roster(roster)
    }
    models.update(game.robots.map((r) => r.body))
    game.robots.forEach((r, i) => {
      const { pitch, roll } = sway[i].update(game.time, r.body)
      models.group.children[i].rotation.x += roll
      models.group.children[i].rotation.z += pitch
    })
  }
}
