import type { Alliance } from '../../shared/game'
import { turn, type Pose, type Vec3 } from '../../shared/physics/rigid'
import { clamp } from '../../shared/physics/rigid/math'
import {
  direction,
  hab,
  heading,
  hatchHeight,
  inch,
  length,
  middle,
  ship,
  sides,
  stations,
  width,
  wings,
  type Station,
} from './layout'
import { robot } from './robot'
import {
  black,
  box,
  charcoal,
  face,
  hull,
  paint,
  rail,
  silver,
  stripe,
  tube,
  white,
  type Assembly,
  type Build,
} from './fabrication'

const alongX = turn([0, 0, 1], Math.PI / 2)
const alongZ = turn([1, 0, 0], Math.PI / 2)
const tape = 2 * inch

/** In the local frame of a target. The seam of the carpet stays below tape. */
export function alignment(group: Assembly, inset = 0) {
  const projection = 18 * inch
  group.trim(
    box([(projection - inset) / 2, 0.0025, 0], [projection + inset, 0.002, tape], 'gaffer', white),
  )
}

export function reflectors(group: Assembly, top: number) {
  for (const s of wings)
    group.trim(
      box(
        [0.006, top - 0.072, s * 0.144],
        [0.004, 5.5 * inch, tape],
        'vinyl',
        0xf8fff0,
        turn([1, 0, 0], (-s * 14.5 * Math.PI) / 180),
      ),
    )
}

function loading(build: Build, station: Station) {
  const a = face(build, station.id, station)
  const side = paint[station.side]
  a.add(
    box([-0.147, 0.1, 0], [0.034, 0.2, 1.31], 'polycarbonate'),
    box([-0.016, 0.861, 0], [0.032, 0.153, 1.3], 'polycarbonate'),
    box([-0.016, 1.641, 0], [0.032, 0.68, 1.3], 'polycarbonate'),
    box([-0.235, 0.922, 0], [0.47, 0.03, 0.411], 'chute', silver),
  )
  for (const s of wings) {
    a.add(
      box([-0.016, 0.494, s * 0.433], [0.032, 0.581, 0.433], 'polycarbonate'),
      box([-0.016, 1.119, s * 0.416], [0.032, 0.36, 0.466], 'polycarbonate'),
      box([-0.199, 1.121, s * 0.192], [0.385, 0.37, 0.018], 'polycarbonate'),
      box([0.002, hatchHeight, s * 0.226], [0.015, 0.162, 0.033], 'nylon', black),
    )
    a.trim(
      box([-0.018, 1, s * 0.626], [0.06, 2, 0.045], 'aluminum', silver),
      box([-0.025, 0.136, s * 0.585], [0.062, 0.272, 0.041], 'aluminum', silver),
      rail([0.004, 0.327, s * 0.178], [0.004, 0.235, s * 0.101], 0.022, 'hdpe', charcoal),
      rail([0.004, 0.626, s * 0.166], [0.004, 0.733, s * 0.106], 0.018),
      tube([0.022, 0.279, s * 0.138], 0.011, 0.055, 'steel', silver, alongX),
    )
  }
  a.trim(
    box([-0.01, 1.982, 0], [0.055, 0.044, 1.31], 'aluminum', silver),
    box([-0.023, 0.906, 0], [0.06, 0.039, 1.31], 'aluminum', silver),
    box([-0.01, 0.18, 0], [0.035, 0.036, 1.25], 'vinyl', side),
    box([-0.419, 1.11, 0], [0.022, 0.35, 0.412], 'polycarbonate'),
    {
      at: [0.004, 1.643, station.wing * 0.314],
      rotation: alongX,
      shape: { type: 'torus', radius: 0.257, tube: 0.009 },
      surface: 'aluminum',
      color: silver,
    },
  )
  alignment(a, 0.13)
  reflectors(a, 31.5 * inch)
}

// Several leaves gather into the cassette. Physics and drawing consume the
// same poses throughout the two-second reveal.
const leaves = 6
const curtain = (54 * inch) / leaves
const wallYaw = (side: Alliance) => (side === 'blue' ? 0 : Math.PI)
const wallX = (side: Alliance) => (side === 'blue' ? 0 : length)
export function shutterPoses(seconds: number) {
  const raised = clamp((seconds - 15) / 2, 0, 1)
  const poses: Record<string, Pose> = {}
  for (const side of sides) {
    for (let i = 0; i < leaves; i++) {
      poses[side + '-shutter-' + i] = {
        position: [wallX(side), 2.13 - Math.max(0, i + 0.5 - leaves * raised) * curtain, middle],
        rotation: heading(wallYaw(side)),
      }
    }
  }
  return poses
}
// Seven-segment team signs face the drive teams. The two alliances view
// the field from opposite ends, so the two outside slots exchange sides.
function teamSign(a: Assembly, side: Alliance, slot: number, z: number) {
  const index = slot === 0 ? 2 : slot * direction(side) > 0 ? 1 : 0
  const number = robot.team + (side === 'blue' ? 0 : 3) + index
  const masks = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f]
  a.trim(
    box([-0.082, 2.093, z], [0.112, 0.13, 0.74], 'printed', black),
    box([-0.14, 2.093, z], [0.004, 0.105, 0.705], 'acrylic', 0x202434),
    box([-0.144, 2.038, z], [0.006, 0.012, 0.706], 'vinyl', stripe[side]),
  )
  for (const [i, digit] of Array.from(String(number)).entries()) {
    const lane = z + (i - 1.5) * 0.082
    for (let k = 0; k < 7; k++) {
      const horizontal = k % 3 === 0
      const y =
        k === 0 ? 0.035 : k === 3 ? -0.035 : k === 6 ? 0 : k === 1 || k === 5 ? 0.0175 : -0.0175
      const offset = horizontal ? 0 : k < 3 ? 0.023 : -0.023
      const color = masks[Number(digit)] & (1 << k) ? 0xffeabf : 0x373845
      a.trim(
        box(
          [-0.145, 2.096 + y, lane + offset],
          horizontal ? [0.004, 0.007, 0.042] : [0.004, 0.031, 0.007],
          'printed',
          color,
        ),
      )
    }
  }
}

function wall(build: Build, side: Alliance) {
  const a = build(side + '-wall', [wallX(side), 0, middle], heading(wallYaw(side)))
  const span = (width - 4 * stations[0].z) / 3
  a.add(
    box([-0.025, 0.457, 0], [0.05, 0.914, span * 3], 'aluminum', 0x8c959f),
    box([-0.014, 1.448, 0], [0.027, 1.069, span * 3], 'polycarbonate'),
    box([-0.039, 2.028, 0], [0.086, 0.104, span * 3], 'aluminum', charcoal),
  )
  const poses = shutterPoses(0)
  for (let i = 0; i < leaves; i++) {
    const id = side + '-shutter-' + i
    const shutter = build(id, poses[id].position, poses[id].rotation, true)
    for (const s of [-1, 0, 1]) {
      shutter.add(
        box(
          [0.009 + 0.005 * i, 0, span * s],
          [0.004, curtain, span - 0.038],
          'nylon',
          i === leaves - 1 ? 0x14171b : 0x17191d,
        ),
      )
      if (i === leaves - 1)
        shutter.trim(
          box(
            [0.006 + 0.005 * i, -curtain / 2, span * s],
            [0.022, 0.022, span - 0.035],
            'aluminum',
            black,
          ),
        )
    }
  }
  for (const i of [-1, 0, 1]) {
    const z = span * i
    teamSign(a, side, i, z)
    a.trim(
      box([-0.2, 0.91, z], [0.32, 0.032, span - 0.08], 'aluminum'),
      box([-0.22, 0.929, z], [0.052, 0.005, 1.38], 'felt', black),
      box([0.005, 0.811, z], [0.015, 0.105, span - 0.06], 'aluminum', charcoal),
      box([-0.13, 0.942, z + 0.452], [0.036, 0.045, 0.098], 'printed', black),
      box([-0.151, 0.943, z + 0.452], [0.008, 0.029, 0.027], 'vinyl', silver),
      box([0.002, 2.042, z], [0.008, 0.028, 0.72], 'vinyl', stripe[side]),
      tube([-0.244, 0.962, z - 0.742], 0.047, 0.055, 'abs', 0xee3843),
      tube([-0.244, 0.939, z - 0.742], 0.064, 0.018, 'abs', 0xf9c033),
      tube([-0.005, 2.063, z], 0.067, span - 0.02, 'aluminum', charcoal, alongZ),
      box([0.016, 0.811, z], [0.009, 0.056, span - 0.085], 'vinyl', paint[side]),
    )
    for (const sign of wings) {
      a.trim(
        box([0.003, 1.44, z + sign * (span / 2 - 0.038)], [0.004, 1.06, 0.076], 'gaffer', black),
        box([-0.337, 0.901, z + sign * 0.747], [0.039, 0.051, 0.065], 'abs', 0x383e47),
        box(
          [-0.04, 1.045, z + sign * (span / 2 - 0.036)],
          [0.081, 2.09, 0.065],
          'aluminum',
          charcoal,
        ),
        rail([-0.067, 0.63, z + sign * 0.675], [-0.34, 0.9, z + sign * 0.675], 0.027),
        box([-0.08, 0.27, z + sign * 0.672], [0.104, 0.54, 0.052], 'steel', charcoal),
      )
    }
  }
  for (const s of wings)
    a.trim(
      box([-0.354, 0.008, span * 1.5 * s], [0.64, 0.01, 0.052], 'gaffer', white),
      box(
        [hab.line, 0.002, s * (width / 4 + 0.956)],
        [tape, 0.003, width / 2 - 1.91],
        'gaffer',
        paint[side],
      ),
      box(
        [ship.stern, 0.002, s * (width / 4 + ship.half / 2)],
        [tape, 0.003, width / 2 - ship.half],
        'gaffer',
        paint[side],
      ),
    )
}

function platform(build: Build, side: Alliance) {
  const a = build(side + '-hab', [wallX(side), 0, middle], heading(wallYaw(side)))
  const color = paint[side]
  const { low, mid, high, center, step, half, deck, line, lane } = hab
  const span = deck - step,
    run = line - deck
  const block = (x: number, z: number, dx: number, dz: number, y: number) => {
    a.add(box([x, y / 2, z], [dx, y, dz], 'hdpe', black))
    a.trim(box([x, y - 0.004, z], [dx - 0.004, 0.012, dz - 0.004], 'hdpe', color))
    for (const sx of wings)
      for (const sz of wings)
        a.trim(
          tube(
            [x + sx * (dx / 2 - 0.052), y + 0.003, z + sz * (dz / 2 - 0.052)],
            0.008,
            0.002,
            'steel',
            charcoal,
          ),
        )
  }
  block(step / 2, 0, step, 2 * center, high)
  // Mitred ramps abut on the diagonal, just as their support planes do.
  const ramp = (near: Vec3, far: Vec3, edge: Vec3, corner: Vec3) => {
    a.add(
      hull([near, far, edge, corner, [near[0], 0, near[2]], [far[0], 0, far[2]]], 'hdpe', color),
    )
    a.trim(rail(near, far, 0.006, 'gaffer', charcoal))
  }
  ramp([deck, low, -half], [deck, low, half], [line, 0, -half - run], [line, 0, half + run])
  a.trim(box([line, 0.003, 0], [tape, 0.005, 2 * (half + run)], 'gaffer', color))
  for (const s of wings) {
    block(step / 2, s * lane, step, half - center, mid)
    block(step + span / 2, (s * half) / 2, span, half, low)
    ramp(
      [step, low, s * half],
      [deck, low, s * half],
      [step, 0, s * (half + run)],
      [line, 0, s * (half + run)],
    )
    a.trim(
      box(
        [(step + line) / 2, 0.003, s * (half + run)],
        [line - step, 0.005, tape],
        'gaffer',
        color,
      ),
    )
    // Low steel rails leave a lane between the depot and loading station.
    const depth = 43.625 * inch,
      breadth = 21.75 * inch
    a.add(
      box([depth / 2, 0.014, s * (half + breadth + 0.038)], [depth, 0.028, 0.076], 'steel', color),
      box(
        [depth + 0.038, 0.014, s * (half + breadth / 2)],
        [0.076, 0.028, breadth + 0.15],
        'steel',
        color,
      ),
    )
    for (const x of [0.05, depth - 0.05])
      a.trim(tube([x, 0.03, s * (half + breadth + 0.038)], 0.012, 0.005, 'steel', silver))
  }
}

export function arena(build: Build) {
  const a = build('carpet')
  a.add(box([length / 2, -0.033, middle], [length, 0.066, width], 'carpet', 0x45494f))
  // Support a missed shot outside the guardrail until field staff retrieve it.
  a.add({
    ...box([length / 2, -0.092, middle], [length + 32, 0.128, width + 32], 'carpet'),
    hidden: true,
  })
  a.trim(box([length / 2, 0.001, middle], [length, 0.002, tape], 'gaffer', 0x282a30))
  const cable = build('cable-protector')
  cable.add(box([length / 2, 0.011, 1.823], [0.204, 0.022, 3.646], 'steel', black))
  for (let i = 0; i < 3; i++)
    cable.trim(box([length / 2, 0.023, 0.595 + i * 1.2], [0.122, 0.004, 1.18], 'steel', charcoal))
  for (const s of wings) {
    const z = middle + s * middle
    const b = build('guardrail' + s, [0, 0, z])
    b.add(
      box([length / 2, 0.242, s * 0.01], [length, 0.423, 0.02], 'polycarbonate'),
      box([length / 2, 0.46, s * 0.01], [length, 0.047, 0.062], 'aluminum', silver),
      box([length / 2, 0.025, s * 0.01], [length, 0.05, 0.062], 'aluminum', 0x828b99),
    )
    for (let i = 0; i <= 14; i++) {
      const x = (i * length) / 14
      b.trim(
        box([x, 0.241, s * 0.029], [0.038, 0.482, 0.039], 'aluminum'),
        box([x, 0.024, s * 0.135], [0.085, 0.048, 0.27], 'steel', charcoal),
        rail([x, 0.021, s * 0.233], [x, 0.382, s * 0.04], 0.029),
      )
      for (const y of [0.09, 0.394])
        b.trim(tube([x, y, -0.003 * s], 0.012, 0.016, 'steel', charcoal, alongZ))
    }
    for (const x of [3.48, length - 3.48]) {
      for (const edge of wings)
        b.trim(box([x + edge * 0.481, 0.244, 0], [0.035, 0.482, 0.058], 'aluminum', silver))
      b.trim(box([x, 0.458, -s * 0.021], [0.28, 0.034, 0.019], 'vinyl', 0xf2b536))
    }
  }
  for (const side of sides) {
    wall(build, side)
    platform(build, side)
  }
  for (const s of stations) loading(build, s)
}
