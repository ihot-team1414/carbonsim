import { beforeAll, expect, test } from 'bun:test'
import {
  contactMaterial,
  materialIds,
  materials,
  pieceMaterial,
  surfaces,
  wheelMaterial,
  type MaterialId,
  type WheelMaterialId,
} from '../shared/materials'
import {
  checkField,
  checkPiece,
  gravity,
  loadPhysics,
  RigidWorld,
  softRing,
  type PieceSpec,
} from '../shared/physics/rigid'
import type { Roller } from '../shared/robot'

beforeAll(loadPhysics)

// Test specimens in SI. Hold geometry, mass, inertia and air resistance separate
// from the material. c = I / (m r²), for a hollow shell or a uniform foam ball.
const specimens = {
  cargo: { radius: 0.12065, mass: 0.2693, c: 2 / 3, drag: 0.0151 },
  tennis: { radius: 0.0335, mass: 0.0577, c: 2 / 3, drag: 0.0012 },
  fuel: { radius: 0.075, mass: 0.215, c: 2 / 5, drag: 0.005 },
}
type Ball = keyof typeof specimens

function ball(kind: Ball): PieceSpec {
  const { radius, mass, c, drag } = specimens[kind]
  const moment = c * mass * radius ** 2
  return {
    body: [{ shape: { type: 'ball', radius } }],
    mass,
    inertia: [moment, moment, moment],
    drag,
    ...pieceMaterial(kind),
  }
}

test('each contact pair has bounded restitution and the reference floor is neutral', () => {
  expect(checkField({ surfaces })).toEqual([])
  expect(Object.keys(surfaces)).toEqual([...materialIds])
  expect(surfaces.carpet).toEqual({ friction: 1, restitution: 1 })
  for (const id of materialIds) {
    const { name, source, color, metalness, roughness, material, wheel } = materials[id]
    expect(name.trim().length).toBeGreaterThan(0)
    expect(source.trim().length).toBeGreaterThan(0)
    expect(Number.isInteger(color) && color >= 0 && color <= 0xffffff).toBeTrue()
    for (const v of [metalness, roughness]) expect(v >= 0 && v <= 1).toBeTrue()
    if (wheel) {
      expect(wheel.stiffness).toBeGreaterThan(0)
      expect(wheel.friction).toBeGreaterThan(0)
    }
    const piece = pieceMaterial(id)
    expect(Object.keys(piece).sort()).toEqual(['material', 'skin'])
    expect(checkPiece({ ...ball('fuel'), ...piece }), id).toEqual([])
    expect(contactMaterial(id, 'carpet')).toEqual(material)
    for (const face of materialIds) {
      const { friction, restitution } = contactMaterial(id, face)
      expect(friction).toBe(material.friction * surfaces[face].friction)
      expect(restitution).toBe(material.restitution * surfaces[face].restitution)
      expect(restitution, `${id} against ${face}`).toBeLessThanOrEqual(1)
    }
  }
})

test('tuning one skin or wheel leaves all later builds alone', () => {
  const local = pieceMaterial('cube')
  local.material.friction = 0.1
  local.skin.stiffness = 900
  expect(pieceMaterial('cube')).toEqual({
    material: { friction: 0.52, restitution: 0.45 },
    skin: { stiffness: 200, firm: 0.05, relaxation: 0.008 },
  })
  const rubber = wheelMaterial('tread')
  rubber.stiffness = 2000
  expect(wheelMaterial('tread')).toEqual({ stiffness: 3000, friction: 0.9 })
  // Local compression and the bending of the whole ring use different springs.
  const ring = softRing(0.1524, 0.0254, materials.note.elastic)
  expect(ring.bends![0].relaxation).toBe(0.003)
  expect(pieceMaterial('note').skin).toEqual({
    stiffness: (Math.PI / 4) * 0.5e6 * 0.05,
    firm: 0.018,
    relaxation: 0.012,
  })
})

function onFloor<T>(
  surface: MaterialId,
  piece: PieceSpec,
  run: (world: RigidWorld) => T,
  rate = 120,
): T {
  const world = new RigidWorld({
    rate,
    surfaces,
    pieces: { piece },
    fixtures: [
      {
        id: 'floor',
        parts: [{ shape: { type: 'box', half: [8, 0.5, 8] }, at: [0, -0.5, 0], surface }],
      },
    ],
  })
  try {
    return run(world)
  } finally {
    world.free()
  }
}

function rebound(kind: Ball, surface: MaterialId, height: number, rate = 120) {
  const { radius } = specimens[kind]
  return onFloor(
    surface,
    ball(kind),
    (world) => {
      const id = world.add('piece', { position: [0, height + radius, 0] })
      let top = 0
      while (world.time < 2) {
        world.step()
        const { position, velocity } = world.get(id)!
        if (velocity[1] > 0) top = Math.max(top, position[1] - radius)
        else if (top > 0) break
      }
      return top
    },
    rate,
  )
}

test('FIRST 2022 §5.7 and ITF Type 2 drops, measured from the bottom of the ball', () => {
  for (const rate of [60, 120, 240]) {
    const cargo = rebound('cargo', 'carpet', 0.9144, rate)
    expect(cargo).toBeGreaterThanOrEqual(0.635)
    expect(cargo).toBeLessThanOrEqual(0.762)
    const tennis = rebound('tennis', 'granite', 2.54, rate)
    expect(tennis).toBeGreaterThanOrEqual(1.35)
    expect(tennis).toBeLessThanOrEqual(1.47)
  }
})

test('the two tennis ball skins agree with separate static compression estimates', () => {
  // Indent the skin alone, before adding the flexibility of a real wheel.
  function force(kind: 'cargo' | 'tennis', dent: number) {
    const { stiffness, firm } = materials[kind].skin
    return stiffness * dent * (1 + (dent / firm) ** 2)
  }
  // ITF forward deformation is the sum of two opposed dents under 18 lbf.
  const load = 18 * 4.44822
  expect(force('tennis', 0.0056 / 2)).toBeLessThan(load)
  expect(force('tennis', 0.0074 / 2)).toBeGreaterThan(load)
  // Approximate 19.6 cm² contact patch at 10 mm, see the guide. Pressure
  // alone sets the force scale here. The bladder and cover also resist bending.
  const psi = force('cargo', 0.01) / 0.00196 / 6894.76
  expect(psi).toBeGreaterThanOrEqual(3)
  expect(psi).toBeLessThanOrEqual(4)
})

test('successive steel rebounds lose height even for fresh Cargo without air drag', () => {
  // This is a high-restitution pair. A bad surface multiplier can pump energy
  // into each successive impact even when the first bounce looks plausible.
  onFloor('steel', { ...ball('cargo'), drag: 0 }, (world) => {
    const { radius } = specimens.cargo
    const height = 0.9144
    const id = world.add('piece', { position: [0, height + radius, 0] })
    const peaks = [height]
    let rising = false
    while (world.time < 6 && peaks.length < 6) {
      world.step()
      const { position, velocity } = world.get(id)!
      if (rising && velocity[1] <= 0) peaks.push(position[1] - radius)
      rising = velocity[1] > 0
    }
    expect(peaks).toHaveLength(6)
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeLessThan(peaks[i - 1])
  })
})

test('the same foam ball loses more energy to a backstop than to a clear guardrail', () => {
  const net = rebound('fuel', 'net', 1)
  const bumper = rebound('fuel', 'bumper', 1)
  const floor = rebound('fuel', 'carpet', 1)
  const rail = rebound('fuel', 'polycarbonate', 1)
  expect(net).toBeLessThan(bumper)
  expect(bumper).toBeLessThan(floor)
  expect(floor).toBeLessThan(rail)
  // With drag and step error a single-point bounce should still be close to e²h.
  expect(rail).toBeCloseTo(contactMaterial('fuel', 'polycarbonate').restitution ** 2, 1)
})

test('a nylon-covered Power Cube slides farther on the HDPE plate than on carpet', () => {
  const mass = 1.474,
    width = 0.3302,
    height = 0.2794
  const moment = (mass * (width ** 2 + height ** 2)) / 12
  const crate: PieceSpec = {
    body: [{ shape: { type: 'box', half: [width / 2, height / 2, width / 2], round: 0.012 } }],
    mass,
    inertia: [moment, (mass * width ** 2) / 6, moment],
    ...pieceMaterial('powerCube'),
  }
  function slide(surface: MaterialId) {
    return onFloor(surface, crate, (world) => {
      const speed = 2
      const id = world.add('piece', { position: [0, height / 2, 0], velocity: [speed, 0, 0] })
      const deceleration = contactMaterial('powerCube', surface).friction * gravity
      world.advance(speed / deceleration + 0.2)
      const { position, velocity } = world.get(id)!
      expect(Math.abs(velocity[0])).toBeLessThan(0.01)
      expect(Math.abs(position[0] - speed ** 2 / (2 * deceleration))).toBeLessThan(0.01)
      return position[0]
    })
  }
  expect(slide('hdpe')).toBeGreaterThan(slide('carpet'))
})

test('a sliding ball spins up at the rate set by friction and its mass distribution', () => {
  // Isolate sliding friction. At rolling contact v + rω = 0. The tangential
  // impulse changes speed by Δv and rim speed by Δv/c, so v_roll = v0/(1+c).
  for (const kind of ['fuel', 'cargo'] as const) {
    const { radius, c } = specimens[kind]
    for (const surface of ['carpet', 'uhmw', 'rubber'] as const) {
      onFloor(surface, { ...ball(kind), drag: 0 }, (world) => {
        const v0 = 3
        const id = world.add('piece', { position: [0, radius, 0], velocity: [v0, 0, 0] })
        const speed = v0 / (1 + c)
        const start = (v0 - speed) / (contactMaterial(kind, surface).friction * gravity)
        const p = world.get(id)!
        while (world.time < 1 && p.velocity[0] + radius * p.spin[2] > 0.01) world.step()
        expect(Math.abs(world.time - start)).toBeLessThan(2 * world.dt)
        expect(Math.abs(p.velocity[0] - speed)).toBeLessThan(0.02)
        expect(Math.abs(radius * p.spin[2] + speed)).toBeLessThan(0.025)
      })
    }
  }
})

// Two opposed rollers, 6 mm of squeeze per side, starting at rest. No pocket,
// shot velocity or scripted release impulse. Measure the first free step.
function eject(kind: Ball, wheel: WheelMaterialId, stiffnessScale = 1) {
  const piece = ball(kind)
  piece.skin.stiffness *= stiffnessScale
  return onFloor('carpet', piece, (world) => {
    const offset = specimens[kind].radius + 0.035 - 0.006
    const roller = (side: 1 | -1): Roller => ({
      id: side > 0 ? 'top' : 'bottom',
      link: 'base',
      at: [0.6, 0.6 + side * offset, 0],
      axis: [0, 0, 1],
      radius: 0.035,
      width: 0.025,
      wheels: [0],
      inward: side > 0 ? -1 : 1,
      speed: 3,
      ...wheelMaterial(wheel),
    })
    const robot = world.addRobot(
      {
        id: 'press',
        name: 'Press',
        team: 0,
        credit: { url: '', terms: '' },
        half: 0.2,
        mass: 45,
        joints: [],
        colliders: [],
        rollers: [roller(-1), roller(1)],
        poses: { ready: [] },
        pockets: [],
        handles: {},
      },
      { x: 0, z: 0, yaw: 0 },
      'ready',
    )
    const id = world.add('piece', { position: [0.6, 0.6, 0] })
    world.advance(0.2)
    expect(robot.held[0]?.id).toBe(id)
    robot.eject()
    let peak = 0
    while (world.time < 0.5) {
      world.step()
      const grip = robot.gripping[0]
      if (grip) peak = Math.max(peak, grip.force)
      else if (peak > 0) {
        const p = world.get(id)!
        expect(p.holder).toBeUndefined()
        return { peak, speed: p.velocity[0] }
      }
    }
    throw new Error(`${kind} did not exit the ${wheel} rollers`)
  })
}

test('wheel compliance changes compression force and the speed of a real ejection', () => {
  for (const kind of ['cargo', 'fuel'] as const) {
    const soft = eject(kind, 'flywheel')
    const rubber = eject(kind, 'tread')
    const hard = eject(kind, 'hardWheel')
    expect(soft.peak).toBeLessThan(rubber.peak)
    expect(rubber.peak).toBeLessThan(hard.peak)
    expect(soft.speed).toBeGreaterThan(0.5)
    expect(soft.speed).toBeLessThan(rubber.speed)
    expect(rubber.speed).toBeLessThan(hard.speed)
    expect(hard.speed).toBeLessThan(3)
  }
})

test('a 10% increase in Fuel stiffness affects hard rollers more than soft ones', () => {
  // FIRST and AndyMark measured at least this much stiffening over time.
  // Keep mass fixed to isolate the springs in series at the original gap.
  function sensitivity(wheel: WheelMaterialId) {
    const factor = 1.1
    const skin = materials.fuel.skin.stiffness
    const rim = wheelMaterial(wheel).stiffness
    const expected = (factor * (rim + skin)) / (rim + factor * skin)
    const measured = eject('fuel', wheel, factor).peak / eject('fuel', wheel).peak
    expect(Math.abs(measured - expected)).toBeLessThan(0.015)
    return measured
  }
  expect(sensitivity('hardWheel')).toBeGreaterThan(sensitivity('flywheel'))
})
