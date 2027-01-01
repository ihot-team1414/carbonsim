import { beforeAll, expect, test } from 'bun:test'
import { surfaces } from '../shared/materials'
import { FieldContacts, stop } from '../shared/physics'
import { cos, loadPhysics, sin, Simulation } from '../shared/physics/rigid'
import { rate, Trial, type Command, type Start } from '../shared/trial'
import { line } from '../src/2026/measurements'
import { fieldIds, places } from '../src/bench/fields'
import { seasonPieces } from '../src/bench/pieces'
import { startAt } from '../src/bench/placing'
import { restPose, robots } from '../src/bench/robots'
import { seasonsByYear } from '../src/bench/seasons'

beforeAll(loadPhysics)

const piece = (id: string) => seasonPieces.find((p) => p.id === id)!
const note = piece('note')
const years = Object.keys(seasonsByYear) as (keyof typeof seasonsByYear)[]

function forward(
  { robot, joints }: Start,
  speed: number,
  wheels: Command['wheels'] = 'stop',
): Command {
  return {
    vx: speed * cos(robot.yaw),
    vz: speed * sin(robot.yaw),
    omega: 0,
    joints,
    wheels,
    output: 1,
  }
}

test('the bench borrows each game’s physical field and supplies its own pieces and clock', () => {
  expect(fieldIds).toEqual([
    'empty',
    '2018',
    '2019',
    '2022',
    '2023',
    '2024',
    '2025',
    '2026',
    '2025-net',
    '2025-processor',
  ])
  expect(rate).toBe(120)
  for (const id of years) {
    const { field, year, name } = seasonsByYear[id]
    const place = places[id]
    const { physics } = place
    expect(String(year)).toBe(place.id)
    expect(place.name).toBe(name)
    expect(place.walls).toBe(field.walls)
    expect(physics.fixtures!.map(({ id, parts }) => [id, parts])).toEqual(
      field.fixtures!.map(({ id, parts }) => [id, parts]),
    )
    expect(physics.feeders).toBe(field.feeders)
    expect(physics.regions).toBe(field.regions)
    expect(physics.surfaces).toEqual({ ...surfaces, ...field.surfaces })
    expect(physics).toHaveProperty('robot', field.robot)
    for (const key of ['details', 'pieces', 'rate']) expect(physics).not.toHaveProperty(key)
    const [x0, x1, z0, z1] = field.walls.bounds
    expect(place.center).toEqual({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 })
  }
})

test('the widest and longest chassis accepted from a file has room to drive on open carpet', () => {
  for (const { id, walls, spots } of Object.values(places)) {
    const spot = spots['Open carpet']
    const contacts = new FieldContacts(walls)
    const from = { ...spot, ...stop, half: 1, halfLength: 1 }
    contacts.constrain(from)
    expect(from.x, id).toBeCloseTo(spot.x, 6)
    expect(from.z, id).toBeCloseTo(spot.z, 6)
    const end = { ...from, x: from.x + 1.5 * cos(from.yaw), z: from.z + 1.5 * sin(from.yaw) }
    contacts.constrain(end, from)
    expect(Math.hypot(end.x - from.x, end.z - from.z), id).toBeCloseTo(1.5, 6)
  }
})

test('all catalog robots fit at every new spot with their mechanisms stowed', () => {
  for (const id of [...years, ...(['2025', '2025-net', '2025-processor'] as const)]) {
    const { physics, walls, spots } = places[id]
    const sim = new Simulation({ ...physics, walls, pieces: {}, rate })
    try {
      for (const [name, spot] of Object.entries(spots)) {
        for (const { spec } of robots.values()) {
          const label = `${id} ${name}, ${spec.name}`
          const pose = restPose(spec)
          const robot = sim.world.robots.length
            ? sim.replaceRobot(0, spec, spot, pose)
            : sim.addRobot(spec, spot, pose)
          // A bumper overlapping a wall gets pushed back on the first tick.
          sim.step([stop])
          expect(robot.chassis.x, label).toBeCloseTo(spot.x, 3)
          expect(robot.chassis.z, label).toBeCloseTo(spot.z, 3)
          expect(robot.chassis.y ?? 0, label).toBeCloseTo(0, 2)
          expect(
            robot.clashes.filter((c) => c.other.type === 'fixture'),
            label,
          ).toEqual([])
        }
      }
    } finally {
      sim.free()
    }
  }
})

for (const id of fieldIds) {
  test(`${id} starts on open carpet with room for Encore to collect a Note`, () => {
    const place = places[id]
    const [spot] = Object.values(place.spots)
    expect(spot).toBe(place.spots['Open carpet'])
    const robot = robots.get('encore')!.spec
    const joints = robot.poses.intake
    const start = startAt(place, spot, robot, joints, note)
    const trial = new Trial({ place, robot, pieces: { note: note.spec } }, start)
    try {
      const command = forward(start, 1.1, 'in')
      for (let i = 0; i < 160; i++) trial.advance(command)
      expect(trial.time).toBeCloseTo(160 / 120, 8)
      const { x, z } = trial.sample(trial.time).robot.chassis
      const travel = Math.hypot(x - spot.x, z - spot.z)
      // A 60 Hz game clock leaking into the solver would double this distance.
      expect(travel).toBeGreaterThan(1.25)
      expect(travel).toBeLessThan(1.5)
      expect(trial.robot.held[0]?.kind).toBe('note')
    } finally {
      trial.free()
    }
  })
}

test('goal spots put the game piece within reach of the home robot’s rollers', () => {
  for (const [id, name, kind] of [
    ['2018', 'Switch', 'powerCube'],
    ['2019', 'Rocket', 'cargo2019'],
    ['2022', 'Upper Hub', 'blueCargo'],
    ['2026', 'Hub', 'fuel'],
  ] as const) {
    const place = places[id]
    const { robot } = seasonsByYear[id]
    const load = piece(kind)
    const start = startAt(place, place.spots[name], robot, robot.poses[restPose(robot)], load)
    const trial = new Trial({ place, robot, pieces: { [kind]: load.spec } }, start)
    try {
      const command = forward(start, 0, 'in')
      for (let i = 0; i < 24; i++) trial.advance(command)
      if (id === '2026') {
        expect(trial.robot.held).toHaveLength(0)
        const ball = trial.pieces[0]
        expect(ball.kind).toBe(kind)
        expect(ball.gate).toBeUndefined()
        expect(ball.position[1]).toBeGreaterThan(0.2)
        expect(ball.position[1]).toBeLessThan(start.pieces[0].position[1])
        expect(trial.robot.gripping.some((g) => g.piece === ball.id)).toBe(true)
      } else expect(trial.robot.held[0]?.kind, name).toBe(kind)
    } finally {
      trial.free()
    }
  }
})

test('loading spots use the matching feeder and leave an unrelated piece in front', () => {
  for (const [id, name, kind] of [
    ['2018', 'Portal', 'powerCube'],
    ['2019', 'Loading station', 'hatch'],
    ['2019', 'Loading station', 'cargo2019'],
    ['2026', 'Outpost', 'fuel'],
  ] as const) {
    const place = places[id]
    const spot = place.spots[name]
    const robot = robots.get('carbon')!.spec
    const first = (key: string) =>
      startAt(place, spot, robot, robot.poses.stow, piece(key)).pieces[0]
    const feeder = place.physics.feeders!.find(
      (f) => f.id.startsWith(spot.piece!) && f.piece === kind,
    )!
    expect(feeder.supply).toBeGreaterThan(0)
    const supplied = first(kind)
    expect(supplied.position).toEqual(feeder.at)
    expect(supplied.rotation).toEqual(feeder.rotation ?? [0, 0, 0, 1])
    expect(supplied.velocity).toEqual(feeder.velocity)
    if (id === '2018') {
      // The cube needs a push toward the robot to clear the Portal shelf.
      const [vx, , vz] = supplied.velocity!
      expect(vx * cos(spot.yaw) + vz * sin(spot.yaw)).toBeLessThan(-1)
    }
    const [x, y, z] = first('note').position
    expect(y).toBeCloseTo(note.stand)
    expect((x - spot.x) * cos(spot.yaw) + (z - spot.z) * sin(spot.yaw)).toBeGreaterThan(1)
  }
})

test('a drive across another year’s terrain records height and lean for playback', () => {
  for (const [id, name, design, rise] of [
    ['2018', 'Platform', 'peregrine', 0.08],
    ['2019', 'HAB approach', 'swift', 0.07],
    // Atoll and Peregrine ride too low for its ramps.
    ['2023', 'Charge station', 'carbon', 0.15],
    ['2026', 'Bump', 'carbon', 0.1],
  ] as const) {
    const place = places[id]
    const robot = robots.get(design)!.spec
    const joints = robot.poses[restPose(robot)]
    const start = { robot: place.spots[name], joints, pieces: [] }
    const trial = new Trial({ place, robot, pieces: {} }, start)
    try {
      const command = forward(start, 1.8)
      let high = 0,
        time = 0,
        pitch = 0
      for (let i = 0; i < 260; i++) {
        trial.advance(command)
        const ride = trial.robot.chassis
        const y = ride.y ?? 0
        pitch = Math.max(pitch, ride.pitch ?? 0)
        if (y > high) {
          high = y
          time = trial.time
        }
      }
      expect(high, id).toBeGreaterThan(rise)
      expect(pitch, id).toBeGreaterThan(0.1)
      const crest = trial.sample(time).robot.chassis
      expect(crest.y, id).toBeCloseTo(high, 5)
      if (id === '2026') expect(trial.robot.chassis.y).toBeCloseTo(0, 1)
      trial.rewind(time)
      expect(trial.robot.chassis.y, id).toBeCloseTo(high, 5)
      expect(trial.robot.chassis.pitch ?? 0, id).toBeCloseTo(crest.pitch ?? 0, 5)
    } finally {
      trial.free()
    }
  }
})

test('the blue Hub stops Atoll at the front of its rectangular bumper', () => {
  const place = places['2026']
  const robot = robots.get('atoll')!.spec
  const joints = robot.poses[restPose(robot)]
  const start = { robot: place.spots.Hub, joints, pieces: [] }
  const trial = new Trial({ place, robot, pieces: {} }, start)
  try {
    const command = forward(start, 2)
    for (let i = 0; i < 2 * rate; i++) trial.advance(command)
    expect(trial.chassis.x + robot.halfLength!).toBeWithin(line, line + 0.015)
  } finally {
    trial.free()
  }
})
