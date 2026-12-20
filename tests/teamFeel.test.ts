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
import { FIELD_CENTER_X, FIELD_MIN_Z, FIELD_MAX_Z, stations } from '../src/2023/fieldLayout'
import { GRID } from '../src/2023/motion'
import { cue } from '../src/2023/ui/team/coachView'
import { idle, readControls } from '../src/2023/team/controls'
import { bumperRebound, dock, names, side, TeamGame, type Crew } from '../src/2023/team/game'
import { impactRumble, vibrate } from '../src/2023/ui/team/haptics'
import { bumperMaterial, grade, teamDrive, teamLimits } from '../src/2023/team/drivetrain'

function practice() {
  const game = new TeamGame()
  const seats: Crew[] = names.map(() => ({ driver: idle().drive, operator: 0 }))
  function tick(n: number) {
    for (let j = 0; j < n; j++) game.step(1 / 60, seats)
  }
  return { game, seats, tick }
}

test('AI waits at an offset stop, then aligns both alliances and respects human operators', () => {
  const { game, seats, tick } = practice()
  for (const i of [0, 1, 3, 4]) {
    seats[i].operator = undefined
    game.robots[i].x -= side(i) * 0.08
  }
  tick(90)
  expect(game.frame().scores).toEqual([0, 0])
  for (const seat of seats) seat.driver!.align = true
  tick(150)
  expect(game.frame().scores).toEqual([10, 10])
  expect(game.robots.map((b) => b.held)).toEqual([null, null, 'cone', null, null, 'cone'])
})

test('driver inputs alone can run a full floor cycle and score mid under the preload', () => {
  const { game, seats, tick } = practice()
  seats[1].operator = undefined
  const b = game.robots[1]
  const d = seats[1].driver!
  const f = game.floor.find((p) => p.piece === 'cube' && p.x > FIELD_CENTER_X)!
  tick(150)
  expect(game.grids[0].scores.get(4)?.piece).toBe('cube')
  // Simulate the driver's three axes, including the turns across the ramp.
  const axis = (v: number) => Math.max(-1, Math.min(1, v))
  let acquired = false
  for (let j = 0; j < 600 && !game.grids[0].scores.has(13); j++) {
    if (b.held) acquired = true
    const x = acquired ? dock - 0.08 : f.x + 0.85
    const z = acquired ? 0 : f.z
    const angle = (acquired ? 0 : Math.PI) - b.yaw
    d.forward = axis((b.x - x) * 0.7 + b.vx * 0.15)
    d.right = axis((b.z - z) * 0.7 + b.vz * 0.15)
    d.turn = axis(Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.68 - b.omega * 0.22)
    d.align = Math.hypot(b.x - x, b.z - z) < 0.5
    if (d.align && Math.abs(d.turn) < 0.15) d.turn = 0
    tick(1)
  }
  expect(acquired).toBe(true)
  expect(game.floor.includes(f)).toBe(false)
  expect(game.grids[0].scores.get(13)?.piece).toBe('cube')
})

test('a cone whose projected tip misses the post is held until the driver corrects the slide', () => {
  const { game, seats, tick } = practice()
  seats[0].operator = undefined
  const b = game.robots[0]
  const z = b.z
  b.x -= 0.06
  b.yaw = 0.08
  b.z += 0.085
  tick(150)
  expect(b.held).toBe('cone')
  const hint = () => cue(b, 0, game.frame().coach[0].calls[0]!, false)
  expect(hint()).toContain('RB / R1 / Shift')
  b.z = z - 0.08
  b.x = dock - 0.66
  b.yaw = 0
  b.z = z
  seats[0].driver!.align = true
  tick(90)
  expect(hint()).toContain('closer')
  expect(b.held).toBe('cone')
  b.x = dock - 0.28
  b.z = z - 0.15
  b.yaw = 0.12
  tick(150)
  expect(game.grids[0].scores.get(8)?.piece).toBe('cone')
})

test('each substation pauses at two loose cubes and independently replenishes a cleared lane', () => {
  const { game, tick } = practice()
  const seen = [0, 0]
  const times: number[][] = [[], []]
  let prior = game.floor.length
  for (let t = 0; t < 70 * 10; t++) {
    tick(6)
    for (const p of game.frame().pieces) {
      if (p.source !== undefined && p.y > 0.5) seen[p.source]++
    }
    for (; prior < game.floor.length; prior++) {
      const p = game.floor[prior]
      if (p.source !== undefined) times[p.source].push(game.time)
    }
  }
  for (const i of [0, 1]) {
    expect(seen[i]).toBeGreaterThan(0)
    expect(times[i]).toHaveLength(2)
    expect(times[i][0]).toBeLessThan(5)
    expect(times[i][1]).toBeGreaterThan(times[i][0] + 4)
    for (const p of game.floor.filter((p) => p.source === i)) {
      expect(p.piece).toBe('cube')
      expect(Math.hypot(...p.orientation!)).toBeCloseTo(1)
      expect(p.z).toBeLessThan(FIELD_MAX_Z)
      expect(p.z).toBeGreaterThan(FIELD_MIN_Z)
      expect((FIELD_CENTER_X - p.x) * side(3 * i)).toBeGreaterThan(0)
    }
  }
  // A pickup, then a deflection, each free exactly one slot. Long
  // blocked periods must not build up a backlog of rapid throws.
  const count = (source: number) => game.floor.filter((p) => p.source === source).length
  game.floor.splice(
    game.floor.findIndex((p) => p.source === 0),
    1,
  )
  tick(720)
  expect([count(0), count(1)]).toEqual([2, 2])
  game.floor.find((p) => p.source === 1)!.z = 1.5
  tick(720)
  expect([count(0), count(1)]).toEqual([2, 3])
}, 15000)

test('delivered cubes are real pickup targets for the AI operator on each alliance', () => {
  const { game, seats, tick } = practice()
  tick(300)
  for (const i of [1, 4]) {
    const cube = game.floor.find((p) => p.source === Math.floor(i / 3))!
    seats[i].operator = undefined
    Object.assign(game.robots[i], { held: null, x: cube.x, z: cube.z - 0.85, yaw: Math.PI / 2 })
  }
  tick(120)
  for (const i of [1, 4]) expect(game.robots[i].held).toBe('cube')
  expect(game.floor.some((p) => p.source !== undefined)).toBe(false)
})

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
test('one compression under power settles against a rail, with a fresh impact after clearing it', () => {
  const { game, seats, tick } = practice()
  const b = game.robots[1]
  const face = FIELD_MIN_Z + b.half
  Object.assign(b, { x: -5, z: face + 0.001, vz: -4 })
  seats[1].driver!.right = 1
  let clearance = 0
  for (let j = 0; j < 65; j++) {
    tick(1)
    clearance = Math.max(clearance, b.z - face)
  }
  expect(clearance).toBeGreaterThan(0.02)
  expect(clearance).toBeLessThan(0.06)
  expect(b.hit?.time).toBeCloseTo(1 / 60)
  expect(b.z).toBeCloseTo(face, 4)
  expect(b.vz).toBeCloseTo(0, 4)
  seats[1].driver!.right = -1
  tick(15)
  seats[1].driver!.right = 1
  tick(45)
  expect(b.hit!.time).toBeGreaterThan(1.3)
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
  const { game, tick } = practice()
  const [a, b, c] = game.robots
  Object.assign(a, { x: -5, z: 0, vx: 3 })
  Object.assign(b, { x: a.x + 2 * a.half + 0.01, z: 0, vx: -3 })
  Object.assign(c, { x: GRID - c.half - 0.01, vx: 3 })
  tick(1)
  const { robots } = game.frame()
  expect(robots.slice(0, 3).every((r) => r.hit && r.hit.strength > 0.5)).toBe(true)
  expect(robots.slice(3).every((r) => !r.hit)).toBe(true)
  expect(c.vx).toBeLessThan(0)
  expect(a.vx).toBeLessThan(0)
  expect(b.vx).toBeGreaterThan(0)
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
  const frame = new TeamGame().frame()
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
  const frame = new TeamGame().frame()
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
    const frame = new TeamGame().frame()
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
  for (const speed of [0.1, 0.9, 2.4, 4.8]) {
    const { game, seats, tick } = practice()
    const b = game.robots[1]
    Object.assign(b, { x: -4, z: FIELD_MIN_Z + b.half + 0.0001, vx: -1.3, vz: -speed })
    seats[1].driver!.right = 1
    seats[1].driver!.forward = 0.45
    tick(1)
    if (speed < 0.3) {
      expect(b.hit).toBeUndefined()
      continue
    }
    const hit = b.hit!
    expect(hit.strength).toBeGreaterThanOrEqual(0.12)
    expect(hit.strength).toBeLessThanOrEqual(1)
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
      hit.strength,
    )
    tick(70)
    expect(b.hit!.time).toBeCloseTo(1 / 60)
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
