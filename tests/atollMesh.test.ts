import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Box3, MeshStandardMaterial, Raycaster, SkinnedMesh, Vector3 } from 'three'
import { decodeAssembly } from '../shared/view/assembly'
import { buildRobot, isRobotSurface, robotModel } from '../shared/view/robot'
import { clothPrint } from '../shared/view/traffic'
import design from '../src/2025/design.json'
import { atoll } from '../src/2025/robots/atoll'

const { chassis, arm, joints, poses } = design
const { intake, climber } = joints
const { jaw } = arm
const up = new Vector3(0, 1, 0)
const inch = 0.0254
const degree = Math.PI / 180
const file = readFileSync(`public/${atoll.mesh}`)
const batches = [...decodeAssembly(new Uint8Array(gunzipSync(file)).buffer)]
const mesh = buildRobot(atoll, batches, clothPrint, false)
const paint = new MeshStandardMaterial()
const model = robotModel(atoll, mesh, { solid: paint, clear: paint, cloth: paint })
const skin = model.group.children.find((part) => part instanceof SkinnedMesh)!
// The source finishes distinguish the shafts, sleeves and wheels within a link.
const flex = 'rubber#f7a14f'
const tube = 'metal#ced1d5'
const aluminium = 'metal#dfe2e4'
const delrin = 'plastic#f6f6f3'
const centre = (points: Vector3[]) => new Box3().setFromPoints(points).getCenter(new Vector3())

// Read back the actual skinned vertices in the drawing's inches, with Y up.
// The solid draw concatenates the batches in order, excluding glass and cloth.
function vertices(q: readonly number[], link: string, finish: string) {
  model.pose(q)
  model.group.updateMatrixWorld(true)
  skin.skeleton.update()
  let first = 0
  for (const { body, surface, geometry } of batches) {
    if (surface.startsWith('bumper') || surface.startsWith('clear')) continue
    const length = geometry.attributes.position.count
    if (body === link && surface === finish) {
      return Array.from({ length }, (_, i) =>
        skin.getVertexPosition(first + i, new Vector3()).divideScalar(inch),
      )
    }
    first += length
  }
  throw new Error(`Missing ${link} ${finish}`)
}

// Both the jaw hinge plates and the swing arms have 1⅛-inch bearing bores.
// Measure from the skinned aluminium to the axis, independently of the rubber.
function checkBearing(plate: Vector3[], shaft: Vector3, axis: Vector3) {
  const radii = plate.map((p) => p.clone().sub(shaft).cross(axis).length())
  expect(Math.min(...radii)).toBeCloseTo(1.125 / 2, 2)
}

test('Atoll fits the mesh budget, with a rectangular bumper and four treads on the carpet', () => {
  expect(atoll.poses.load.every((q) => q === 0)).toBe(true)
  expect(file.byteLength).toBeLessThan(1e6)
  const triangles = batches.reduce((n, b) => n + b.geometry.index!.count / 3, 0)
  expect(triangles).toBeLessThanOrEqual(60000)
  expect(batches.every(({ surface }) => isRobotSurface(surface))).toBe(true)
  expect(new Set(batches.map((b) => b.body))).toEqual(
    new Set(['base', ...atoll.joints.map((j) => j.id)]),
  )
  expect(mesh.clear).toBeDefined()
  mesh.bumper!.computeBoundingBox()
  const { min, max } = mesh.bumper!.boundingBox!
  expect(max.x / inch).toBeCloseTo(chassis.length_x / 2 + chassis.bumper, 2)
  expect(max.z / inch).toBeCloseTo(chassis.width_y / 2 + chassis.bumper, 2)
  expect(min.y / inch).toBeCloseTo(chassis.bumper_z[0], 2)
  expect(max.y / inch).toBeCloseTo(chassis.bumper_z[1], 2)

  const treads = vertices(atoll.poses.load, 'base', 'rubber#3d3d42')
  for (const [x, left] of chassis.wheel_centres) {
    const wheel = treads.filter((p) => p.x * x > 0 && p.z * left < 0)
    const tyre = new Box3().setFromPoints(wheel)
    expect(tyre.min.y).toBeCloseTo(0, 3)
    expect(tyre.max.y).toBeCloseTo(chassis.wheel_diameter, 2)
    const patch = centre(wheel.filter((p) => p.y < 0.01))
    expect(patch.x).toBeCloseTo(x, 2)
    expect(patch.z).toBeCloseTo(-left, 2)
  }
})

test('the team number reads upright across the centre of all four bumper faces', () => {
  // The CAD lettering is replaced by the shared print. Interpolate the cloth
  // UVs at the ink, which falls between the corners of two large triangles.
  expect(batches.some((b) => b.body === 'base' && b.surface === 'plastic#fafafa')).toBe(false)
  const middle = ((chassis.bumper_z[0] + chassis.bumper_z[1]) / 2) * inch
  for (const face of [new Vector3(1, 0, 0), new Vector3(0, 0, 1)]) {
    for (const sign of [-1, 1]) {
      const normal = face.clone().multiplyScalar(sign)
      const right = new Vector3().crossVectors(up, normal)
      for (const d of [-1, 0, 1]) {
        const x = d * 6 * inch
        const y = d * 2 * inch
        const from = normal
          .clone()
          .addScaledVector(right, x)
          .addScaledVector(up, middle + y)
        const ray = new Raycaster(from, normal.clone().negate())
        const { uv } = ray.intersectObject(model.bumper!)[0]
        expect(uv!.x).toBeCloseTo(0.5 + x / clothPrint.width, 4)
        expect(uv!.y).toBeCloseTo(
          clothPrint.band + (1 - clothPrint.band) * (0.5 + y / clothPrint.height),
          3,
        )
      }
    }
  }
})

test('the elevator carries the pivot and all four jaw wheels through every drawn tool pose', () => {
  // The upright in the source CAD (cad/lift.py, STAGE) ends 41.35 in above
  // the carpet at the elevator's lower drawing datum.
  for (const [pose, goal] of Object.entries(poses)) {
    const q = atoll.poses[pose]
    const stage = new Box3().setFromPoints(vertices(q, 'stage1', aluminium))
    expect(stage.max.y).toBeCloseTo(41.35 + (goal.Pz - joints.elevator.min) / 2, 2)
    const axle = centre(vertices(q, 'carriage', tube))
    expect(axle.y).toBeCloseTo(goal.Pz, 1)
    expect(axle.z).toBeCloseTo(-arm.pivot_y, 1)

    // The CAD locates each shaft along the coral axis relative to the slot.
    const angle = goal.arm * degree
    const slot = new Vector3(
      arm.plane_x,
      goal.Pz + arm.length * Math.sin(angle),
      -arm.pivot_y - arm.length * Math.cos(angle),
    )
    const pitch = angle + arm.coral_axis_offset * degree
    const along = new Vector3(0, Math.sin(pitch), -Math.cos(pitch))
    const out = new Vector3(0, Math.cos(pitch), Math.sin(pitch))
    const offset = (jaw.wheel_w[0] + jaw.wheel_w[1]) / 2
    const onShaft = ({ x, z }: Vector3) =>
      new Vector3(x, 0, 0).add(slot).addScaledVector(along, z).addScaledVector(out, offset)
    const rears = vertices(q, 'arm', flex)
    for (const side of [-1, 1]) {
      const link = side > 0 ? 'jawFront' : 'jawRear'
      const wheel = vertices(q, link, flex)
      const rear = rears.filter((p) => (p.x - slot.x) * side > 0)
      // At load the coral axis is +Z. The front wheel sweeps around the
      // stationary rear shaft, with the two jaws opening in opposite senses.
      const hinge = new Vector3(side * jaw.hinge[0], 0, jaw.hinge[1])
      const front = new Vector3(side * jaw.front[0], 0, jaw.front[1])
        .sub(hinge)
        .applyAxisAngle(up, side * q[4])
        .add(hinge)
      const fixed = onShaft(hinge)
      checkBearing(vertices(q, link, aluminium), fixed, out)
      expect(centre(rear).distanceTo(fixed), `${pose} ${link} rear`).toBeLessThan(0.06)
      // The original front flex wheels are faceted by about 0.11 in.
      expect(centre(wheel).distanceTo(onShaft(front)), `${pose} ${link} front`).toBeLessThan(0.14)
      if (pose === 'algae_low') {
        // Even the inside edges of the opened wheels clear the rear pair.
        const inside = Math.min(...wheel.map((p) => (p.x - slot.x) * side))
        expect(inside).toBeGreaterThan(jaw.hinge[0] + jaw.rear_wheel / 2)
      }
    }
  }
})

test('all 15 flex and vectored wheels follow the intake fold and front roller swing', () => {
  const pivot = new Vector3(intake.pivot[0], intake.pivot[1], 0)
  const hinge = new Vector3(intake.hinge[0], intake.hinge[1], 0)
  const axis = new Vector3(0, 0, 1)
  const { floor, load, transfer } = atoll.poses
  expect(floor[2]).toBeCloseTo((intake.floor - intake.home) * degree, 8)
  expect(transfer[5]).toBeGreaterThan(0)
  const folding = floor.map((v, i) => (v + transfer[i]) / 2)
  const raised = [...floor]
  raised[5] = intake.swing_deg * degree
  for (const [pose, q] of Object.entries({ floor, folding, load, transfer, raised })) {
    // The drawing gives both shafts and the swing hinge in the floor pose.
    // Undo only the parent fold, leaving the swing visible on A and absent on K.
    const angle = (intake.home - intake.floor) * degree + q[2]
    for (const name of ['A', 'K'] as const) {
      const link = name === 'A' ? 'swing' : 'intake'
      const unfold = (finish: string) =>
        vertices(q, link, finish).map((p) => p.sub(pivot).applyAxisAngle(axis, -angle).add(pivot))
      const rubber = unfold(flex)
      const vectored = unfold('plastic#2e2e31')
      const shaft = new Vector3(intake[name][0], intake[name][1], 0)
      if (name === 'A') {
        shaft.sub(hinge).applyAxisAngle(axis, q[5]).add(hinge)
        const arms = unfold(aluminium)
        for (const side of [-1, 1]) {
          const plate = arms.filter((p) => p.z * side > intake.cheek_y)
          checkBearing(plate, hinge, axis)
          checkBearing(plate, shaft, axis)
        }
      }
      const { x, y } = shaft
      const layout = intake.wheels[name]
      for (let i = 0; i < layout.length; i++) {
        if (layout[i] === '.') continue
        const z = ((layout.length - 1) / 2 - i) * intake.pitch
        const row = layout[i] === 'f' ? rubber : vectored
        // The motor housings share the black finish but lie outside either shaft.
        const wheel = row.filter(
          (p) => Math.hypot(p.x - x, p.y - y) < 2 && Math.abs(p.z - z) < intake.pitch / 2,
        )
        expect(
          centre(wheel).distanceTo(new Vector3(x, y, z)),
          `${pose} ${name}[${i}]`,
        ).toBeLessThan(0.08)
      }
    }
  }
})

test('the climber head follows the rear pivot through deployment and pull', () => {
  for (const [pose, hooks] of Object.entries({
    load: climber.start,
    climb: climber.out,
    pull: 0,
  })) {
    const angle = (climber.home_from_vertical + hooks) * degree
    const pin = new Vector3(
      climber.pivot[0] - climber.arm * Math.sin(angle),
      climber.pivot[1] - climber.arm * Math.cos(angle),
      0,
    )
    const sleeve = centre(vertices(atoll.poses[pose], 'climber', delrin))
    expect(sleeve.distanceTo(pin)).toBeLessThan(0.06)
  }
})
