import type { RobotSpec } from '../../robot'
import { sides, X, Y, Z, type Parts } from './fabrication'
import { belt, motor, type Stock } from './hardware'

/** A central telescoping post needs a clear bore all the way to the deck.
 * Carry the load on the two outside cheeks, with the drive on one flange. */
function winch(spec: RobotSpec, base: Parts, m: Stock) {
  const mast = spec.colliders.find(
    (c) =>
      c.link === 'base' &&
      c.shape.type === 'box' &&
      c.shape.half[1] > 0.24 &&
      c.at[0] < -0.1 &&
      Math.abs(c.at[2]) < 0.001,
  )
  if (mast?.shape.type !== 'box') return
  const [x, y] = mast.at
  const [a, b, d] = mast.shape.half
  const foot = y - b
  if (foot <= 0.1) return
  if (
    !spec.colliders.some(
      (c) =>
        c.shape.type === 'box' &&
        Math.abs(c.at[0] - x) < a &&
        Math.abs(c.at[2]) < d &&
        c.shape.half[1] >= b &&
        spec.joints.some((j) => j.id === c.link && j.type === 'prismatic' && j.axis[1] > 0.99),
    )
  )
    return
  const bottom = foot + 0.076
  const top = y + b - 0.063
  for (const side of sides) {
    const z = side * (d - 0.006)
    const out = side * (d + 0.013)
    base.box(m.graphite, [x, 0.1 + (foot - 0.1) / 2, z], [2 * a, foot - 0.1, 0.012])
    base.box(m.trim, [x, foot + 0.018, side * d], [2 * a + 0.008, 0.079, 0.009])
    base.beam(m.aluminum, [x - a - 0.056, 0.109, z], [x, bottom, z], 0.018)
    base.box(m.aluminum, [x - 0.026, 0.108, z], [2 * a + 0.076, 0.017, 0.029])
    base.box(m.graphite, [x, top, side * d], [2 * a + 0.003, 0.049, 0.009])
    belt(base, m, [x, bottom, out], [x, top, out], Z, 0.019)
    for (const dx of [-0.021, 0.021])
      base.cylinder(m.steel, [x + dx, foot, side * d], 0.005, 0.015, Z, 6)
  }
  motor(base, m, [x, bottom, d + 0.02], Z)
  base.cable(
    m.black,
    [x, bottom, d + 0.103],
    [x, bottom + 0.066, d + 0.125],
    [x + 0.023, 0.185, d + 0.155],
    [x + 0.076, 0.112, d + 0.047],
    0.005,
  )
}

/** A spreading gripper rides across the end of its longitudinal slide. Only
 * the collars and jaws move laterally. The two inner rails overlap the lift
 * arms even with the fork fully extended. */
function gripper(spec: RobotSpec, links: Map<string, Parts>, m: Stock) {
  for (const jaw of spec.joints) {
    if (!jaw.parent || jaw.type !== 'prismatic' || Math.abs(jaw.axis[2]) < 0.99) continue
    const fork = spec.joints.find((j) => j.id === jaw.parent)
    if (!fork?.parent || fork.type !== 'prismatic' || fork.axis[0] < 0.99) continue
    const side = Math.sign(jaw.axis[2])
    const clamp = spec.colliders.find(
      (c) => c.link === jaw.id && c.shape.type === 'box' && c.shape.half[2] > 0.05,
    )
    const arm = spec.colliders.find(
      (c) =>
        c.link === fork.parent &&
        c.at[2] * side > 0.1 &&
        c.shape.type === 'box' &&
        c.shape.half[0] > 0.1,
    )
    if (clamp?.shape.type !== 'box' || arm?.shape.type !== 'box') continue
    const [x, y, z] = clamp.at
    const [ax, ay, az] = arm.at
    const height = y + clamp.shape.half[1] + 0.019
    const span = Math.abs(z) + jaw.max + 0.019
    const tip = ax + arm.shape.half[0] - 0.029
    const rear = tip - fork.origin[0] - fork.max - 0.051
    const lane = az - side * 0.052
    const slide = links.get(fork.id)!
    slide.cylinder(m.steel, [x, height, (side * span) / 2], 0.009, span, Z)
    slide.box(m.aluminum, [(x + rear) / 2, height + 0.013, lane], [x - rear + 0.017, 0.018, 0.02])
    slide.beam(m.graphite, [x, height, z * 0.8], [x + 0.035, y - 0.035, z * 0.8], 0.017)
    const carriage = links.get(fork.parent)!
    carriage.box(m.graphite, [tip, height + 0.013, lane], [0.071, 0.029, 0.031])
    carriage.beam(m.trim, [tip, height + 0.014, lane], [tip, ay, az], 0.025, 0.042)
    const finger = links.get(jaw.id)!
    finger.box(m.trim, [x, height - 0.005, z], [0.032, 0.031, 0.031])
    finger.cylinder(m.steel, [x, height + 0.012, z], 0.005, 0.005, Y, 6)
  }
}

/** Add bearing plates and winches to the sliding members in the description.
 * The hook, nested tubes and carriage each stay on their own solver link. */
export function slides(spec: RobotSpec, links: Map<string, Parts>, m: Stock) {
  gripper(spec, links, m)
  const base = links.get('base')!
  winch(spec, base, m)
  for (const lift of spec.joints) {
    if (lift.type !== 'prismatic') continue
    const rail = spec.colliders.find(
      (c) => c.link === lift.id && c.shape.type === 'box' && c.at[2] > 0.08,
    )
    if (!rail || rail.shape.type !== 'box') continue
    const [x, y, z] = rail.at
    // A travelling carriage runs lengthwise on the low rail under it.
    if (lift.axis[0] > 0.99 && !lift.parent && rail.shape.half[0] > 0.1) {
      const guide = spec.colliders.find(
        (c) =>
          c.link === 'base' &&
          c.shape.type === 'box' &&
          Math.abs(c.at[2] - z) < 0.002 &&
          c.shape.half[0] > 0.2,
      )
      if (guide?.shape.type === 'box') {
        const carriage = links.get(lift.id)!
        const level = guide.at[1] + guide.shape.half[1] + 0.004
        for (const side of sides)
          for (const end of sides) {
            // The fixed bearing surface extends past the main extrusion.
            // Even at the far end of travel two rollers remain on the track.
            const stop = guide.at[0] + end * guide.shape.half[0]
            const travel = x + (end > 0 ? lift.max : lift.min) - end * rail.shape.half[0]
            const extra = Math.min(
              (spec.halfLength ?? spec.half) - 0.009 - end * stop,
              end * (travel - stop) + 0.072,
            )
            if (extra > 0)
              base.box(
                m.steel,
                [stop + (end * extra) / 2, guide.at[1], side * z],
                [extra, guide.shape.half[1] * 2, guide.shape.half[2] * 1.9],
              )
            const face = side * (z + rail.shape.half[2] + 0.004)
            const at = x + end * (rail.shape.half[0] - 0.039)
            carriage.box(m.trim, [at, level, face], [0.073, 0.05, 0.006])
            for (const dx of [-0.017, 0.017]) {
              carriage.cylinder(m.graphite, [at + dx, level, face], 0.012, 0.01, Z)
              carriage.cylinder(m.steel, [at + dx, level, face], 0.005, 0.013, Z, 6)
            }
          }
      }
    }
    if (lift.axis[1] < -0.99 && rail.shape.half[1] > 0.2) {
      const h = rail.shape.half[1]
      const jack = links.get(lift.id)!
      for (const s of sides) {
        const post = s * z
        const out = s * (z + rail.shape.half[2] + 0.01)
        base.box(m.graphite, [x + 0.035, y, post], [0.024, 2 * h, 0.035])
        base.box(m.trim, [x + 0.016, y + 0.022, out], [0.066, h * 1.63, 0.007])
        belt(
          base,
          m,
          [x + 0.031, 0.103, out + s * 0.009],
          [x + 0.031, y + h - 0.052, out + s * 0.009],
          Z,
          0.014,
        )
        jack.box(m.aluminum, [x, y + h + 0.025, post], [0.03, 0.058, 0.029])
        jack.box(m.graphite, [x, y + h + 0.05, out], [0.071, 0.038, 0.008])
        jack.cylinder(m.steel, [x, y + h + 0.05, out], 0.012, 0.013, Z)
        jack.box(m.trim, [x, 0.066, out], [0.035, 0.08, 0.006])
      }
      continue
    }
    // A rear cross shaft lifts both of the short telescoping hook slides.
    // Mount the winches on the outside of the back plate, clear of the hopper.
    if (!lift.follows || lift.parent || lift.axis[1] < 0.99 || lift.origin[0] >= 0) continue
    const mast = spec.colliders.find(
      (c) =>
        c.link === 'base' &&
        c.shape.type === 'box' &&
        c.shape.half[1] > 0.12 &&
        Math.abs(c.at[0] - lift.origin[0]) < 0.05 &&
        Math.abs(c.at[2] - z) < 0.03,
    )
    if (mast?.shape.type !== 'box') continue
    const stay = links.get(lift.id)!
    const back = x - rail.shape.half[0] - 0.005
    const face = lift.origin[0] + back - 0.01
    const bottom = mast.at[1] - mast.shape.half[1] + 0.034
    const top = mast.at[1] + mast.shape.half[1] - 0.012
    for (const s of sides) {
      const lane = s * z
      stay.box(m.aluminum, [back, y, lane], [0.006, 2 * rail.shape.half[1], 0.011])
      stay.cylinder(m.trim, [x, 0, lane], 0.015, 0.021, Z)
      stay.cylinder(m.steel, [x, 0, lane], 0.007, 0.023, Z, 6)
      for (const h of [bottom, top]) {
        base.box(m.trim, [face + 0.011, h, lane], [0.019, 0.036, 0.021])
        base.cylinder(m.steel, [face, h, lane], 0.005, 0.021, X, 6)
      }
      belt(base, m, [face, bottom, lane], [face, top, lane], X, 0.008)
      // Stagger the motor cans on adjacent pairs of stays.
      if (s === Math.sign(z - mast.at[2]) || (z === mast.at[2] && s > 0))
        motor(base, m, [face - 0.008, bottom, lane], [-1, 0, 0], 0.022, 0.044)
    }
  }
}
