import { afterEach, expect, test } from 'bun:test'
import { makeSimulation, neutral, type Input } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics, type Simulation } from '../shared/physics/rigid'
import type { Center } from '../shared/sim'
import { pieces, radius } from '../src/2022/cargo'
import { field } from '../src/2022/field'
import { HubDrive } from '../src/2022/hub'
import {
  distance,
  endX,
  endZ,
  exits,
  fenders,
  hangarAxis,
  hub,
  radial,
  rungs,
  teams,
  toHub,
  turnEnd,
} from '../src/2022/layout'
import { at } from '../src/2022/parts'
import { Pilot } from '../src/2022/pilot'
import { duration, endgame, Referee } from '../src/2022/referee'
import { robot } from '../src/2022/robot'
import { loadedPose } from '../src/2022/shooter'
import { Vision } from '../src/2022/vision'

await loadPhysics()
const scenes: Simulation[] = []
afterEach(() => {
  for (const s of scenes.splice(0)) s.free()
})

const shoot = { ...neutral, assist: true, eject: true }

// Start in Teleop with Swift and let the real camera, drive,
// mechanisms and field contacts decide whether it can line up and score.
function driver(point: Center, error: number, loose?: Center) {
  const s = makeSimulation(field, pieces)
  scenes.push(s)
  const { world } = s
  const start = { ...point, yaw: toHub(point) + error }
  const bot = s.addRobot(robot, start, loose ? 'stow' : loadedPose(distance(start, hub), 'upper'))
  const position = loose ? at(loose, radius) : bot.link('hood').position
  const ball = world.get(world.add('blueCargo', { position }))!
  const pilot = new Pilot('blue', 0, bot, 0)
  const camera = new Vision(0)
  const ref = new Referee()
  const rotors = new HubDrive(1)
  for (let i = 0; i < 25; i++) s.step([stop])
  expect(ball.holder).toBe(loose ? undefined : bot.id)
  let frame = 0
  const tick = (input: Input, auto = false) => {
    const time = world.time + 20
    if (frame++ % 6 === 0) camera.record(time, s.bodies, world.pieces)
    const command = pilot.drive(s.bodies[0], camera.read(time), time, input, auto)
    rotors.step(world)
    s.step(s.bodies.map((_, i) => (i === 0 ? command : stop)))
    ref.observe(ball, world.time + 20)
  }
  return { s, bot, ball, ref, tick }
}

test('releasing Shoot and Assist together cancels a misaligned assisted shot', () => {
  const { tick, bot, ball } = driver(radial(Math.PI, 3.15), Math.PI / 2)
  tick(shoot)
  for (let i = 0; i < 100; i++) tick(neutral)
  expect(ball.holder).toBe(bot.id)
  // A subsequent unassisted shot is still free to miss.
  tick({ ...neutral, eject: true })
  for (let i = 0; i < 30; i++) tick(neutral)
  expect(ball.holder).toBeUndefined()
  expect(ball.velocity[2]).toBeGreaterThan(1)
})

test('a pilot makes room for the turning bumper and releases a blocked lower return', () => {
  // A pickup from seed 1337 left the bumper flush against the chute.
  const { tick, s, ref, ball } = driver(radial(exits[0] - 0.03, 1.823), 1.356)
  const { world } = s
  const lower = world.get(world.add('redCargo', { position: at(radial(exits[0], 1.18), 0.159) }))!
  for (let i = 0; i < 480 && !ref.events.length; i++) tick(neutral, true)
  const [x, , z] = lower.position
  expect(distance({ x, z }, hub)).toBeGreaterThan(1.5)
  expect(ref.events).toMatchObject([{ id: ball.id, goal: 'upper', points: 2 }])
})

test('Assist clears the upper return wing before shooting down the axis of a chute', () => {
  for (const range of [1.8, 2.28]) {
    const { tick, s, ref, ball } = driver(radial(exits[0], range), 0)
    let release = 0
    for (let i = 0; i < 480 && !ref.events.length; i++) {
      tick(shoot)
      if (!release && ball.holder === undefined) release = distance(s.bodies[0], hub)
    }
    expect(release).toBeGreaterThan(2.4)
    expect(ref.events.map((e) => e.goal)).toEqual(['upper'])
    expect(s.world.pieces).toHaveLength(1)
  }
})

test('the same close shot without Assist is free to strike the overhanging wing', () => {
  const { tick, s, ball, ref } = driver(radial(exits[0], 2.28), 0)
  tick({ ...neutral, eject: true })
  let struck = false
  for (let i = 0; i < 240; i++) {
    tick(neutral)
    if (
      ball.position[1] < 2 &&
      s.world.contacts(ball.id).some((hit) => hit.other.id === 'upperHub' && hit.force > 0)
    )
      struck = true
  }
  expect(struck).toBeTrue()
  expect(ref.events).toEqual([])
})

test('a shooter turning beside a parked robot makes space using delayed peer observations', () => {
  const { tick, s, ref } = driver({ x: 10.874, z: 7.386 }, -1.797)
  s.addRobot(robot, { x: 9.798, z: 7.396, yaw: -2.463 })
  for (let i = 0; i < 480 && !ref.events.length; i++) tick(shoot)
  expect(ref.events.map((e) => e.goal)).toEqual(['upper'])
})

test('Assist recovers a deflected ball on the carpet beside a fender', () => {
  // Seed 2022 left a ball here without ever crossing the ends of the chutes.
  const a = fenders[1] - 0.2
  const { tick, bot, ball, ref } = driver(radial(a, 2.55), 0, radial(a, 1.053))
  let collected = false
  for (let i = 0; i < 720 && !ref.events.length; i++) {
    tick(shoot)
    collected ||= ball.holder === bot.id
  }
  expect(collected).toBeTrue()
  expect(ref.events.map((e) => e.goal)).toEqual(['upper'])
})

function hangar() {
  const pilots: Pilot[] = []
  const s = makeSimulation(field, pieces)
  scenes.push(s)
  return { s, pilots }
}

test('a manual climb waits for endgame, then uses the available time on either alliance', () => {
  for (const side of teams) {
    for (const late of [false, true]) {
      const { s, pilots } = hangar()
      const start = {
        x: endX(side, 4.4),
        z: endZ(side, hangarAxis - 0.477),
        yaw: turnEnd(side, Math.PI),
      }
      const bot = s.addRobot(robot, start)
      const pilot = new Pilot(side, 0, bot, 0)
      pilots.push(pilot)
      const begin = late ? duration - 4 : endgame - 1
      const seats = new Set<string>()
      const view = { peers: [], balls: [] }
      let earlyMotion = 0
      // Let go once the hook sequence starts. It should finish on its own.
      while (begin + s.world.time < duration && !pilot.climber.complete) {
        const time = begin + s.world.time
        const input = { ...neutral, special: !pilot.climber.active }
        s.step([pilot.drive(s.bodies[0], view, time, input, false)])
        if (pilot.climber.rung) seats.add(pilot.climber.rung)
        if (time < endgame) earlyMotion = Math.max(earlyMotion, distance(start, bot.chassis))
      }
      if (!late) expect(earlyMotion).toBeLessThan(0.001)
      expect(pilot.climber.complete).toBeTrue()
      expect([...seats]).toEqual(late ? ['low'] : ['mid', 'high', 'traversal'])
    }
  }
})

test('a late arrival rounds the front post without pushing a climbing partner off High', () => {
  const { s, pilots } = hangar()
  const positions = [
    { x: rungs.mid.x + 0.017, z: hangarAxis + 0.477, yaw: Math.PI },
    { x: 1.233, z: 3.05, yaw: Math.PI + 0.017 },
  ]
  const cameras = [new Vision(0), new Vision(1)]
  for (const [i, start] of positions.entries())
    pilots.push(new Pilot('blue', i + 1, s.addRobot(robot, start), 0))
  // Reproduce the side entry from seed 77 as the partner transfers between bars.
  const seats: (string | undefined)[] = []
  for (let i = 0; i < 18 * field.rate; i++) {
    const time = 129 + s.world.time
    const commands = pilots.map((pilot, j) => {
      if (i % 6 === 0) cameras[j].record(time, s.bodies, s.world.pieces)
      const input = { ...neutral, special: j === 0 || time >= 134 }
      return pilot.drive(s.bodies[j], cameras[j].read(time), time, input, false)
    })
    s.step(commands)
    const rung = pilots[0].climber.rung
    if (seats.at(-1) !== rung) seats.push(rung)
  }
  // Its weight can rock between two bars as it changes over, but never comes off.
  const reached = seats.slice(seats.findIndex((rung) => rung !== undefined))
  expect([...new Set(reached)]).toEqual(['mid', 'high', 'traversal'])
  expect(reached.at(-1)).toBe('traversal')
  expect(pilots[1].climber.rung).toBe('low')
})
