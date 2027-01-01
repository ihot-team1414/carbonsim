import { afterEach, expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { contactMaterial, type MaterialId } from '../shared/materials'
import { stop, type Twist } from '../shared/physics'
import {
  checkField,
  checkPiece,
  loadPhysics,
  type RigidWorld,
  type Simulation,
} from '../shared/physics/rigid'
import { checkRobot } from '../shared/robot'
import { cargo, pieces, radius } from '../src/2022/cargo'
import { Climber, parked } from '../src/2022/climb'
import { field } from '../src/2022/field'
import { HubDrive } from '../src/2022/hub'
import {
  along,
  degree,
  distance,
  exits,
  hangarAxis,
  hub,
  inch,
  mouths,
  radial,
  rungs,
  terminal,
  wingRadius,
  type Goal,
  type Rung,
} from '../src/2022/layout'
import { at } from '../src/2022/parts'
import { Players } from '../src/2022/players'
import { Referee } from '../src/2022/referee'
import { reach, robot } from '../src/2022/robot'
import { rangeCard, Shooter } from '../src/2022/shooter'

await loadPhysics()
const scenes: Simulation[] = []
function scene() {
  const simulation = makeSimulation(field, pieces)
  scenes.push(simulation)
  return simulation
}
afterEach(() => {
  for (const s of scenes.splice(0)) s.free()
})

test('the field, both Cargo colors and all moving robot parts pass the shared definition checks', () => {
  expect(checkField(scene().spec)).toEqual([])
  expect(checkPiece(cargo)).toEqual([])
  expect(checkRobot(robot)).toEqual([])
  expect(robot.colliders.every((part) => part.surface !== undefined)).toBeTrue()
  expect(radius * 2).toBeCloseTo(0.2413, 6)
  expect(cargo.mass).toBeCloseTo(0.2693, 6)
  expect(cargo.inertia[0]).toBeCloseTo((2 / 3) * cargo.mass * radius ** 2, 8)
  expect(field.walls.bounds).toEqual([0, 648 * inch, 0, 324 * inch])
})

test('each exposed Swift material sets the rebound and limits sideways grip on spinning Cargo', () => {
  const s = scene()
  const { world } = s
  const bot = s.addRobot(robot, { x: 4, z: 4, yaw: 0 }, [0.5, reach, 0, ...parked])
  // Extend the fork to expose the slide, pivot bushing and backstop. Start
  // 2 mm clear of each face so a 3 m/s normal impact takes one 120 Hz tick.
  const d = radius + 0.002
  const down = [0, -3, 0] as const
  const probes = [
    ['bumper', 'base', [-0.25, 0.1905 + d, 0], down],
    ['aluminum', 'base', [0.15, 0.939 + d, -0.273], down],
    ['steel', 'hookA', [-0.04, 0.722 + d, 0.305], down],
    ['uhmw', 'slide', [0.48, 0.638 + d, 0.238], down],
    ['acetal', 'slide', [reach, 0.5, 0.255 + d], [0, 0, -3]],
    ['foam', 'hood', [reach - 0.143 - d, 0.5, 0], [3, 0, 0]],
  ] as const
  const impacts = probes.map(([surface, link, [x, y, z], velocity]) => {
    const axis = velocity.findIndex((v) => v !== 0)
    // Spin about a tangent to give each patch the same 5.43 m/s of initial slip.
    const id = world.add('blueCargo', {
      position: [4 + x, y, 4 + z],
      velocity,
      spin: axis === 1 ? [0, 0, 45] : [0, 45, 0],
    })
    return { id, link, surface, axis, incoming: velocity[axis] }
  })
  s.step([stop])
  const remainingSpin = new Map<MaterialId, number>()
  for (const { id, link, surface, axis, incoming } of impacts) {
    const hits = world.contacts(id).map((c) => c.other)
    expect(hits).toContainEqual({ type: 'robot', id: bot.id, link })
    const { friction, restitution } = contactMaterial('cargo', surface)
    const { velocity, spin } = world.get(id)!
    const outgoing = velocity[axis]
    expect(-outgoing / incoming).toBeCloseTo(restitution, 1)
    // The lateral impulse opposes slip and cannot exceed μ times the normal impulse.
    const [vx, , vz] = velocity
    const kick = [vz, -vx, vx][axis]
    expect(kick).toBeGreaterThan(0)
    expect(kick).toBeLessThanOrEqual(friction * Math.abs(outgoing - incoming))
    const speed = Math.hypot(...spin)
    expect(speed).toBeLessThan(45)
    remainingSpin.set(surface, speed)
  }
  // Equal downward impacts remove more spin on the grippier faces.
  expect(remainingSpin.get('uhmw')!).toBeGreaterThan(remainingSpin.get('aluminum')!)
  expect(remainingSpin.get('aluminum')!).toBeGreaterThan(remainingSpin.get('bumper')!)
})

test('the bottom of a Cargo dropped from 36 inches rebounds 25–30 inches on the field carpet', () => {
  const s = scene()
  const { world } = s
  const drop = world.get(world.add('redCargo', { position: [4, 36 * inch + radius, 4] }))!
  let bounce = 0,
    up = false
  for (let i = 0; i < 180; i++) {
    s.step([])
    if (drop.velocity[1] > 0) up = true
    if (up) bounce = Math.max(bounce, drop.position[1] - radius)
    if (up && drop.velocity[1] < 0) break
  }
  expect(bounce / inch).toBeGreaterThanOrEqual(25)
  expect(bounce / inch).toBeLessThanOrEqual(30)
})

test('a freely rolling Cargo slows to rest without hitting a wall', () => {
  const s = scene()
  const { world } = s
  const b = world.get(
    world.add('blueCargo', {
      position: [3.9, radius, 4],
      velocity: [1, 0, 0],
      spin: [0, 0, -1 / radius],
    }),
  )!
  for (let i = 0; i < 600; i++) s.step([])
  expect(b.position[0]).toBeGreaterThan(4.6)
  expect(b.position[0]).toBeLessThan(6.8)
  expect(Math.hypot(...b.velocity)).toBeLessThan(0.035)
  expect(Math.hypot(...b.spin)).toBeLessThan(0.25)
})

test('a spinning ball rubs to a stop on carpet but keeps its twist in flight', () => {
  const s = scene()
  const { world } = s
  const spin = (height: number, z: number) =>
    world.get(world.add('blueCargo', { position: [4, height, z], spin: [0, 10, 0] }))!
  const parked = spin(radius, 3)
  const flying = spin(6, 4)
  for (let i = 0; i < 120; i++) s.step([])
  expect(flying.position[1]).toBeGreaterThan(1)
  expect(flying.spin[1]).toBeCloseTo(10 * Math.exp(-cargo.spinDecay!), 2)
  expect(parked.spin[1]).toBeGreaterThan(1)
  expect(parked.spin[1]).toBeLessThan(flying.spin[1] - 2)
  for (let i = 0; i < 360; i++) s.step([])
  expect(Math.hypot(...parked.spin)).toBeLessThan(0.02)
  expect(parked.position[0]).toBeCloseTo(4, 4)
  expect(parked.position[2]).toBeCloseTo(3, 4)
  expect(parked.asleep).toBeTrue()
})

test('a glancing midair collision redirects both colors, exchanges spin and dissipates energy', () => {
  const s = scene()
  const { world } = s
  const pair = [-1, 1].map((side) =>
    world.get(
      world.add(side < 0 ? 'blueCargo' : 'redCargo', {
        position: [5 + side * 0.9, 2.3, 4 + side * 0.06],
        velocity: [-side * 4, 0, 0],
      }),
    )!,
  )
  const energy = () =>
    pair.reduce(
      (e, b) =>
        e +
        cargo.mass * (9.80665 * b.position[1] + 0.5 * Math.hypot(...b.velocity) ** 2) +
        0.5 * cargo.inertia[0] * Math.hypot(...b.spin) ** 2,
      0,
    )
  let before = 0
  for (let i = 0; i < 48; i++) {
    before = energy()
    s.step([])
    if (world.knocks.some((k) => k.other.type === 'piece')) break
  }
  expect(world.knocks.some((k) => k.other.type === 'piece' && k.impulse > 1)).toBeTrue()
  expect(energy()).toBeLessThan(before)
  const [blue, red] = pair
  expect(blue.velocity[0]).toBeLessThan(0)
  expect(blue.velocity[2]).toBeLessThan(-1)
  expect(red.velocity[0]).toBeCloseTo(-blue.velocity[0], 3)
  expect(red.velocity[2]).toBeCloseTo(-blue.velocity[2], 3)
  expect(Math.abs(blue.spin[1])).toBeGreaterThan(5)
  expect(red.spin[1]).toBeCloseTo(blue.spin[1], 3)
})

// A gentle roll onto the cable cover can have a sustained load without
// a discrete impact. The upper wing can also shed a ball before its end.
function onFloor(world: RigidWorld, id: number) {
  return world
    .contacts(id)
    .some((p) => p.force > 0 && (p.other.id === 'carpet' || p.other.id === 'cableCover'))
}

function cycle(goal: Goal, offset: number, yawError = 0) {
  const s = scene()
  const { world } = s
  const a = 21 * degree
  const start = { ...radial(a + Math.PI, goal === 'upper' ? 3.4 : 2.74), yaw: a + yawError }
  const bot = s.addRobot(robot, start, 'intake')
  const shooter = new Shooter(bot)
  const rotors = new HubDrive(1)
  const ref = new Referee()
  const point = along(start, start.yaw, 1.12, offset)
  const ball = world.get(world.add('blueCargo', { position: at(point, radius) }))!
  let gripped = 0,
    pressure = 0,
    fired = 0,
    exit = 0,
    landed = 0,
    apex = 0,
    launch = 0,
    firstHit = 0,
    jump = 0
  for (let i = 0; i < 1800; i++) {
    const body = s.bodies[0],
      d = distance(body, hub)
    let cmd: Twist = stop
    if (!gripped && bot.held[0]?.id === ball.id) gripped = world.time
    if (!gripped) {
      if (i < 63) cmd = { ...stop, vx: 0.94 * Math.cos(start.yaw), vz: 0.94 * Math.sin(start.yaw) }
      shooter.intake()
    } else if (!fired && shooter.aim(d, goal)) {
      fired = world.time
      shooter.fire(fired, rangeCard(d, goal).power)
    } else if (fired && !shooter.following(world.time)) shooter.idle()
    rotors.step(world)
    const [px, py, pz] = ball.position
    s.step([cmd])
    ref.observe(ball, world.time)
    const [x, y, z] = ball.position
    jump = Math.max(jump, Math.hypot(x - px, y - py, z - pz))
    pressure = Math.max(pressure, bot.gripping[0]?.force ?? 0)
    apex = Math.max(apex, y)
    if (fired && !firstHit) {
      if (world.knocks.some((k) => k.other.type === 'fixture')) firstHit = world.time
      else launch = Math.max(launch, Math.hypot(...ball.velocity))
    }
    if (ref.events.length && distance({ x, z }, hub) > 1.37 && !exit) exit = world.time
    if (exit && onFloor(world, ball.id)) {
      landed = world.time
      break
    }
    if (yawError && fired && world.time > fired + 3) break
  }
  return {
    id: ball.id,
    gripped,
    pressure,
    fired,
    launch,
    apex,
    firstHit,
    jump,
    events: ref.events,
    exit,
    landed,
  }
}

for (const goal of ['upper', 'lower'] as const) {
  test(
    'a moving pickup, roller launch and ' + goal + ' Hub return keep the same physical ball',
    () => {
      const result = cycle(goal, goal === 'upper' ? 0.035 : 0)
      expect(result.gripped).toBeGreaterThan(0.2)
      expect(result.pressure).toBeGreaterThan(20)
      expect(result.fired).toBeGreaterThan(result.gripped + 0.25)
      expect(result.launch).toBeGreaterThan(goal === 'upper' ? 7 : 3)
      expect(result.apex).toBeGreaterThan(mouths[goal].rim + radius)
      expect(result.apex).toBeLessThan(goal === 'upper' ? 5 : 2)
      expect(result.firstHit).toBeGreaterThan(result.fired + 0.4)
      expect(result.events).toHaveLength(1)
      expect(result.events[0]).toMatchObject({
        id: result.id,
        side: 'blue',
        goal,
        points: goal === 'upper' ? 4 : 2,
      })
      expect(result.exit).toBeGreaterThan(result.events[0].time)
      expect(result.landed).toBeGreaterThan(result.exit)
      expect(result.jump).toBeLessThan(0.1)
    },
  )
}

test('an off-axis upper shot still leaves the rollers but misses the Hub', () => {
  const result = cycle('upper', -0.045, 0.5)
  expect(result.apex).toBeGreaterThan(mouths.upper.rim)
  expect(result.events).toHaveLength(0)
})

test('a rim strike deflects Cargo and cannot trigger either sensor by itself', () => {
  const s = scene()
  const { world } = s
  const ref = new Referee()
  const point = radial(21 * degree, mouths.upper.radius + 0.121)
  const ball = world.get(
    world.add('blueCargo', { position: at(point, 3.2), velocity: [0, -2, 0] }),
  )!
  let struck = false
  for (let i = 0; i < 160; i++) {
    s.step([])
    ref.observe(ball, world.time)
    struck ||= world.knocks.some((k) => k.other.id === 'upperHub')
  }
  expect(struck).toBeTrue()
  expect(Math.hypot(ball.position[0] - point.x, ball.position[2] - point.z)).toBeGreaterThan(0.25)
  expect(ref.events).toEqual([])
})

test('a vertical drop down the shaft axis cannot balance on the agitator cap', () => {
  const s = scene()
  const { world } = s
  const ref = new Referee()
  const ball = world.get(world.add('blueCargo', { position: at(hub, mouths.upper.rim + 0.35) }))!
  const rotors = new HubDrive(1)
  ref.observe(ball, 0)
  let landed = false
  for (let i = 0; i < 12 * field.rate && !landed; i++) {
    rotors.step(world)
    s.step([])
    ref.observe(ball, world.time)
    landed = onFloor(world, ball.id)
  }
  expect(ref.events.map((e) => e.goal)).toEqual(['upper'])
  expect(landed).toBeTrue()
})

test('the upper bounce plate can send rolling Cargo off either side or past the lip', () => {
  // Start at the end of the clear guides with rolling speed and some of
  // the twist imparted by the tire. Only the incoming motion differs.
  const r = 1.22
  const speed = 0.96 // Between the two measured chute speeds on Einstein.
  const slope = ((73 - 66.18) * inch) / (wingRadius - 8.19 * inch)
  const height = 66.18 * inch + (wingRadius - r) * slope + radius * Math.hypot(1, slope)
  for (const yaw of exits) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    for (const sign of [-1, 1]) {
      for (const drift of [0, 0.14]) {
        const simulation = scene()
        const { world } = simulation
        const vx = speed * c - sign * drift * s,
          vz = speed * s + sign * drift * c
        const ball = world.get(
          world.add('redCargo', {
            position: at(radial(yaw, r, sign * 0.002), height),
            velocity: [vx, -speed * slope, vz],
            spin: [vz / radius, 15 * sign, -vx / radius],
          }),
        )!
        let reversed = false,
          lastSupport = 0,
          landed = 0,
          across = 0,
          along = 0,
          rebound = 0,
          air = 0
        for (let i = 0; i < 6 * field.rate; i++) {
          simulation.step([])
          const [x, y, z] = ball.position
          const down = c * (x - hub.x) + s * (z - hub.z)
          const contacts = world.contacts(ball.id).filter((hit) => hit.force > 0)
          const onFloor = contacts.some(
            (hit) => hit.other.id === 'carpet' || hit.other.id === 'cableCover',
          )
          if (landed) {
            rebound = Math.max(rebound, y - radius)
            if (onFloor && world.time > landed + 0.1) {
              air = world.time - landed
              break
            }
          } else if (onFloor) {
            landed = world.time
            along = down
            across = c * (z - hub.z) - s * (x - hub.x)
          } else if (contacts.some((hit) => hit.other.id === 'upperHub')) {
            lastSupport = down
            const outward = c * ball.velocity[0] + s * ball.velocity[2]
            if (down > 1.54 && outward < -0.2) reversed = true
          }
        }
        expect(reversed).toBeTrue()
        // Separation from the guide is a contact event. A short return
        // never has to cross the vertical plane through the outer edge.
        if (drift) {
          expect(lastSupport).toBeLessThan(wingRadius)
          expect(along).toBeGreaterThan(1.1)
          expect(along).toBeLessThan(1.65)
          expect(sign * across).toBeGreaterThan(0.35)
        } else {
          expect(lastSupport).toBeGreaterThan(wingRadius)
          expect(along).toBeGreaterThan(1.95)
          expect(along).toBeLessThan(2.25)
          expect(sign * across).toBeLessThan(-0.35)
        }
        expect(Math.abs(across)).toBeLessThan(0.9)
        // Week 0 Q4 and Q13, from first carpet contact to second.
        expect(Math.abs(air - 0.99)).toBeLessThan(0.08)
        expect(Math.abs(rebound - 1.16)).toBeLessThan(0.16)
      }
    }
  }
})

for (const goal of ['upper', 'lower'] as const) {
  test('six alternating arrivals clear the ' + goal + ' guides in both rotor directions', () => {
    for (const direction of [-1, 1]) {
      // These angles exercise opposing queues at the high tire and
      // pairs pinched against a lower guide by the same paddle.
      for (const shift of [0.21, goal === 'upper' ? 0.05 : 1.09]) {
        const s = scene()
        const { world } = s
        const rotors = new HubDrive(direction)
        const ref = new Referee()
        const exited = new Set<number>()
        const landed = new Set<number>()
        let closest = Infinity
        for (let i = 0; i < 22 * field.rate && landed.size < 6; i++) {
          // Two opposite release points, just over a tenth of a second apart.
          // The resulting queue can leave a ball at rest against a guide.
          if (i % 13 === 0 && i < 6 * 13) {
            const n = i / 13
            const a = shift + n * Math.PI
            const id = world.add(n % 2 ? 'redCargo' : 'blueCargo', {
              position: at(radial(a, 0.32), mouths[goal].rim + 0.28),
              velocity: [-0.2 * Math.cos(a), -1.6, -0.2 * Math.sin(a)],
            })
            ref.observe(world.get(id)!, world.time)
          }
          const balls = world.pieces
          rotors.step(world, balls)
          s.step([])
          for (const b of balls) {
            ref.observe(b, world.time)
            const [x, y, z] = b.position
            if (distance({ x, z }, hub) > 1.37) exited.add(b.id)
            if (exited.has(b.id) && onFloor(world, b.id)) landed.add(b.id)
            for (const other of balls) {
              if (other.id <= b.id) continue
              const [u, v, w] = other.position
              closest = Math.min(closest, Math.hypot(x - u, y - v, z - w))
            }
          }
        }
        // Allow the skin to give, never force one ball through the other.
        expect(closest).toBeGreaterThan(0.85 * 2 * radius)
        expect(ref.events.map((e) => e.goal)).toEqual(Array(6).fill(goal))
        expect(new Set(ref.events.map((e) => e.id))).toEqual(exited)
        expect(exited.size).toBe(6)
        expect(landed).toEqual(exited)
        expect([ref.blue[goal], ref.red[goal]]).toEqual([3, 3])
      }
    }
  })
}

for (const target of ['low', 'mid'] as const) {
  test('the ' + target + ' climb starts on contact and scores only while supported', () => {
    const s = scene()
    const bot = s.addRobot(robot, { x: rungs[target].x, z: hangarAxis + 0.4, yaw: Math.PI })
    const climber = new Climber('blue', bot)
    climber.start(target)
    const contacts = new Set<string>(),
      seats = new Set<Rung>()
    let highest = 0
    for (let i = 0; i < 3000 && !climber.complete; i++) {
      const request = climber.run(s.bodies[0])
      s.step([request])
      for (const hit of bot.clashes) {
        if (hit.link.startsWith('hook') && hit.other.type === 'fixture' && hit.normal[1] > 0.9)
          contacts.add(hit.other.id)
      }
      if (climber.rung) seats.add(climber.rung)
      if (!contacts.size) highest = Math.max(highest, bot.chassis.y ?? 0)
    }
    const levels: Rung[] = target === 'low' ? ['low'] : ['mid', 'high', 'traversal']
    expect(highest).toBeLessThan(0.02)
    expect([...seats]).toEqual(levels)
    for (const level of levels) expect(contacts.has('blue-' + level)).toBeTrue()
    expect(climber.complete).toBeTrue()
    expect(climber.rung).toBe(levels.at(-1))
  })
}

test('a climb command beside the Hangar has no support and earns no points', () => {
  const s = scene()
  const bot = s.addRobot(robot, { x: rungs.mid.x, z: 4, yaw: Math.PI })
  const climber = new Climber('blue', bot)
  climber.start('mid')
  for (let i = 0; i < 600; i++) s.step([climber.run(s.bodies[0])])
  expect(climber.rung).toBeUndefined()
  expect(bot.chassis.y!).toBeCloseTo(0, 2)
})

test('a slow ball rolls out of the lower tunnel onto the raised cable cover', () => {
  const s = scene()
  const { world } = s
  const a = exits[1]
  const ball = world.get(world.add('redCargo', { position: at(radial(a, 1.11), 0.167) }))!
  let onCover = false
  for (let i = 0; i < 440; i++) {
    s.step([])
    onCover ||= world.contacts(ball.id).some((p) => p.other.id === 'cableCover' && p.force > 0)
  }
  expect(onCover).toBeTrue()
  expect(distance({ x: ball.position[0], z: ball.position[2] }, hub)).toBeGreaterThan(1.4)
})

test('a rolling lower return can move a parked ball clear of the exit', () => {
  for (const a of [exits[0], exits[1]]) {
    const s = scene()
    const { world } = s
    const y = radius + (a === exits[1] ? 0.022 : 0)
    const front = world.get(world.add('blueCargo', { position: at(radial(a, 1.445), y) }))!
    const rear = world.get(world.add('redCargo', { position: at(radial(a, 0.68), 0.22) }))!
    let contact = false
    for (let i = 0; i < 6 * field.rate; i++) {
      s.step([])
      contact ||= world.knocks.some((hit) => hit.other.type === 'piece')
    }
    expect(contact).toBeTrue()
    for (const b of [front, rear]) {
      const [x, , z] = b.position
      expect(distance({ x, z }, hub)).toBeGreaterThan(1.37)
    }
  }
})

test('a Terminal hand feeds through the guard and field staff return an escaped ball by the rail', () => {
  const s = scene()
  const { world } = s
  const players = new Players(world, 0)
  const t = terminal('blue')
  const ball = world.get(
    world.add('blueCargo', { position: at(along(t, t.yaw, -0.53, -0.48), 0.22) }),
  )!
  const outside = world.get(world.add('redCargo', { position: [6, 1, -0.25] }))!
  const balls = world.pieces
  let passed = false,
    slope = false,
    landed = false
  for (let i = 0; i < 320; i++) {
    players.step(balls)
    s.step([])
    const [x, y, z] = ball.position
    const depth = (x - t.x) * Math.cos(t.yaw) + (z - t.z) * Math.sin(t.yaw)
    if (ball.gate === undefined && Math.abs(depth + 0.78) < 0.015 && Math.abs(y - 1.395) < 0.005)
      passed = true
    if (passed && world.knocks.some((k) => k.piece === ball.id && k.other.id === 'blueTerminal'))
      slope = true
    if (slope && world.knocks.some((k) => k.piece === ball.id && k.other.id === 'carpet'))
      landed = true
  }
  expect(landed).toBeTrue()
  expect(outside.gate).toBeUndefined()
  expect(outside.position[0]).toBeCloseTo(6, 2)
  expect(outside.position[2]).toBeGreaterThan(0.6)
  expect(world.pieces).toHaveLength(4)
})

test('simultaneous Terminal returns stay in separate lanes and queue at a shared slot', () => {
  const s = scene()
  const { world } = s
  const players = new Players(world, 0)
  const t = terminal('blue')
  const returns = [
    // The first ID is behind the last ball in the same lane.
    [-0.51, -0.46],
    [-0.61, 0.81],
    [-0.61, 0.54],
    [-0.82, -0.46],
  ].map(([depth, lane], i) =>
    world.get(
      world.add(i % 2 ? 'redCargo' : 'blueCargo', {
        position: at(along(t, t.yaw, depth, lane), 0.21),
      }),
    )!,
  )
  const balls = world.pieces
  const released = new Set<number>()
  let closest = Infinity
  for (let i = 0; i < 600; i++) {
    players.step(balls)
    s.step([])
    for (const [j, a] of returns.entries()) {
      if (a.gate === undefined && a.position[1] > 1.3) released.add(a.id)
      for (const b of returns.slice(j + 1)) {
        const [x, y, z] = a.position
        closest = Math.min(
          closest,
          Math.hypot(x - b.position[0], y - b.position[1], z - b.position[2]),
        )
      }
    }
  }
  expect(closest).toBeGreaterThan(2 * radius - 0.01)
  expect(released).toEqual(new Set(returns.map((b) => b.id)))
  expect([...released].at(-1)).toBe(returns[0].id)
  for (const ball of returns) {
    expect(ball.gate).toBeUndefined()
    expect(ball.position[0]).toBeGreaterThan(t.x)
    expect(ball.position[2]).toBeLessThan(t.z)
  }
})

test('a return entering the center lane waits for the staged Auto throw to lift clear', () => {
  const s = scene()
  const { world } = s
  const players = new Players(world, 0)
  const staged = world.get(world.waiting('blueThrow')!)!
  const t = terminal('blue')
  for (let i = 0; i < 72; i++) {
    players.step(world.pieces)
    s.step([])
  }
  const ball = world.get(
    world.add('redCargo', { position: at(along(t, t.yaw, -0.51, 0.14), 0.21) }),
  )!
  let closest = Infinity
  for (let i = 0; i < 5 * field.rate; i++) {
    players.step(world.pieces)
    s.step([])
    const [x, y, z] = staged.position
    closest = Math.min(
      closest,
      Math.hypot(x - ball.position[0], y - ball.position[1], z - ball.position[2]),
    )
  }
  expect(closest).toBeGreaterThan(2 * radius - 0.01)
  expect(ball.gate).toBeUndefined()
  expect(ball.position[0]).toBeGreaterThan(t.x)
  expect(ball.position[2]).toBeLessThan(t.z)
})

test('starting the agitators both ways exercises all four exits at each level', () => {
  for (const goal of ['upper', 'lower'] as const) {
    const lanes = [new Set<number>(), new Set<number>()]
    const speeds: number[] = []
    let total = 0
    // Repeat each of 16 entry paths with the rotor turning both ways.
    const drops = 32
    for (let i = 0; i < drops; i++) {
      const sim = makeSimulation(field, pieces)
      try {
        const { world } = sim
        const rotors = new HubDrive(i % 2 ? 1 : -1)
        const entry = Math.floor(i / 2)
        const a = entry * 0.59,
          d = 0.075 + (entry % 6) * 0.064
        const ball = world.get(
          world.add('redCargo', {
            position: at(radial(a, d), mouths[goal].rim + 0.22),
            velocity: [-0.6 * Math.cos(a), -1.75, -0.6 * Math.sin(a)],
          }),
        )!
        const ref = new Referee()
        let gate = 0,
          speed = 0,
          outside = false,
          landed = false
        for (let n = 0; n < 20 / world.dt; n++) {
          rotors.step(world)
          sim.step([])
          ref.observe(ball, world.time)
          const [x, , z] = ball.position
          const r = distance({ x, z }, hub)
          if (goal === 'upper' && !speed) {
            // Between these marks the 10 in channel keeps the centre
            // within millimetres of the axis. Time the first pass only.
            if (!gate && r >= 0.8) gate = world.time
            if (r >= 1.3) speed = 0.5 / (world.time - gate)
          }
          if (!outside && r > 1.37) {
            const angle = Math.atan2(z - hub.z, x - hub.x)
            lanes[i % 2].add(exits.findIndex((e) => Math.cos(angle - e) > 0.97))
            outside = true
          }
          if (outside && onFloor(world, ball.id)) {
            total += world.time
            landed = true
            break
          }
        }
        expect(landed).toBeTrue()
        if (goal === 'upper') speeds.push(speed)
        expect(ref.events.map((e) => e.goal)).toEqual([goal])
      } finally {
        sim.free()
      }
    }
    // A loaded rotor may reverse during the trip. Check coverage across
    // the paired releases as well as distribution from each starting direction.
    for (const direction of lanes) expect(direction.size).toBeGreaterThanOrEqual(3)
    expect([...new Set([...lanes[0], ...lanes[1]])].sort()).toEqual([0, 1, 2, 3])
    if (goal === 'upper') {
      // Einstein Final 1, Blue and Far ramps, measured 0.89 and 1.04 m/s
      // with about 0.10 m/s uncertainty from the overhead projection.
      speeds.sort((a, b) => a - b)
      const median = (speeds[drops / 2 - 1] + speeds[drops / 2]) / 2
      expect(median).toBeGreaterThan(0.79)
      expect(median).toBeLessThan(1.14)
    }
    // FIRST §5.3 gives approximate single-ball return times. Vary the
    // release point and test a mean since a paddle can pass on either side.
    expect(Math.abs(total / drops - (goal === 'upper' ? 7 : 5))).toBeLessThan(1.8)
  }
}, 120000)
