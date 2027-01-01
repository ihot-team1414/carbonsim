import { expect, test } from 'bun:test'
import {
  busVoltage,
  collide,
  DriveWorld,
  dynoMotor,
  FieldContacts,
  stop,
  type Body,
} from '../shared/physics'
import {
  FIELD_CENTER_X,
  FIELD_CENTER_Z,
  FIELD_MIN_Z,
  FIELD_MAX_Z,
  GRID,
  stations,
} from '../src/2023/fieldLayout'
import { cue } from '../src/2023/ui/team/coachView'
import { idle, readControls } from '../src/2023/team/controls'
import { bumperRebound, dock, names, side, type Crew } from '../src/2023/team/game'
import { floorGoal, gridGoal } from '../src/2023/team/alignment'
import { carbon } from '../src/2023/pieces/carbon'
import { carbonGame, clearFloor, crewed, short } from './teamSetup'
import { impactRumble, vibrate } from '../src/2023/ui/team/haptics'
import { bumperMaterial, grade, teamDrive, teamLimits } from '../src/2023/team/drivetrain'

const practice = () => crewed()

test('AI waits at an offset stop, then aligns both alliances and respects human operators', () => {
  const { game, seats, tick } = practice()
  for (const [i, id] of [
    [0, 8],
    [1, 4],
    [3, 0],
    [4, 4],
  ]) {
    seats[i].operator = undefined
    const piece = i % 3 ? 'cube' : 'cone'
    game.place(i, short(gridGoal(i, id, piece, carbon)!, 0.1), piece)
  }
  tick(90)
  expect(game.frame().scores).toEqual([0, 0])
  for (const seat of seats) seat.driver!.align = true
  tick(300)
  expect(game.frame().scores).toEqual([10, 10])
  expect(game.robots.map((b) => b.held)).toEqual([null, null, 'cone', null, null, 'cone'])
})

test('driver inputs alone can run a full floor cycle and score under the preload', () => {
  const { game, seats, tick } = practice()
  seats[1].operator = undefined
  const b = game.robots[1]
  const d = seats[1].driver!
  // The partners wait out of the way.
  game.place(0, { x: -9.5, z: 3.6, yaw: 0 })
  game.place(2, { x: -8.3, z: 3.6, yaw: 0 })
  d.align = true
  tick(260)
  expect(game.grids[0].scores.get(4)).toBe('cube')
  const f = game.floor.find((p) => p.piece === 'cube' && p.x > FIELD_CENTER_X && p.z > 0)!
  // Simulate the driver's three axes, with the assist held for the last bit.
  const axis = (v: number) => Math.max(-1, Math.min(1, v))
  let acquired = false
  for (let j = 0; j < 1500 && !game.grids[0].scores.has(13); j++) {
    if (b.held) acquired = true
    const pick = floorGoal(f, Math.PI, carbon)!,
      place = gridGoal(1, 13, 'cube', carbon)!
    const goal = acquired ? place : pick
    // Round the charge station on its open side.
    const outside = Math.abs(goal.x - b.x) > 1.6
    const x = goal.x - 0.3 * Math.cos(goal.heading)
    const z = outside ? 1.86 : goal.z
    const angle = goal.yaw - b.yaw
    d.forward = axis((b.x - x) * 0.7 + b.vx * 0.15) * (outside && Math.abs(z - b.z) > 0.5 ? 0 : 1)
    d.right = axis((b.z - z) * 0.9 + b.vz * 0.15)
    d.turn = axis(Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.68 - b.omega * 0.22)
    // The assist goes to the nearest node, so get in front of the right one first.
    d.align =
      Math.hypot(b.x - goal.x, b.z - goal.z) < 0.6 &&
      Math.abs(b.z - goal.z) < 0.2 &&
      Math.abs(d.turn) < 0.3
    if (d.align) d.forward = d.right = d.turn = 0
    tick(1)
  }
  expect(acquired).toBe(true)
  expect(game.floor.some((p) => p.id === f.id)).toBe(false)
  expect(game.plays.map((p) => p.item)).toContain(f.id)
}, 60000)

test('a cone that would miss the post is held until the driver corrects the slide', () => {
  const { game, seats, tick } = practice()
  seats[0].operator = undefined
  const b = game.robots[0]
  const goal = gridGoal(0, 8, 'cone', carbon)!
  // On the side away from the barrier, which leaves no room for a chassis there.
  game.place(0, short(goal, 0.06, -0.085, 0.08), 'cone')
  tick(150)
  expect(b.held).toBe('cone')
  const hint = () => cue(b, 0, game.frame().coach[0].calls[0]!, false)
  expect(hint()).toContain('RB / R1 / Shift')
  game.place(0, short(goal, 0.75), 'cone')
  tick(60)
  expect(hint()).toContain('closer')
  expect(b.held).toBe('cone')
  game.place(0, short(goal, 0.28, -0.15, 0.12), 'cone')
  seats[0].driver!.align = true
  tick(330)
  expect(game.grids[0].scores.get(8)).toBe('cone')
}, 60000)

test('each substation pauses at two loose cubes and independently replenishes a cleared lane', () => {
  const { game, tick } = practice()
  const lane = (team: number) =>
    game.world.pieces.filter(
      (p) =>
        p.id > 14 &&
        p.kind === 'cube' &&
        p.gate === undefined &&
        p.position[1] < 0.6 &&
        p.position[2] > FIELD_CENTER_Z + 1.2 &&
        p.position[0] < FIELD_CENTER_X === (team === 0),
    )
  const first: number[] = []
  tick(60 * 60, () => {
    for (const team of [0, 1]) if (lane(team).length === 2) first[team] ??= game.time
  })
  for (const team of [0, 1]) {
    expect(lane(team)).toHaveLength(2)
    expect(first[team]).toBeGreaterThan(5)
    expect(first[team]).toBeLessThan(14)
    for (const { position } of lane(team)) {
      expect(position[2]).toBeLessThan(FIELD_MAX_Z)
      expect(position[2]).toBeGreaterThan(FIELD_MIN_Z)
    }
  }
  // A pickup, then a deflection, each free exactly one slot. Long
  // blocked periods must not build up a backlog of rapid throws.
  game.world.remove(lane(0)[0].id)
  tick(720)
  expect([lane(0).length, lane(1).length]).toEqual([2, 2])
}, 180000)

test('delivered cubes are real pickup targets for the AI operator on each alliance', () => {
  const { game, seats, tick } = practice()
  tick(420)
  for (const i of [1, 4]) {
    const cube = game.floor.find(
      (p) => p.piece === 'cube' && p.id > 14 && p.x < FIELD_CENTER_X === (i === 1),
    )!
    const goal = [Math.PI / 2, 0, Math.PI, -Math.PI / 2]
      .map((heading) => floorGoal(cube, heading, carbon))
      .find(Boolean)!
    seats[i] = { driver: { ...seats[i].driver!, align: true } }
    game.place(i, short(goal, 0.3))
    tick(240)
    expect(game.robots[i].held).toBe('cube')
    expect(game.world.robots[i].held[0].id).toBe(cube.id)
  }
}, 60000)

test('cubic controls preserve direction, soften aim, swap sticks and still hit full scale', () => {
  const read = (axes: number[], translation: 'right' | 'left' = 'right') =>
    readControls(new Set(), { axes, buttons: [] }, undefined, { translation, curve: 'cubic' }).drive
  const right = read([0.55, 0.99, 0.33, -0.44])
  expect(right.right / right.forward).toBeCloseTo(0.75)
  expect(Math.hypot(right.forward, right.right)).toBeCloseTo(0.125)
  expect(right.turn).toBeCloseTo(0.5)
  expect(read([0.33, -0.44, 0.55, -0.9], 'left')).toEqual(right)
  const full = read([-1, 0, 1, -1])
  expect(Math.hypot(full.forward, full.right)).toBeCloseTo(1)
  expect(full.turn).toBe(-1)
  const center = read([-0.1, 0, 0.05, -0.06])
  expect(Math.hypot(center.forward, center.right, center.turn)).toBe(0)
})

const body = (x: number, vx: number): Body => ({
  ...stop,
  x,
  z: 0,
  yaw: 0,
  vx,
  half: 0.45,
  mass: 52,
})
const energy = (b: Body) =>
  0.5 * b.mass * (b.vx * b.vx + b.vz * b.vz + (2 / 3) * b.half * b.half * b.omega * b.omega)
test('MK5 R2 wheel speed and loaded torque match the X60 FOC dyno sweep', () => {
  const d = teamDrive
  const speed = (rpm: number) => (rpm * Math.PI * d.wheelRadius) / (30 * d.driveRatio)
  expect(d.driveRatio).toBeCloseTo(6.026786, 5)
  expect(speed(5800) / 0.3048).toBeCloseTo(16.8, 1)
  // RPM, Nm at the motor shaft, stator amps at 12 V from CTR's CSV.
  for (const [rpm, nm, amps] of [
    [0, 9.361526464, 476.0982479],
    [2900, 4.6683409454, 239.169924941],
    [5000, 1.269827294, 67.60113935],
    [5784.64811118, 0, 3.49584242],
  ]) {
    const motor = dynoMotor(d, speed(rpm), nm * d.driveRatio * d.efficiency)
    expect(motor.current).toBeCloseTo(amps, 6)
    expect(motor.volts).toBeCloseTo(12, 6)
  }
})
test('full throttle launches on tire grip then tapers as the four modules load the battery', () => {
  const robot = body(0, 0)
  const world = new DriveWorld({ bounds: [-20, 20, -20, 20] }, teamLimits, teamDrive)
  const samples: number[] = []
  let minBus = Infinity,
    maxAmps = 0,
    maxSupply = 0
  const power = teamDrive.power!
  for (let k = 1; k <= 72; k++) {
    world.step([robot], [{ ...stop, vx: 4.8 }], 1 / 60, undefined, (_, wheels) => {
      const watts = wheels.reduce((sum, w) => sum + Math.max(0, w.current * w.volts), 0)
      const bus = busVoltage(power, watts)
      minBus = Math.min(minBus, bus)
      for (const w of wheels) {
        maxAmps = Math.max(maxAmps, w.current)
        maxSupply = Math.max(maxSupply, (w.current * w.volts) / bus)
        expect(w.volts).toBeLessThanOrEqual(bus + 1e-6)
      }
    })
    if (k % 6 === 0) samples.push(robot.vx)
  }
  expect(samples[0]).toBeCloseTo(0.1 * 9.80665 * power.grip, 2)
  expect(samples[4] - samples[3]).toBeLessThan(samples[1] - samples[0])
  expect(samples[6]).toBeCloseTo(4.8, 4)
  expect(maxAmps).toBeLessThanOrEqual(teamDrive.currentLimit)
  expect(maxSupply).toBeLessThanOrEqual(power.supplyLimit)
  expect(minBus).toBeLessThan(11)
})
test('a hard hit on a rail bounces off once or twice and settles, with a fresh impact after clearing it', () => {
  const { game, seats, tick } = practice()
  const b = game.robots[1]
  const face = FIELD_MIN_Z + b.half
  game.place(1, { x: -5, z: face + 1.1, yaw: 0 })
  seats[1].driver!.right = 1
  const hits = new Map<number, number>()
  let clearance = 0
  tick(150, () => {
    if (!b.hit) return
    hits.set(b.hit.time, b.hit.strength)
    clearance = Math.max(clearance, b.z - face)
  })
  // Pool noodles are flat after 2 cm, so 4 m/s come back at about half that speed, and
  // the wheels need a moment to turn that round.
  expect(clearance).toBeGreaterThan(0.02)
  expect(clearance).toBeLessThan(0.45)
  const [first, ...rest] = [...hits.values()]
  expect(first).toBeGreaterThan(0.8)
  for (const again of rest) expect(again).toBeLessThan(0.6 * first)
  // Leaning on it is no impact, however hard the wheels push. The foam gives a little.
  expect(game.time - Math.max(...hits.keys())).toBeGreaterThan(0.6)
  expect(Math.abs(b.z - face)).toBeLessThan(0.006)
  expect(Math.abs(b.vz)).toBeLessThan(0.01)
  const settled = game.time
  seats[1].driver!.right = -1
  tick(50)
  seats[1].driver!.right = 1
  tick(110)
  expect(b.hit!.time).toBeGreaterThan(settled)
})
test('fast bumpers separate with conserved momentum, sustained slow pushes do not bounce', () => {
  for (const v of [0.15, 2.5]) {
    const a = body(0, v),
      b = body(0.9, -v)
    const incoming = energy(a) + energy(b)
    const hit = collide(a, b, bumperRebound)!
    expect(hit.closing).toBeCloseTo(2 * v)
    expect(a.vx + b.vx).toBeCloseTo(0)
    expect(b.vx - a.vx).toBeCloseTo(v === 0.15 ? 0 : 2 * v * 0.225)
    expect(energy(a) + energy(b)).toBeLessThan(incoming)
  }
})
test('rail friction allows sliding, the bumper shares pressure and genuine corner strikes turn', () => {
  const wall = new FieldContacts(
    { bounds: [0, 10, -5, 5] },
    undefined,
    undefined,
    bumperRebound,
    bumperMaterial,
  )
  for (const yaw of [0, 0.003, -0.003, 0.22, -0.22]) {
    const b = { ...body(0, -4), yaw, vz: 1 }
    b.x = b.half * (Math.cos(yaw) + Math.abs(Math.sin(yaw)))
    const before = energy(b)
    wall.constrain(b)
    expect(energy(b)).toBeLessThan(before)
    if (Math.abs(yaw) < 0.01) {
      expect(b.vz).toBeGreaterThan(0)
      expect(b.vz).toBeLessThan(1)
      expect(b.vx).toBeCloseTo(4 * 0.225)
      expect(b.omega).toBeCloseTo(0)
    } else expect(Math.abs(b.omega)).toBeGreaterThan(1)
  }
})
test('host reports peer and grid impacts only on the affected robots', () => {
  const { game, seats, tick } = practice()
  const [a, b, c] = game.robots
  // Two meet head on, and the third runs into the grid.
  game.place(0, { x: -6.6, z: 0.6, yaw: 0 })
  game.place(1, { x: -4.4, z: 0.6, yaw: 0 })
  game.place(2, { x: GRID - 1.6, z: 1.97, yaw: 0 })
  seats[0].driver!.forward = seats[2].driver!.forward = -0.65
  seats[1].driver!.forward = 0.65
  for (const [robot, other] of [
    [a, b],
    [b, a],
    [c, c],
  ]) {
    for (let k = 0; k < 90 && !robot.hit; k++) tick(1)
    if (robot === c) seats[2].driver = idle().drive
    else seats[0].driver = seats[1].driver = idle().drive
    tick(4)
    expect(robot.hit?.strength).toBeGreaterThan(0.3)
    expect(other.hit).toBeDefined()
  }
  expect(a.hit!.wall).toBeFalsy()
  expect(c.hit!.wall).toBe(true)
  expect(game.robots.slice(3).every((r) => !r.hit)).toBe(true)
  // Neither went through the other.
  expect(b.x - a.x).toBeGreaterThan(a.half + b.half - 0.045)
  expect(Math.abs(a.vx + b.vx)).toBeLessThan(0.4)
})
test('rumble uses the seat, ignores replays, muted hits and late joins, and re-arms on reset', () => {
  const feedback = impactRumble()
  const effects: number[] = []
  const pad = {
    index: 0,
    id: 'test',
    hapticActuators: [
      {
        async pulse(s: number) {
          effects.push(s)
        },
      },
    ],
  }
  const frame = carbonGame().frame()
  const tick = (time: number, seat = 2, enabled = true) => {
    frame.time = time
    feedback(frame, seat, pad, enabled)
  }
  tick(0)
  frame.robots[1].hit = { time: 0.2, strength: 0.6 }
  tick(0.15)
  tick(0.22)
  tick(0.22)
  tick(0.25)
  frame.robots[1].hit = { time: 0.3, strength: 0.5 }
  tick(0.35, 2, false)
  tick(0.36)
  tick(0.37, -1)
  frame.robots[1].hit = { time: 0.4, strength: 1 }
  tick(0.4)
  tick(0)
  frame.robots[1].hit = { time: 0.1, strength: 0.25 }
  tick(0.12)
  expect(effects).toEqual([0.6, 0.25])
})
test('pickup taps once and a confirmed score rises twice on both assigned pads across repeated frames', () => {
  const frame = carbonGame().frame()
  const effects: number[][] = [[], []]
  let clock = 0
  const roles = effects.map(() =>
    impactRumble(
      (p, s) => effects[p.index].push(s),
      () => clock,
    ),
  )
  const tick = (time: number, ms: number) => {
    frame.time = time
    clock = ms
    roles.forEach((feedback, i) => feedback(frame, i + 2, { index: i, id: 'test' }, true))
  }
  tick(0, 0)
  frame.robots[0].scoredAt = 0.08
  tick(0.1, 100)
  expect(effects).toEqual([[], []])
  frame.robots[1].collectedAt = 0.18
  tick(0.19, 190)
  tick(0.19, 210)
  frame.robots[1].scoredAt = 2
  tick(2.03, 2030)
  frame.robots[1].hit = { time: 2.04, strength: 0.12 }
  tick(2.07, 2224)
  expect(effects).toEqual([
    [0.38, 0.42],
    [0.38, 0.42],
  ])
  tick(2.07, 2226)
  tick(2.08, 2240)
  expect(effects).toEqual([
    [0.38, 0.42, 0.8],
    [0.38, 0.42, 0.8],
  ])
})

test('cancel delayed score beats on seat or pad changes, mute, disconnect, rewind and stale updates', () => {
  for (const cause of ['seat', 'pad', 'mute', 'disconnect', 'reset', 'stale']) {
    const frame = carbonGame().frame()
    const effects: number[] = []
    let clock = 0
    const send = impactRumble(
      (_, s) => effects.push(s),
      () => clock,
    )
    const pad = { id: 'test', index: 1 }
    frame.time = frame.robots[1].scoredAt = 0.4
    send(frame, 2, pad, true)
    frame.time = 1
    send(frame, 2, pad, true)
    frame.time = frame.robots[1].scoredAt = 2
    send(frame, 2, pad, true)
    clock = 100
    if (cause === 'reset') frame.time = 0
    const device =
      cause === 'disconnect' ? undefined : cause === 'pad' ? { ...pad, id: 'new' } : pad
    send(frame, cause === 'seat' ? 4 : 2, device, cause !== 'mute')
    clock = cause === 'stale' ? 600 : 205
    send(frame, 2, pad, true)
    expect(effects).toEqual([0.42])
  }
})

test('trigger effects fall back to handles and pulse on browser errors', async () => {
  const calls: string[] = []
  const ok = await vibrate(
    {
      id: 'Xbox',
      index: 0,
      vibrationActuator: {
        effects: ['dual-rumble', 'trigger-rumble'],
        async playEffect(type) {
          calls.push(type)
          if (type === 'trigger-rumble') throw new Error('unsupported')
          return 'not-supported'
        },
      },
      hapticActuators: [
        {
          async pulse() {
            calls.push('pulse')
            return true
          },
        },
      ],
    },
    0.8,
  )
  expect(ok).toBeTrue()
  expect(calls).toEqual(['trigger-rumble', 'dual-rumble', 'pulse'])
  expect(await vibrate({ id: 'No motors', index: 1 }, 1)).toBeFalse()
})

test('the charge station costs uphill wheel force and braking holds the robot on the incline', () => {
  const s = stations[0]
  const world = new DriveWorld({ bounds: [-20, 20, -20, 20] }, teamLimits, teamDrive, {
    rebound: bumperRebound,
    grade,
  })
  const uphill = { ...body(s.x - 0.8, 0), z: s.z }
  const downhill = { ...body(s.x + 0.8, 0), z: s.z }
  const flat = body(-5, 0)
  const x = uphill.x
  let torque = 0
  world.step([uphill], [stop], 0.1, undefined, (_, wheels) => {
    torque = Math.abs(wheels[0].torque)
  })
  expect(torque).toBeGreaterThan(0.5)
  expect(uphill.x).toBeCloseTo(x, 7)
  for (const robot of [uphill, flat, downhill]) world.step([robot], [{ ...stop, vx: 4.8 }], 1 / 60)
  expect(uphill.vx).toBeLessThan(flat.vx)
  expect(flat.vx).toBeLessThan(downhill.vx)
})
test('a fast rail slide does not shake the driver like a direct hit or ring continuously', async () => {
  const effects: { duration: number; strongMagnitude: number }[] = []
  for (const speed of [0.1, 0.9, 2.4, 4.5]) {
    const { game, seats, tick } = practice()
    const b = game.robots[1]
    clearFloor(game)
    // Far enough away to get up to speed, and along the rail as well.
    const run = 0.08 + speed ** 2 / 9
    game.place(1, { x: -4, z: FIELD_MIN_Z + b.half + run, yaw: 0 })
    seats[1].driver!.right = speed / 4.8
    seats[1].driver!.forward = 0.27
    const hits = new Map<number, number>()
    let met = Infinity
    tick(170, () => {
      if (b.z - FIELD_MIN_Z - b.half < 0) met = Math.min(met, game.time)
      if (met < Infinity) seats[1].driver!.forward = 0.45
      if (b.hit) hits.set(b.hit.time, b.hit.strength)
    })
    expect(met).toBeLessThan(2.5)
    if (speed < 0.3) {
      expect(b.hit).toBeUndefined()
      continue
    }
    const [strength, ...rest] = [...hits.values()]
    expect(strength).toBeGreaterThanOrEqual(0.12)
    expect(strength).toBeLessThanOrEqual(1)
    await vibrate(
      {
        index: 0,
        id: 'test',
        vibrationActuator: {
          async playEffect(_, p) {
            effects.push({ duration: p.duration!, strongMagnitude: p.strongMagnitude! })
            return 'complete'
          },
        },
      },
      strength,
    )
    // It may bounce, softer every time, and then slides along in peace.
    expect(rest.length).toBeLessThan(3)
    for (const again of rest) expect(again).toBeLessThan(0.7 * strength)
    expect(b.x).toBeLessThan(-4.4)
  }
  expect(effects).toHaveLength(3)
  for (let i = 1; i < effects.length; i++) {
    expect(effects[i].duration).toBeGreaterThan(effects[i - 1].duration)
    expect(effects[i].strongMagnitude).toBeGreaterThan(effects[i - 1].strongMagnitude)
  }
})
test('glancing and spinning strikes never gain kinetic energy', () => {
  const wall = new FieldContacts(
    { bounds: [0, 10, -5, 5] },
    undefined,
    undefined,
    bumperRebound,
    bumperMaterial,
  )
  for (const yaw of [0, 0.003, -0.02, 0.052436, 0.31, -0.55, 0.78])
    for (const omega of [-6.0956, -2, 0, 2, 6])
      for (const vx of [-4.8, -1.2, -0.142, 0.2])
        for (const vz of [-2.46, 0, 1.2, 3.2]) {
          const b = { ...body(0, vx), vz, omega, yaw }
          b.x = b.half * (Math.cos(yaw) + Math.abs(Math.sin(yaw)))
          const before = energy(b)
          wall.constrain(b)
          expect(energy(b)).toBeLessThanOrEqual(before + 1e-8)
        }
})
test('a sustained two-robot shove settles once and separates under reverse drive', () => {
  const world = new DriveWorld({ bounds: [-10, 10, -10, 10] }, teamLimits, teamDrive, {
    rebound: bumperRebound,
    material: bumperMaterial,
  })
  const a = body(-0.46, 4),
    b = body(0.46, -4)
  const drive = [
    { ...stop, vx: 4 },
    { ...stop, vx: -4 },
  ]
  let hits = 0
  for (let k = 0; k < 120; k++) {
    world.step([a, b], drive, 1 / 60, () => hits++)
    expect(b.x - a.x).toBeGreaterThanOrEqual(0.89999)
  }
  expect(hits).toBe(1)
  expect(b.x - a.x).toBeCloseTo(0.9)
  expect(Math.abs(a.vx) + Math.abs(b.vx)).toBeCloseTo(0)
  world.step([a, b], drive.reverse(), 0.3)
  expect(b.x - a.x).toBeGreaterThan(1.5)
})
