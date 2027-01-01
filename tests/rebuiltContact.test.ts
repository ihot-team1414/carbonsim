import { expect, test } from 'bun:test'
import { makeSimulation, neutral, type Alliance } from '../shared/game'
import { contactMaterial } from '../shared/materials'
import { stop } from '../shared/physics'
import { gravity } from '../shared/physics/gravity'
import { add, relative, rotate } from '../shared/physics/rigid/math'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { season } from '../src/2026/game'
import { Counters } from '../src/2026/hub'
import { assistRange, inZone, Indexer } from '../src/2026/indexer'
import {
  across,
  along,
  barRadius,
  center,
  ends,
  homeYaw,
  hub,
  length,
  line,
  outpost,
  rim,
  rungs,
  sign,
  tower,
  trench,
  width,
} from '../src/2026/measurements'
import {
  beltSpeed,
  elevation,
  half,
  hookRadius,
  hookTravel,
  hopper,
  increment,
  poses,
  robot,
  shoe,
  shotYaw,
} from '../src/2026/robot'
import { Climber, dockingX, linedUp } from '../src/2026/tower'
import { Pilot } from '../src/2026/pilot'

const upper = robot.rollers.findIndex((r) => r.id === 'upper')
const lower = robot.rollers.findIndex((r) => r.id === 'lower')

// Stock, link, chassis-local XYZ on the exposed top face with the first hook
// raised, and measured 60 Hz rebound in metres. The rear bumper corner clears
// the side guard and the intake. The deck itself now consists of rollers.
const targets = [
  ['bumper', 'base', -0.34, 0.1905, half - 0.005, 0.047],
  ['uhmw', 'base', hopper.baffle, hopper.rim, 0, 0.187],
  ['polycarbonate', 'base', 0.313, hopper.rim, 0, 0.234],
  ['aluminum', 'base', 0.123, hopper.rim, hopper.halfWidth + 0.005, 0.238],
  ['steel', 'stay0', -0.386, hookTravel + 0.022 + 0.009, 0, 0.252],
  ['steel', 'lift0', -hookRadius, hookTravel + shoe, 0.228, 0.252],
] as const

test('glancing Fuel hits distinguish the bumper, baffle, return, rail, axle and hook', () => {
  for (const part of robot.colliders) expect(part.surface).toBeDefined()
  const s = makeSimulation(field, pieces)
  try {
    const bot = s.addRobot(robot, { x: 2, z: 2, yaw: 0 }, 'hook')
    // Let it sink into its tyres first.
    for (let i = 0; i < s.world.rate; i++) s.step([stop])
    const ids = targets.map(([, , x, y, z]) =>
      s.world.add('fuel', { position: [2 + x, y + radius, 2 + z], velocity: [6, -2, 0] }),
    )
    s.step([stop])
    expect(bot.gripping).toHaveLength(0)
    const [cover, baffle, guard, rail, axle, hook] = ids.map((id, i) => {
      const [stock, link] = targets[i]
      expect(s.world.contacts(id).map((c) => c.other)).toEqual([
        { type: 'robot', id: bot.id, link },
      ])
      const [vx, vy, vz] = s.world.get(id)!.velocity
      expect(Math.abs(vy / 2 - contactMaterial('fuel', stock).restitution)).toBeLessThan(0.01)
      expect(vz).toBeCloseTo(0, 3)
      return vx
    })
    // The bumper takes the most tangential speed out, the UHMW baffle the least.
    expect(cover).toBeLessThan(axle)
    expect(axle).toBeCloseTo(hook, 1)
    expect(axle).toBeLessThan(rail)
    expect(rail).toBeCloseTo(guard, 1)
    expect(rail).toBeLessThan(baffle)
    expect(baffle).toBeLessThan(6)
  } finally {
    s.free()
  }
})

test('a one-metre drop onto each Peregrine surface reproduces the reference rebound', () => {
  const s = makeSimulation(field, pieces)
  try {
    const bot = s.addRobot(robot, { x: 2, z: 2, yaw: 0 }, 'hook')
    const drops = targets.map(([stock, link, x, y, z, expected]) => {
      const id = s.world.add('fuel', { position: [2 + x, y + radius + 1, 2 + z] })
      return { id, stock, link, y, expected, landed: false, peak: 0 }
    })
    for (let tick = 0; tick < s.world.rate; tick++) {
      s.step([stop])
      for (const d of drops) {
        const ball = s.world.get(d.id)!
        if (!d.landed && ball.velocity[1] > 0) {
          const points = s.world.contacts(d.id)
          expect(points.map((c) => c.other)).toEqual([{ type: 'robot', id: bot.id, link: d.link }])
          // The rail and the guard under it share this load at the same point.
          if (d.stock === 'aluminum') {
            const force = points[0].force
            expect(force).toBeGreaterThan(70)
            expect(force).toBeLessThan(85)
            expect(s.world.contacts(d.id)[0].force).toBe(force)
          }
          d.landed = true
        }
        // The highest sampled position can fall one tick after the velocity turns down.
        if (d.landed) d.peak = Math.max(d.peak, ball.position[1] - radius - d.y)
      }
    }
    for (const d of drops) expect(d.peak).toBeCloseTo(d.expected, 2)
  } finally {
    s.free()
  }
})

test('a stowed robot clears the trench while an extended mast catches. The bump pitches a third robot', () => {
  const s = makeSimulation(field, pieces)
  try {
    const robots = [trench / 2, width - trench / 2, center - 1.5].map((z, i) =>
      s.addRobot(robot, { x: hub - 1.5, z, yaw: 0 }, i === 1 ? 'hook' : 'stow'),
    )
    const drive = robots.map(() => ({ ...stop, vx: 2.5 }))
    let up = 0,
      down = 0,
      caught = false
    for (let i = 0; i < 130; i++) {
      s.step(drive)
      const pitch = robots[2].chassis.pitch ?? 0
      up = Math.max(up, pitch)
      down = Math.min(down, pitch)
      if (
        robots[1].clashes.some(
          (c) =>
            c.link === 'mast0' &&
            c.other.type === 'fixture' &&
            c.other.id === 'blue-crossings' &&
            c.normal[0] < -0.99,
        )
      )
        caught = true
    }
    expect(robots[0].chassis.x).toBeGreaterThan(hub + 1.5)
    expect(robots[1].chassis.x).toBeLessThan(hub + 0.75)
    expect(caught).toBe(true)
    expect(robots[2].chassis.x).toBeGreaterThan(hub + 1.5)
    expect(up).toBeGreaterThan(0.2)
    expect(down).toBeLessThan(-0.2)
    expect(robots[2].chassis.y).toBeCloseTo(0)
  } finally {
    s.free()
  }
})

test('a metre drop rebounds on carpet and redirects down the ramp. Rolling and spin dissipate on contact', () => {
  const s = makeSimulation(field, pieces),
    w = s.world
  try {
    const drop = w.add('fuel', { position: [2.8, 1 + radius, 3.1] })
    const deflect = w.add('fuel', { position: [hub - 0.26, 1 + radius, center - 1.55] })
    const roll = w.add('fuel', {
      position: [7.2, radius, 3],
      velocity: [1.5, 0, 0],
      spin: [0, 4, -20],
    })
    let peak = 0,
      impact = 0,
      up = 0,
      downhill = 0
    for (let i = 0; i < 5 * w.rate; i++) {
      s.step([])
      const b = w.get(drop)!
      if (!up && b.velocity[1] > 0) up = b.velocity[1]
      if (!up) impact = -b.velocity[1]
      if (up) peak = Math.max(peak, b.position[1] - radius)
      downhill = Math.min(downhill, w.get(deflect)!.velocity[0])
    }
    expect(up / impact).toBeCloseTo(pieces.fuel.spec.surfaceRestitution!.carpet, 3)
    expect(peak).toBeCloseTo(0.477, 2)
    expect(downhill).toBeLessThan(-1)
    const b = w.get(roll)!
    expect(b.position[0] - 7.2).toBeCloseTo(2.18, 1)
    expect(Math.hypot(...b.spin)).toBeLessThan(0.02)
    expect(Math.hypot(...b.velocity)).toBeLessThan(0.01)
  } finally {
    s.free()
  }
})

test('opposing airborne Fuel rebounds with balanced momentum and loses mechanical energy', () => {
  const s = makeSimulation(field, pieces),
    w = s.world
  try {
    const a = w.add('fuel', { position: [7, 2, center], velocity: [5, 0, 0] })
    const b = w.add('fuel', { position: [7.45, 2, center], velocity: [-5, 0, 0] })
    const initial = w.energy()
    const left = w.get(a)!,
      right = w.get(b)!
    let rebound = 0
    for (let i = 0; i < 12; i++) {
      const closing = left.velocity[0] - right.velocity[0]
      s.step([])
      if (
        closing > 0 &&
        w.contacts(a).some(({ other }) => other.type === 'piece' && other.id === b)
      )
        rebound = (right.velocity[0] - left.velocity[0]) / closing
    }
    expect(rebound).toBeCloseTo(pieces.fuel.spec.material.restitution ** 2, 3)
    expect(left.position[0]).toBeLessThan(right.position[0])
    expect(left.velocity[0]).toBeLessThan(-0.5)
    expect(right.velocity[0]).toBeGreaterThan(0.5)
    expect(left.velocity[0] + right.velocity[0]).toBeCloseTo(0, 4)
    // The pair started with m v² of horizontal kinetic energy.
    expect(initial - w.energy()).toBeGreaterThan(0.9 * pieces.fuel.spec.mass * 5 ** 2)
  } finally {
    s.free()
  }
})

test('opposing pickups recoil, twist off centre and unload as the robots back apart', () => {
  const s = makeSimulation(field, pieces)
  try {
    const pair = ends.map((side) =>
      s.addRobot(
        robot,
        {
          x: along(side, length / 2 - 1.2),
          z: across(side, center - 0.15),
          yaw: homeYaw(side),
        },
        'pickup',
      ),
    )
    const drive = ends.map((side) => ({ ...stop, vx: sign(side) * 1.6 }))
    const [a, b] = pair
    for (let i = 0; i < 2 * s.world.rate && !a.clashes.length; i++) s.step(drive)
    expect(a.clashes[0].other).toEqual({ type: 'robot', id: b.id, link: 'pickup' })
    expect(b.clashes[0].other).toEqual({ type: 'robot', id: a.id, link: 'pickup' })
    const approach = Math.abs(s.bodies[0].vx)
    const give = pair.map(() => 0),
      twist = pair.map(() => 0)
    for (let i = 0; i < s.world.rate / 3; i++) {
      s.step(drive)
      // Equal robots stop each other evenly.
      expect(Math.abs(s.bodies[0].vx + s.bodies[1].vx)).toBeLessThan(0.1)
      for (const [k, bot] of pair.entries()) {
        const mount = bot.deflections[0]
        expect(mount.link).toBe('pickup')
        give[k] = Math.min(give[k], mount.displacement[0])
        // The contact is on the +Z half of each axle in its own chassis frame.
        const axle = relative(bot.link('base'), bot.link('pickup'))
        twist[k] = Math.min(twist[k], rotate(axle.rotation, [0, 0, 1])[0])
      }
    }
    expect(Math.abs(s.bodies[0].vx)).toBeLessThan(0.5 * approach)
    for (const k of [0, 1]) {
      expect(give[k]).toBeLessThan(-0.005)
      expect(twist[k]).toBeLessThan(-0.01)
    }
    const reverse = drive.map((cmd) => ({ ...cmd, vx: -cmd.vx }))
    for (let i = 0; i < 2 * s.world.rate; i++) s.step(i < s.world.rate / 2 ? reverse : [stop, stop])
    for (const bot of pair) {
      expect(bot.clashes).toHaveLength(0)
      expect(bot.deflections[0].elastic).toBeLessThan(1e-3)
    }
  } finally {
    s.free()
  }
})

test('the rear hood launches across its width at each detent with the expected energy and spin', () => {
  // At these calibration distances the mean tread speed is 7 m/s. Remove
  // the Hub so the rim cannot shorten the measured free flight.
  const ranges = { range: 3.02, lob: 2.88, flat: 3.07 }
  const carpet = field.fixtures.filter((f) => f.id === 'carpet')
  for (const preset of poses) {
    const s = makeSimulation({ ...field, fixtures: carpet }, pieces)
    try {
      const w = s.world,
        x = hub - ranges[preset]
      const bot = s.addRobot(robot, { x, z: center, yaw: shotYaw })
      const mag = new Indexer('blue', bot, w)
      function tick() {
        mag.step(s.bodies[0], false, true, preset)
        s.step([stop])
        mag.sample()
      }
      for (let k = 0; k < w.rate / 2; k++) tick()
      expect(bot.treads[upper]).toBeCloseTo(7 + increment, 4)
      expect(bot.treads[lower]).toBeCloseTo(7 - increment, 4)
      const hood = bot.link('hood')
      // Feed three balls from one tick upstream of the pinch. The solver
      // must supply the impulse and roll through real contact on both banks.
      const ids = [-0.23, 0, 0.23].map((z) =>
        w.add('fuel', {
          position: add(hood.position, rotate(hood.rotation, [beltSpeed * w.dt, 0, z])),
          velocity: rotate(hood.rotation, [-beltSpeed, 0, 0]),
        }),
      )
      const initial = w.energy()
      tick()
      expect(mag.inside).toEqual(ids)
      expect(mag.fired).toBe(0)
      tick()
      expect(mag.exits).toEqual(ids)
      expect(mag.count).toBe(0)
      expect(w.energy() - initial).toBeGreaterThan(4 * ids.length)
      const balls = ids.map((id) => w.get(id)!)
      for (const b of balls) {
        const grip = bot.gripping.find((g) => g.piece === b.id)!
        expect(Math.min(grip.rollers[upper], grip.rollers[lower])).toBeGreaterThan(40)
        const [vx, vy, vz] = b.velocity
        expect(Math.hypot(vx, vy)).toBeCloseTo(7.03, 1)
        expect(Math.abs(vz)).toBeLessThan(0.02)
        expect(Math.abs(Math.atan2(vy, vx) - elevation(preset))).toBeLessThan(0.01)
        expect(b.spin[2]).toBeCloseTo(-5.79, 1)
      }
      const far = balls.map(() => 0)
      for (let k = 0; k < 2 * w.rate; k++) {
        s.step([stop])
        for (const [i, b] of balls.entries()) if (b.position[1] >= rim) far[i] = b.position[0] - x
      }
      for (const d of far) expect(Math.abs(d - ranges[preset])).toBeLessThan(0.04)
    } finally {
      s.free()
    }
  }
}, 120000)

test('the same sweep loads its springs with idle rollers but only lifts Fuel under power', () => {
  function collect(power: boolean) {
    const s = makeSimulation({ ...field, reactions: true }, pieces)
    try {
      const z = center - 1.55
      const bot = s.addRobot(robot, { x: 1.7, z, yaw: 0 })
      const mag = new Indexer('blue', bot, s.world)
      const sweep = robot.rollers.findIndex((r) => r.id === 'sweep')
      for (let i = 0; i < 12; i++)
        s.world.add('fuel', {
          position: [2.72 + 0.161 * Math.floor(i / 4), radius, z + ((i % 4) - 1.5) * 0.158],
        })
      const balls = s.world.pieces
      const pressed = new Set<number>()
      let travel = 0
      for (let i = 0; i < 150; i++) {
        mag.step(s.bodies[0], true, false)
        if (!power) bot.spin({})
        s.step([{ ...stop, vx: i >= 25 && i < 82 ? 1.6 : 0 }])
        for (const grip of bot.gripping) if (grip.rollers[sweep] > 0.5) pressed.add(grip.piece)
        travel = Math.max(travel, Math.hypot(...bot.deflections[0].displacement))
        mag.sample(balls)
      }
      expect(pressed.size).toBeGreaterThanOrEqual(8)
      expect(travel).toBeWithin(0.005, robot.flex!.find((f) => f.link === 'pickup')!.travel + 0.004)
      expect(s.world.pieces).toHaveLength(12)
      for (const b of balls) {
        expect(s.world.get(b.id)).toBe(b)
        expect(b.holder).toBeUndefined()
        expect(b.gate).toBeUndefined()
        if (!mag.inside.includes(b.id)) continue
        expect(pressed.has(b.id)).toBe(true)
        const [x, y, z] = relative(bot.link('base'), b).position
        expect(x).toBeLessThan(hopper.front)
        expect(y).toBeGreaterThan(hopper.deck + radius)
        expect(Math.abs(z)).toBeLessThan(hopper.halfWidth)
      }
      expect(mag.collected).toBeGreaterThanOrEqual(mag.count)
      expect(mag.fired).toBe(0)
      return mag.count
    } finally {
      s.free()
    }
  }
  expect(collect(false)).toBe(0)
  expect(collect(true)).toBeGreaterThanOrEqual(10)
}, 120000)

test('the nearest bumper corner determines launch eligibility on both alliances', () => {
  for (const side of ends) {
    for (const turn of [0, Math.PI / 4]) {
      const yaw = homeYaw(side) + shotYaw + turn
      const edge = line + half * (turn ? Math.SQRT2 : 1)
      expect(inZone(side, { x: along(side, edge - 0.005), yaw })).toBe(true)
      expect(inZone(side, { x: along(side, edge + 0.005), yaw })).toBe(false)
    }
  }
})

test('the same eight preloads physically score when aimed, miss off-axis and cannot fire from midfield', () => {
  const { robot, field, pieces } = season
  expect(field.sweptTreads).toBeUndefined()
  expect(robot.rollers.filter((r) => r.swept)).toEqual(
    robot.rollers.filter((r) => r.link === 'hood'),
  )
  expect(robot.rollers.filter((r) => r.link === 'hood')).toHaveLength(4)
  expect(robot.rollerDrives).toHaveLength(9)
  const upper = robot.rollers.findIndex((r) => r.id === 'upper')
  const lower = robot.rollers.findIndex((r) => r.id === 'lower')
  function volley(seed: number, error: number, midfield = false) {
    const s = makeSimulation(field, pieces),
      w = s.world,
      c = new Counters(11)
    try {
      const x = midfield ? 7 : 1.845
      const bot = s.addRobot(robot, {
        x,
        z: center - 1,
        yaw: Math.atan2(1, hub - x) + shotYaw + error,
      })
      const mag = new Indexer('blue', bot, w)
      mag.preload(8, seed)
      const balls = w.pieces
      const ids = balls.map((p) => p.id)
      const exits = new Set<number>(),
        airborne = new Set<number>(),
        counted = new Set<number>()
      let maxSpeed = 0,
        maxTread = 0
      for (let i = 0; i < 5 * w.rate; i++) {
        // Let the loose load settle for half a second before the trigger.
        mag.step(s.bodies[0], false, i >= w.rate / 2)
        c.move(w, balls)
        s.step([stop])
        c.observe(w, balls)
        mag.sample(balls)
        const tread = bot.treads
        maxTread = Math.max(maxTread, Math.abs(tread[upper]), Math.abs(tread[lower]))
        for (const id of mag.exits) {
          expect(w.get(id)!.velocity[1]).toBeGreaterThan(0)
          exits.add(id)
        }
        for (const p of balls) {
          maxSpeed = Math.max(maxSpeed, Math.hypot(...p.velocity))
          if (p.position[1] > rim && exits.has(p.id)) airborne.add(p.id)
          if (!c.canCollect(p.id)) counted.add(p.id)
        }
      }
      expect(w.pieces.map((p) => p.id)).toEqual(ids)
      expect(c.fuel).toEqual(c.processed)
      expect(c.fuel.red).toBe(0)
      expect(c.fuel.blue).toBe(counted.size)
      for (const id of counted) expect(airborne.has(id)).toBe(true)
      if (midfield) {
        expect(mag.inside).toEqual(ids)
        expect(mag.fired).toBe(0)
        // Loose balls can back-drive the deck even with the hood interlocked.
        expect(maxTread).toBe(0)
        expect(maxSpeed).toBeLessThan(1)
      } else {
        expect(mag.count).toBe(0)
        expect(mag.fired).toBe(8)
        expect(exits).toEqual(new Set(ids))
        // A weak exit can fall short. Every scored ID must still clear the rim.
        expect(airborne.size).toBeGreaterThanOrEqual(6)
        expect(maxTread).toBeGreaterThan(7)
        expect(maxSpeed).toBeGreaterThan(6.5)
        expect(maxSpeed).toBeLessThan(10)
      }
      return c.fuel.blue
    } finally {
      s.free()
    }
  }
  // The contact sequence changes the score. Pair each aim with the same loose load.
  let goals = 0
  for (const seed of [0, 1, 2]) {
    goals += volley(seed, 0)
    expect(volley(seed, -0.73)).toBe(0)
    expect(volley(seed, 0, true)).toBe(0)
  }
  expect(goals).toBeGreaterThanOrEqual(16)
}, 120000)

test('intake assist ignores corral returns even when visible through the outpost opening', () => {
  for (const side of ends) {
    const s = makeSimulation(field, pieces)
    try {
      const z = across(side, outpost + 0.2)
      const look = homeYaw(side) + Math.PI
      s.addRobot(robot, { x: along(side, 0.72), z, yaw: look })
      const b = s.bodies[0],
        pilot = new Pilot(side, 0, 37, true)
      const request = { ...neutral, assist: true, intake: true }
      s.world.add('fuel', { position: [along(side, -0.64), radius, z] })
      pilot.camera.record(0, b, s.bodies, s.world.pieces)
      expect(pilot.camera.read(0.1)).toHaveLength(1)
      expect(pilot.manualCommand(request, b, 0.1, 0)).toEqual(request)
      expect(pilot.aimingAt).toBeUndefined()
      // The same image now also includes a reachable ball beside the wall.
      s.world.add('fuel', { position: [along(side, radius), radius, z] })
      pilot.camera.record(0.2, b, s.bodies, s.world.pieces)
      expect(pilot.manualCommand(request, b, 0.3, 0).vx * sign(side)).toBeLessThan(-0.5)
      expect(along(side, pilot.aimingAt!.x)).toBeCloseTo(radius, 1)
    } finally {
      s.free()
    }
  }
})

function assistedFlat(side: Alliance, start: number, seed: number) {
  const s = makeSimulation(field, pieces),
    w = s.world,
    c = new Counters(13)
  try {
    const bot = s.addRobot(robot, { x: along(side, start), z: center, yaw: homeYaw(side) })
    const mag = new Indexer(side, bot, w),
      driver = new Pilot(side, 0, 17, true)
    mag.preload(4, seed)
    const balls = w.pieces
    let firstRange = 0,
      firstShot = 0
    for (let i = 0; i < 7 * w.rate; i++) {
      const b = s.bodies[0]
      const cmd = driver.manualCommand(
        { ...neutral, assist: true, eject: true, pose: i === 0 ? 'flat' : undefined },
        b,
        30 + w.time,
        mag.count,
        mag.mode,
      )
      if (cmd.eject && !firstRange) {
        firstRange = hub - along(side, b.x)
        expect(w.time).toBeLessThan(2)
        expect(Math.cos(b.yaw + shotYaw - homeYaw(side))).toBeGreaterThan(0.998)
        expect(Math.abs(b.omega)).toBeLessThan(0.38)
      }
      mag.step(b, cmd.intake, cmd.eject, cmd.pose)
      c.move(w, balls)
      s.step([cmd])
      c.observe(w, balls)
      mag.sample(balls)
      if (mag.exits.length) {
        if (!firstShot) firstShot = hub - along(side, b.x)
        expect(bot.joints[1]).toBeCloseTo(elevation('flat'), 3)
        expect(Math.cos(b.yaw + shotYaw - homeYaw(side))).toBeGreaterThan(0.999)
        for (const id of mag.exits) expect(sign(side) * w.get(id)!.velocity[0]).toBeGreaterThan(0)
      }
    }
    expect(mag.mode).toBe('flat')
    expect(firstRange).toBeGreaterThanOrEqual(assistRange('flat'))
    expect(firstShot).toBeGreaterThanOrEqual(assistRange('flat'))
    expect(mag.count).toBe(0)
    // One that bounces back in is thrown out again.
    expect(mag.fired).toBeWithin(4, 7)
    expect(c.fuel[side]).toBeLessThanOrEqual(4)
    return c.fuel[side]
  } finally {
    s.free()
  }
}

function checkFlat(start: number) {
  for (const side of ends) {
    const points = [0, 1, 2].map((seed) => assistedFlat(side, start, seed))
    expect(points.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(6)
  }
}

test('assist remembers Flat, backs away from the rim and aligns the rear exit before feeding', () => {
  checkFlat(3.25)
})

test('Flat assist can turn beside either tower, including from inside the bumper swing radius', () => {
  // The first approach used to back into the post midway through the turn.
  // The second starts too close to turn, already beyond the minimum range.
  checkFlat(2.1)
  checkFlat(1.65)
})

test('tower clearance respects driver translation and leaves an aligned shooter still', () => {
  for (const side of ends) {
    const driver = new Pilot(side, 0, 17, true)
    const b = {
      ...stop,
      x: along(side, 1.65),
      z: center,
      yaw: homeYaw(side),
      mass: robot.mass,
      half,
    }
    const aim = { ...neutral, assist: true, eject: true, pose: 'flat' }
    const move = { ...aim, vx: -sign(side) * 0.4, vz: 0.7 }
    const strafing = driver.manualCommand(move, b, 30, 4)
    expect([strafing.vx, strafing.vz, strafing.eject]).toEqual([move.vx, move.vz, false])
    const aligned = driver.manualCommand(aim, { ...b, yaw: b.yaw + shotYaw }, 30, 4)
    expect([aligned.vx, aligned.vz, aligned.eject]).toEqual([0, 0, true])
    const clear = driver.manualCommand(aim, { ...b, z: across(side, center - 1.5) }, 30, 4)
    expect([clear.vx, clear.vz, clear.eject]).toEqual([0, 0, false])
  }
})

test('a tower needs upward contact on each successive pipe. An Auto climb can pay out and re-latch', () => {
  for (const side of ends) {
    const climb = new Climber(side)
    const s = makeSimulation(field, pieces)
    try {
      const w = s.world,
        bot = s.addRobot(season.robot, {
          x: along(side, dockingX),
          z: across(side, tower),
          yaw: homeYaw(side),
        })
      // The first climb leaves the bumper against the uprights. Dock again.
      const dock = () => 5 * (along(side, dockingX) - bot.chassis.x)
      const mag = new Indexer(side, bot, w)
      const touches = new Set<string>(),
        levels = new Set<number>()
      for (let i = 0; i < 21 * w.rate; i++) {
        const t = w.time,
          h = bot.chassis.y!
        const joints = climb.step(bot, s.bodies[0], w.dt, t < 4 || t >= 7, t < 4, false)
        mag.step(s.bodies[0], false, false, undefined, joints)
        s.step([{ ...stop, vx: t >= 6 && t < 7 ? dock() : 0 }])
        for (const c of bot.clashes) {
          if (c.link.startsWith('lift') && c.other.type === 'fixture' && c.normal[1] > 0.9)
            touches.add(c.link + '/' + c.other.id)
        }
        const level = climb.level(bot)
        // Handing over from one pair of hooks to the next never drops it.
        if (h - bot.chassis.y! > w.dt * 0.45) throw Error('Loaded hook lost support at ' + t)
        if (w.time === 4) {
          expect(level).toBe(1)
          expect(bot.chassis.y).toBeCloseTo(0.16, 2)
          expect(touches.has('lift0/' + side + '-rung-0')).toBe(true)
        }
        if (w.time === 7) {
          expect([level, climb.engaged]).toEqual([0, false])
          expect(bot.chassis.y).toBeCloseTo(0, 2)
          touches.clear()
        }
        if (t >= 7) levels.add(level)
        // It hangs level, with the tower's uprights behind both pads.
        expect(Math.abs(bot.chassis.pitch!) + Math.abs(bot.chassis.roll!)).toBeLessThan(0.15)
      }
      expect([...levels]).toEqual([0, 1, 2, 3])
      expect(climb.level(bot)).toBe(3)
      for (const i of rungs.keys())
        expect(touches.has('lift' + (i % 2) + '/' + side + '-rung-' + i)).toBe(true)
      expect(bot.link('lift0').position[1] - shoe).toBeCloseTo(rungs[2] + barRadius, 2)
      // The last pipe and the friction of the pads on the uprights below it share the weight.
      const hang = bot.hanging!
      expect(hang.bars).toEqual([side + '-rung-2'])
      const load = hang.loads.reduce((sum, l) => sum + l.force, 0)
      expect(load / (s.bodies[0].mass * gravity)).toBeWithin(0.5, 1.8)
      expect(hang.structure).toBeGreaterThan(0)
      expect(hang.floor).toBe(0)
    } finally {
      s.free()
    }
  }
  // Even perfect odometry and a held climb command cannot latch missing pipe.
  const s = makeSimulation(
    { ...field, fixtures: field.fixtures.filter((f) => f.id !== 'blue-rung-0') },
    pieces,
  )
  try {
    const bot = s.addRobot(season.robot, { x: dockingX, z: tower, yaw: 0 })
    const climb = new Climber('blue'),
      mag = new Indexer('blue', bot, s.world)
    for (let i = 0; i < 5 * s.world.rate; i++) {
      mag.step(
        s.bodies[0],
        false,
        false,
        undefined,
        climb.step(bot, s.bodies[0], s.world.dt, true, false, false),
      )
      s.step([stop])
    }
    expect(climb.level(bot)).toBe(0)
    expect(bot.hanging).toBeUndefined()
    expect(bot.chassis.y).toBeCloseTo(0, 2)
  } finally {
    s.free()
  }
}, 120000)

for (const rate of [60, 120, 240]) {
  test(
    'the unloaded first pawl can clear a loose ball trapped behind the hood at ' + rate + ' Hz',
    () => {
      // A stray discharge from the last shot can sit outside the hopper beam.
      for (const x of [-0.27, -0.3, -0.33]) {
        const climb = new Climber('blue')
        const s = makeSimulation({ ...field, rate }, pieces, 5)
        try {
          const w = s.world
          const start = { x: dockingX + 0.003, z: tower - 0.009, yaw: -0.004 }
          const bot = s.addRobot(season.robot, start, 'lob')
          const mag = new Indexer('blue', bot, w)
          const id = w.add('fuel', {
            specimen: 83,
            position: [start.x + x, 0.42, start.z + 0.26],
            velocity: [0.05, 0.05, 0.07],
          })
          const ball = w.get(id)!
          let contacted = false,
            maxSpeed = 0
          const touches = new Set()
          for (let tick = 0; tick < 19 * rate && climb.level(bot) < 3; tick++) {
            const q = climb.step(bot, s.bodies[0], w.dt, true, false, false)
            mag.step(s.bodies[0], false, false, 'lob', q)
            s.step([stop])
            mag.sample()
            if (w.get(id) !== ball || ball.gate !== undefined || ball.holder !== undefined)
              throw Error('Lost or attached Fuel')
            for (const c of bot.pieceLoads)
              if (c.link === 'lift0' && c.piece === id) contacted = true
            for (const c of bot.clashes)
              if (c.link.startsWith('lift') && c.other.type === 'fixture' && c.normal[1] > 0.9)
                touches.add(c.other.id)
            if (bot.chassis.y! > 0.02 && !touches.size) throw Error('Lifted on the ball')
            maxSpeed = Math.max(maxSpeed, Math.hypot(...ball.velocity))
          }
          expect(contacted).toBeTrue()
          expect(maxSpeed).toBeLessThan(4)
          expect(climb.level(bot)).toBe(3)
          for (let i = 0; i < 3; i++) expect(touches.has('blue-rung-' + i)).toBeTrue()
        } finally {
          s.free()
        }
      }
    },
    120000,
  )
}

test('the tower pads hold the climb level from anywhere the hooks may start', () => {
  for (const side of ends)
    for (const [dx, dz, turn] of [
      [0.01, 0.014, -0.018],
      [-0.01, -0.014, 0.018],
      [0.01, -0.014, 0.018],
    ]) {
      const s = makeSimulation(field, pieces, 5)
      try {
        const bot = s.addRobot(season.robot, {
          x: along(side, dockingX + dx),
          z: across(side, tower + dz),
          yaw: homeYaw(side) + turn,
        })
        expect(linedUp(side, s.bodies[0])).toBeTrue()
        const climb = new Climber(side),
          mag = new Indexer(side, bot, s.world)
        let lean = 0
        for (let i = 0; i < 17 * s.world.rate && climb.level(bot) < 3; i++) {
          const q = climb.step(bot, s.bodies[0], s.world.dt, true, false, false)
          mag.step(s.bodies[0], false, false, undefined, q)
          s.step([stop])
          lean = Math.max(lean, Math.abs(bot.chassis.pitch!), Math.abs(bot.chassis.roll!))
        }
        expect(climb.level(bot)).toBe(3)
        expect(lean).toBeLessThan(0.2)
        // With one pad past its upright the robot would turn, so it waits.
        const b = { ...s.bodies[0], ...stop, x: along(side, dockingX), yaw: homeYaw(side) }
        expect(linedUp(side, { ...b, z: across(side, tower + 0.03) })).toBeFalse()
      } finally {
        s.free()
      }
    }
}, 120000)
