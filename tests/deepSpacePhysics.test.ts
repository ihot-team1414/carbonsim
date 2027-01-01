import { expect, test } from 'bun:test'
import { makeSimulation, neutral } from '../shared/game'
import { stop } from '../shared/physics/drive'
import { gravity } from '../shared/physics/gravity'
import { loadPhysics, type RigidRobot } from '../shared/physics/rigid'
import { compose, rotate } from '../shared/physics/rigid/math'
import { FieldCrew } from '../src/2019/crew'
import { DepotView } from '../src/2019/depot'
import { approach, Dock } from '../src/2019/drive'
import type { Report } from '../src/2019/feedback'
import { atBrushes, bucket, field, floors, verticalPanel } from '../src/2019/field'
import { clearedLine, habLevel } from '../src/2019/hab'
import {
  ballRadius,
  bays,
  fromWall,
  hab,
  hatchHeight,
  inch,
  length,
  local,
  middle,
  offset,
  panelY,
  point,
  stations,
  width,
} from '../src/2019/layout'
import { Pilot } from '../src/2019/pilot'
import { pieces } from '../src/2019/pieces'
import { Loaders, Referee } from '../src/2019/referee'
import {
  cargoReach,
  casters,
  footClearance,
  open,
  panelPress,
  panelReach,
  robot,
  wheelbase,
} from '../src/2019/robot'
import { hookId, panelSeat } from '../src/2019/spacecraft'
import { expectPose } from './posed'

await loadPhysics()

test('Meridian assigns contact stock to every part, including the caster tread on each jack', () => {
  for (const { link, shape, surface } of robot.colliders) {
    expect(surface).toBeDefined()
    if (link === 'jack' || link === 'frontJack')
      expect(surface).toBe(shape.type === 'cylinder' ? 'rubber' : 'steel')
    if (link === 'skirt') expect(surface).toBe('bumper')
  }
})

test('Cargo rebounds higher off the fixed elevator rail than off the padded rear bumper', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    // Lower the moving stage clear of the fixed rail. Both targets share the base link.
    sim.addRobot(robot, { x: 4, z: middle, yaw: 0 }, 'Floor')
    const drop = (x: number, top: number) => ({
      id: world.add('cargo2019', { position: [4 + x, top + ballRadius + 0.8, middle] }),
      top,
      peak: 0,
    })
    const drops = [drop(-0.34, 0.1905), drop(-0.04, 1.2)]
    for (let i = 0; i < world.rate; i++) {
      sim.step([stop])
      for (const d of drops) {
        const ball = world.get(d.id)!
        if (ball.velocity[1] > 0) d.peak = Math.max(d.peak, ball.position[1] - ballRadius - d.top)
      }
    }
    const [bumper, rail] = drops
    expect(bumper.peak).toBeGreaterThan(0.03)
    expect(rail.peak).toBeGreaterThan(0.25)
    expect(rail.peak).toBeGreaterThan(3 * bumper.peak)
  } finally {
    sim.free()
  }
})

test('independent bench starts sample the four HAB wheel contacts on either alliance', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const center = sim.addRobot(robot, { x: 0.69, z: middle, yaw: 0 })
    const side = sim.addRobot(robot, { x: length - 0.69, z: middle + hab.lane, yaw: Math.PI })
    const low = sim.addRobot(robot, { x: 1.68, z: middle - hab.lane, yaw: 0 })
    const ramp = sim.addRobot(robot, { x: (hab.deck + hab.line) / 2, z: middle, yaw: 0 })
    for (let i = 0; i < world.rate / 2; i++) sim.step([stop, stop, stop, stop])
    const heights = [hab.high, hab.mid, hab.low, hab.low / 2]
    for (const [i, r] of world.robots.entries())
      expect(Math.abs(r.chassis.y! - heights[i])).toBeLessThan(0.012)
    expect([habLevel('blue', center), habLevel('red', side), habLevel('blue', low)]).toEqual([
      3, 2, 1,
    ])
    expect(ramp.chassis.pitch).toBeLessThan(-0.1)
    const x = hab.line + inch + robot.half + 0.001
    expect(clearedLine('blue', { x, z: middle, yaw: 0 })).toBeTrue()
    expect(clearedLine('blue', { x, z: middle, yaw: Math.PI / 4 })).toBeFalse()
    expect(clearedLine('red', { x: length - x, z: middle, yaw: 0 })).toBeTrue()
  } finally {
    sim.free()
  }
})

test('the Hatch 1 bench pocket places the bore around the mandrel at any heading', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const r = sim.addRobot(robot, { x: 4, z: middle, yaw: 0.83 }, 'Hatch 1')
    const pocket = robot.pockets.find((p) => p.piece === 'hatch')!
    const seat = compose(r.link(pocket.link), { position: pocket.at, rotation: pocket.rotation! })
    const panel = world.add('hatch', seat)
    expect(r.grasp(panel)).toBeTruthy()
    for (let i = 0; i < world.rate / 2; i++) sim.step([stop])
    expect(r.held.map((p) => p.id)).toEqual([panel])
  } finally {
    sim.free()
  }
})

test('brushes keep a panel until the fingers can grip it, then replenish at the wall', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const loader = new Loaders(world)
    const s = stations[0]
    const yaw = s.yaw + Math.PI
    const q = { ...offset(s, atBrushes + panelReach), yaw }
    const r = sim.addRobot(robot, { ...offset(s, 1.11), yaw }, 'Hatch 1')
    const panel = world.waiting(s.id)!
    for (let i = 0; i < world.rate * 4; i++) {
      const time = world.time
      if (time < 0.3) expect(world.waiting(s.id)).toBe(panel)
      if (!r.held.length) {
        r.intake('hatch')
        loader.request(r, 'blue')
      } else r.stop()
      loader.stock()
      sim.step([approach(r.chassis, time < 1.6 ? q : { ...offset(s, 1.56), yaw }, 0.55)])
    }
    expect(r.held.map((p) => p.id)).toEqual([panel])
    expect(world.get(panel)!.position[0]).toBeGreaterThan(0.82)
    const next = world.waiting(s.id)!
    expect(next).not.toBe(panel)
    expect(world.get(next)?.position[1]).toBeCloseTo(hatchHeight, 4)
  } finally {
    sim.free()
  }
})

for (const [name, rate, reverse] of [
  ['blue-north-bow', 120, 0],
  ['blue-north-bow', 120, 0.405],
  ['blue-rocket-north-far-0', 120, 0.405],
  ['blue-rocket-north-far-0', 120, 1.4],
  ['blue-rocket-north-far-0', 240, 1.4],
] as const) {
  test(`${name} holds a two-strip press and lets 64 mm misses drop · ${reverse} m/s retreat at ${rate} Hz`, () => {
    const backAt = 1.48
    const flat = Math.cos(Math.PI / 18)
    for (const across of [0, 0.064, -0.064]) {
      const sim = makeSimulation({ ...field, rate }, pieces)
      try {
        const { world } = sim
        const b = bays.find((b) => b.id === name)!
        const yaw = b.yaw + Math.PI
        const press = { ...offset(b, panelReach + panelSeat - panelPress, across), yaw }
        const back = { ...offset(b, 1.46, across), yaw }
        const r = sim.addRobot(robot, { ...offset(b, 0.975, across), yaw }, 'Hatch 1')
        const pilot = new Pilot(r, 'blue', 17, new Map(), new DepotView())
        const loaders = new Loaders(world)
        const board: Report = { panels: new Set(), cargo: new Set(), left: new Set([r.id]) }
        const ref = new Referee(world, ['blue'])
        const id = world.add('hatch', {
          position: r.link('plunger').position,
          rotation: verticalPanel(yaw),
        })
        const panel = world.get(id)!
        let both = 0,
          single = 0,
          floor = 0,
          flatAt = 0
        let regripped = false,
          attached = false
        for (let i = 0; i < world.rate * 3.5; i++) {
          const t = world.time
          if (t === 1.25) expect(panel.holder).toBe(r.id)
          // A tap and a held button should both finish the withdrawal.
          const eject = across < 0 ? t >= 1.25 && t < 2.25 : t === 1.25
          const drive =
            t < backAt ? approach(r.chassis, press, 0.405) : approach(r.chassis, back, reverse)
          sim.step([pilot.step(t, board, loaders, { ...neutral, ...drive, eject })])
          ref.update()
          if (t < 1.25 && r.held.length) {
            const contacts = world
              .contacts(id)
              .filter((c) => c.other.id === hookId(b) && c.force >= 0.01)
            const strips = new Set(
              contacts.map((c) => Math.sign(local(b, { x: c.at[0], z: c.at[2] }).across)),
            )
            if (strips.size === 1) single++
            if (strips.size === 2) both++
            expect(ref.panels.size).toBe(0)
          } else if (t >= 1.25) {
            regripped ||= panel.holder !== undefined
            attached ||= panel.gate !== undefined || ref.panels.has(b)
            if (!floor && world.contacts(id).some((c) => c.other.id === 'carpet' && c.force > 0))
              floor = world.time
            if (
              floor &&
              !flatAt &&
              panel.position[1] < 0.06 &&
              Math.abs(rotate(panel.rotation, [0, 1, 0])[1]) > flat
            )
              flatAt = world.time
          }
        }
        expect(regripped).toBeFalse()
        expectPose(r, robot.poses.stow)
        if (across === 0) {
          expect(both).toBeGreaterThan(world.rate * 0.2)
          expect(floor).toBe(0)
          expect(world.waiting(hookId(b))).toBe(id)
          expect(ref.panels.get(b)).toBe(id)
          expect(ref.scores.blue.panels).toBe(1)
          // Separately check that removing a scored piece also clears its credit.
          world.remove(id)
          for (let i = 0; i < 4; i++) {
            sim.step([stop])
            ref.update()
          }
          expect(ref.scores.blue.panels).toBe(0)
        } else {
          expect(single).toBeGreaterThan(world.rate * 0.2)
          expect(both).toBe(0)
          expect(attached).toBeFalse()
          expect(world.waiting(hookId(b))).toBeUndefined()
          expect(ref.scores.blue.panels).toBe(0)
          expect(floor).toBeGreaterThan(backAt)
          expect(floor).toBeLessThan(2.1)
          if (reverse === 0) {
            // With the chassis still close, the loose ring can lean on the bow.
            const loaded = world.contacts(id).filter((c) => c.force > 0)
            expect(loaded.some((c) => c.other.id === 'carpet')).toBeTrue()
            expect(loaded.some((c) => c.other.id === b.id)).toBeTrue()
            expect(flatAt).toBe(0)
            continue
          }
          // A slow retreat can still leave it leaning on the bow.
          const leaning = world
            .contacts(id)
            .some((c) => c.force > 0 && c.other.type === 'fixture' && c.other.id !== 'carpet')
          if (reverse < 1 && leaning) continue
          expect(flatAt).toBeGreaterThanOrEqual(floor)
          // SVR Final 2, frames 463–480, took 17 frames at 30 fps. Our robot needs
          // a little longer to get going. The actual speed there is hidden.
          if (reverse === 1.4) expect(flatAt - backAt).toBeLessThanOrEqual(32 / 30)
          expect(panel.position[1]).toBeLessThan(0.06)
          expect(Math.abs(rotate(panel.rotation, [0, 1, 0])[1])).toBeGreaterThan(flat)
        }
      } finally {
        sim.free()
      }
    }
  })
}

test('only a null cover retains its staged Cargo when the two ship floors tip', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const ref = new Referee(world, [])
    const open = bays.find((b) => b.id === 'blue-north-bow')!
    const blank = bays.find((b) => b.id === 'blue-south-ship-2')!
    const feed = (b: typeof open) => world.add('cargo2019', { position: point(b, -0.278, 0.468) })
    const [leak, kept] = [feed(open), feed(blank)]
    for (let i = 0; i < 5 * world.rate; i++) {
      if (i === world.rate) {
        expect(world.settled(bucket(open))).toEqual([leak])
        expect(ref.scores.blue.cargo).toBe(1)
      }
      if (i === world.rate) for (const id of floors) world.release(id)
      sim.step([])
      ref.update()
    }
    expect(world.get(leak)!.position[1]).toBeLessThan(0.19)
    expect(world.settled(bucket(open))).toEqual([])
    expect(world.settled(bucket(blank))).toEqual([kept])
    expect(ref.scores.blue).toMatchObject({ panels: 0, cargo: 1, points: 3 })
    world.remove(kept)
    for (let i = 0; i < 4; i++) {
      sim.step([])
      ref.update()
    }
    expect(ref.scores.blue.points).toBe(0)
  } finally {
    sim.free()
  }
})

test('powered rollers shoot through the top rocket port, a weak shot stays outside', () => {
  for (const power of [0.92, 0.09]) {
    const sim = makeSimulation(field, pieces)
    try {
      const { world } = sim
      const b = bays.find((b) => b.id === 'blue-rocket-north-home-2')!
      const r = sim.addRobot(
        robot,
        { ...offset(b.port, cargoReach + 0.186, 0.021), yaw: b.port.yaw + Math.PI },
        'Port 3',
      )
      const ref = new Referee(world, ['blue'])
      // This rig fixes physical backstops in place. The referee did not see
      // their attachment, so even a ball in its resting region earns zero.
      for (const face of bays.filter((a) => a.port === b.port && a.level === b.level)) {
        const id = world.add('hatch', {
          position: point(face, panelSeat, panelY(face)),
          rotation: verticalPanel(face.yaw),
        })
        world.take(hookId(face), id)
      }
      const id = world.add('cargo2019', { position: point(b.port, 0.186, r.joints[0], 0.021) })
      for (let i = 0; i < world.rate * 4; i++) {
        if (i === Math.round(0.3 * world.rate)) expect(r.held[0].id).toBe(id)
        if (world.time >= 0.38 && world.time < 0.6) r.eject(power, 'cargo2019')
        else r.stop()
        sim.step([stop])
        ref.update()
      }
      const [x, , z] = world.get(id)!.position
      expect(local(b.port, { x, z }).out < 0).toBe(power > 0.5)
      expect(world.settled(bucket(b))).toEqual(power > 0.5 ? [id] : [])
      expect(ref.scores.blue.cargo).toBe(0)
    } finally {
      sim.free()
    }
  }
})

test('the depot spotter delivers an earlier position after camera latency', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const eye = new DepotView()
    const z = middle - 2.12
    const id = world.add('cargo2019', { position: [1.8, 0.17, z], velocity: [1, 0, 0] })
    world.add('cargo2019', { position: [2.2, 0.88, z] })
    eye.record(world)
    expect(eye.leading(0.079, 'blue', -1)).toBeUndefined()
    for (let i = 0; i < 0.1 * world.rate; i++) {
      sim.step([])
      eye.record(world)
    }
    expect(eye.leading(0.1, 'blue', -1)?.x).toBeCloseTo(1.8, 4)
    expect(world.get(id)!.position[0]).toBeGreaterThan(1.85)
    expect(eye.leading(0.1, 'red', -1)).toBeUndefined()
  } finally {
    sim.free()
  }
})

test('a ball over the rail returns with its identity and a continuous trajectory', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const crew = new FieldCrew(world)
    const id = world.add('cargo2019', {
      position: [3.41, 1.16, width - 0.34],
      velocity: [0, 0, 2.48],
    })
    const ball = world.get(id)!
    let out = false,
      owned = false
    let max = 0
    for (let i = 0; i < 5 * world.rate; i++) {
      const before = ball.position
      crew.step()
      sim.step([])
      const [x, y, z] = ball.position
      max = Math.max(max, Math.hypot(x - before[0], y - before[1], z - before[2]))
      if (z > width + 0.28) out = true
      if (ball.gate) owned = true
    }
    expect(out && owned).toBeTrue()
    expect(world.get(id)).toBe(ball)
    expect(ball.gate).toBeUndefined()
    expect(max).toBeLessThan(6 * world.dt)
    expect(ball.position[2]).toBeLessThan(width - 0.3)
    expect(world.pieces).toHaveLength(1)
  } finally {
    sim.free()
  }
})

test('driving into a HAB riser meets the bumper stop and cannot climb unaided', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const bot = sim.addRobot(robot, { x: 3.65, z: middle, yaw: Math.PI })
    let touched = false
    for (let i = 0; i < world.rate * 3; i++) {
      sim.step([{ vx: -4.4, vz: 0, omega: 0 }])
      touched ||= bot.clashes.some((hit) => hit.other.id === 'blue-hab')
    }
    expect(touched).toBeTrue()
    expect(habLevel('blue', bot)).toBe(1)
    // Flat out against it, the nose can ride up a little.
    expect(Math.abs(bot.chassis.y! - hab.low)).toBeLessThan(0.05)
  } finally {
    sim.free()
  }
})

test('HAB lift timing follows the bumper rise, then each axle transfers before its caster folds', () => {
  for (const [side, rate, seed] of [
    ['blue', 120],
    ['red', 240],
    ['blue', 120, 2], // Front jack runs faster than nominal and rear jack slower.
  ] as const) {
    const sim = makeSimulation({ ...field, rate }, pieces, seed)
    try {
      const dock = new Dock(side, 0)
      // Start on Level 1 with the end effector clear of the Level 3 deck.
      const r = sim.addRobot(robot, dock.target(), 'Cargo ship')
      const heights = [r.chassis.y!]
      const jacks = r.spec.joints.filter((j) => j.id === 'jack' || j.id === 'frontJack')
      const fastest = Math.max(...jacks.map((j) => j.rate))
      const step = hab.high - hab.low
      let frontGap = Infinity,
        rearGap = Infinity,
        jump = 0,
        slip = 0
      let frontSet: number | undefined, rearSet: number | undefined
      for (let i = 0; i < 8 * rate; i++) {
        const [oldRear, oldFront] = r.joints.slice(3, 5)
        sim.step([dock.drive(r)])
        const y = r.chassis.y!
        jump = Math.max(jump, Math.abs(y - heights.at(-1)!))
        heights.push(y)
        const out = fromWall(side, r.chassis.x) - hab.step
        const [rear, front] = r.joints.slice(3, 5)
        // The folded feet clear the floor a little. Past that the jacks carry it.
        if (out > wheelbase && oldFront > 0.03 && oldRear > 0.03)
          slip = Math.max(slip, Math.abs(y - hab.low + footClearance - (oldFront + oldRear) / 2))
        if (front > 0.01) frontGap = Math.min(frontGap, out - casters.front - casters.radius)
        if (rear > 0.01) rearGap = Math.min(rearGap, out - casters.rear - casters.radius)
        // Once a jack is shorter than the step, the wheel must already be over the edge.
        if (oldFront >= step && front < step) frontSet = wheelbase - out
        if (oldRear >= step && rear < step) rearSet = -wheelbase - out
        if (habLevel(side, r) === 3) break
      }
      const rise = Math.max(...heights) - hab.low
      const mark = (fraction: number) =>
        heights.findIndex((y) => y >= hab.low + fraction * rise) / rate
      // It rocks a few millimetres on its feet as it starts and stops.
      const rock = 0.008
      expect(rise).toBeWithin(step, step + 0.013 + rock)
      // 22, 26 and 25 frames at 30 fps in the three 254 lifts.
      expect(mark(0.9) - mark(0.1)).toBeGreaterThanOrEqual(22 / 30)
      expect(mark(0.9) - mark(0.1)).toBeLessThanOrEqual(30 / 30)
      expect(slip).toBeLessThan(rock)
      expect(jump).toBeLessThanOrEqual((1.5 * fastest) / rate)
      expect(frontSet).toBeGreaterThan(0)
      expect(rearSet).toBeGreaterThan(0)
      expect(Math.min(frontGap, rearGap)).toBeGreaterThan(0.01)
      for (const jack of r.joints.slice(3, 5)) expect(jack).toBeCloseTo(0, 1)
      expect(Math.abs(r.chassis.y! - hab.high)).toBeLessThan(0.01)
      expect(habLevel(side, r)).toBe(3)
    } finally {
      sim.free()
    }
  }
})

test('on its jacks the robot can only creep on its small driven feet, and stays level', () => {
  const rate = 120
  const raise = (lane: number) => {
    const sim = makeSimulation({ ...field, rate }, pieces, 3)
    const r = sim.addRobot(robot, { x: 1.7, z: middle + lane * hab.lane, yaw: Math.PI })
    return { sim, r }
  }
  const travel = hab.high - hab.low + 0.013
  // The mass centre stands 83 cm over front feet 15 cm ahead of it. Its tyres
  // could tip it at 1.7 m/s², but they are off the floor.
  const peaks = [1, 5].map((acceleration) => {
    const { sim, r } = raise(0)
    try {
      r.aim([0.779, 0, open, travel, travel, 0, 0])
      for (let i = 0; i < 3 * rate; i++) sim.step([stop])
      // Nothing but its feet touches the floor now.
      expect(sim.support(0).wheels.some((w) => w.contact)).toBeFalse()
      expect(r.chassis.y!).toBeWithin(hab.low + travel - 0.02, hab.low + travel)
      let peak = 0
      for (let i = 0; i < rate; i++) {
        const speed = i < 0.12 * rate ? (acceleration * i) / rate : 0
        // It faces the wall, so this drives it forward.
        sim.step([{ ...stop, vx: -speed }])
        peak = Math.max(peak, Math.abs(r.chassis.pitch!))
      }
      return peak
    } finally {
      sim.free()
    }
  })
  for (const peak of peaks) expect(peak).toBeLessThan(0.03)

  for (const lane of [0, 1]) {
    const { sim, r } = raise(lane)
    try {
      const dock = new Dock('blue', lane)
      let lean = 0
      for (let i = 0; i < 9 * rate; i++) {
        sim.step([dock.drive(r)])
        lean = Math.max(lean, Math.abs(r.chassis.pitch!) + Math.abs(r.chassis.roll!))
      }
      expect(habLevel('blue', r)).toBe(lane ? 2 : 3)
      expect(lean).toBeLessThan(0.05)
      expect(sim.support(0).phase).toBe('grounded')
    } finally {
      sim.free()
    }
  }
})

test('an extended caster pushed against the riser cannot gain the entire step as support', () => {
  for (const vx of [-0.42, -1.6]) {
    const sim = makeSimulation(field, pieces)
    try {
      const { world } = sim
      const bot = sim.addRobot(robot, { x: 1.69, z: middle, yaw: Math.PI })
      const travel = hab.high - hab.low + 0.013
      bot.aim([0.779, 0, open, travel, travel, 0, 0])
      for (let i = 0; i < 2.2 * world.rate; i++) sim.step([stop])
      const lifted = bot.chassis.y!
      expect(lifted).toBeWithin(hab.low + travel - 0.02, hab.low + travel)
      let peak = lifted
      // Bypass the driver interlock, as a shove from a second robot could.
      for (let i = 0; i < 2 * world.rate; i++) {
        sim.step([{ ...stop, vx }])
        peak = Math.max(peak, bot.chassis.y!)
      }
      // It may rear up on the energy of the blow, and no further.
      expect(peak).toBeLessThan(lifted + 0.03 + vx ** 2 / (2 * gravity))
      expect(
        bot.clashes.some((hit) => hit.link === 'frontJack' && hit.other.id === 'blue-hab'),
      ).toBeTrue()
      expect(bot.chassis.x).toBeCloseTo(hab.step + casters.front + casters.radius, 1)
      expect(bot.chassis.z).toBeCloseTo(middle, 1)
      expect(Math.abs(bot.chassis.pitch!)).toBeLessThan(0.1)
      expect(habLevel('blue', bot)).toBe(0)
    } finally {
      sim.free()
    }
  }
})

test('centred intake corrects a small station error, a steering command takes priority', () => {
  for (const [pose, kind] of [
    ['Hatch 1', 'hatch'],
    ['Chute', 'cargo2019'],
  ] as const) {
    const sim = makeSimulation(field, pieces)
    try {
      const { world } = sim
      const loaders = new Loaders(world)
      const s = stations[0]
      const r = sim.addRobot(robot, { ...offset(s, 1.066, 0.09), yaw: Math.PI + 0.135 }, pose)
      const pilot = new Pilot(r, 'blue', 17, new Map(), new DepotView())
      const report: Report = { panels: new Set([bays[0]]), cargo: new Set(), left: new Set([r.id]) }
      const input = { ...neutral, intake: true }
      const steering = pilot.step(0, report, loaders, { ...input, vx: 0.42, pose })
      expect(steering.vx).toBe(0.42)
      sim.step([steering])
      for (let i = 0; i < world.rate * 3 && !r.held.length; i++) {
        loaders.stock()
        sim.step([pilot.step(world.time, report, loaders, input)])
      }
      expect(r.held.map((p) => p.kind)).toEqual([kind])
    } finally {
      sim.free()
    }
  }
})
