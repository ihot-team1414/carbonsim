import {
  makeSimulation,
  type Alliance,
  type GameMatch,
  type Input,
  type MatchOptions,
  type Season,
  type Score,
} from '../../shared/game'
import { stop } from '../../shared/physics'
import { draw } from '../../shared/sim'
import { pieces, radius } from './cargo'
import { field, terminalRing } from './field'
import { HubDrive } from './hub'
import { distance, hub, rings, station, teams } from './layout'
import { at, paint } from './parts'
import { Pilot } from './pilot'
import { Players } from './players'
import { autoSeconds, duration, endgame, Referee } from './referee'
import { robot } from './robot'
import { loadedPose } from './shooter'
import { Vision } from './vision'

export const assessmentSeconds = 10
const lastTime = duration + assessmentSeconds
const exposureTicks = Math.round(field.rate / 20)
const sides: Alliance[] = ['blue', 'blue', 'blue', 'red', 'red', 'red']

// FIRST §5.6.1. Each centre node comes on for the first Cargo of a
// pair and dims for the second. A Quintet lights the last node early.
function stationLights(ref: Referee, time: number) {
  const last = ref.events.at(-1)
  const pulse = time >= duration + 5 && time < lastTime && Math.floor(time * 4) % 2 === 0
  const lights: Record<string, number> = {
    timer: pulse ? paint.black : time < autoSeconds ? paint.yellow : paint.white,
    hub: last && time - last.time < 0.75 ? paint[last.side] : paint.dark,
  }
  for (const side of teams) {
    const { upper, lower, auto, bonusAt } = ref[side]
    const total = upper + lower
    const color = paint[side]
    const dim = side === 'blue' ? 0x10368f : 0x921c24
    lights[side] = color
    for (let i = 0; i < 10; i++) {
      let node = paint.black
      if (total > 2 * i) node = total === 2 * i + 1 ? color : dim
      if (i === 9 && auto >= 5) node = color
      const age = time - bonusAt
      if (age >= 0) {
        // Sweep, blink twice, then leave a steady dim row.
        if (age < 0.5) node = i <= age * 20 ? color : dim
        else if (age < 1.5) node = Math.floor(age * 4) % 2 === 0 ? color : paint.black
        else node = dim
      }
      lights[side + '-' + i] = pulse ? paint.black : node
    }
  }
  return lights
}

export function create({ seed, auto }: MatchOptions) {
  const referee = new Referee()
  const pilots: Pilot[] = []
  const cameras = sides.map((_, i) => new Vision(i))
  const direction = draw(seed, 0) > 0.5 ? -1 : 1
  const rotors = new HubDrive(direction)
  const simulation = makeSimulation(field, pieces, seed)
  const { world } = simulation
  sides.forEach((side, i) => {
    const lane = i % 3
    const { start } = station(side, lane)
    const elevation = loadedPose(distance(start, hub), lane === 2 ? 'lower' : 'upper')
    const machine = simulation.addRobot(robot, start, elevation)
    world.add(side + 'Cargo', { position: machine.link('hood').position })
    pilots.push(new Pilot(side, lane, machine, seed))
  })
  for (const ring of rings) world.add(ring.side + 'Cargo', { position: at(ring, radius) })
  for (const side of teams) world.add(side + 'Cargo', { position: at(terminalRing(side), radius) })
  const players = new Players(world, seed)
  for (const ball of world.pieces) referee.observe(ball, 0)
  let frame = 0

  function step(input: Input) {
    const time = world.time
    if (time >= lastTime) return
    const bodies = simulation.bodies,
      balls = world.pieces
    let commands
    if (time < duration) {
      if (frame % exposureTicks === 0)
        cameras.forEach((camera) => camera.record(time, bodies, balls))
      commands = pilots.map((pilot, i) =>
        pilot.drive(
          bodies[i],
          cameras[i].read(time),
          time,
          input,
          i !== 0 || time < autoSeconds || auto,
        ),
      )
      players.step(balls)
    } else {
      if (frame === Math.round(duration / world.dt))
        for (const r of world.robots) {
          r.stop()
          r.hold()
        }
      commands = pilots.map(() => stop)
    }
    rotors.step(world, balls)
    simulation.step(commands)
    frame++
    for (const ball of balls) referee.observe(ball, world.time)
    if (time < autoSeconds)
      pilots.forEach((p, i) =>
        referee.taxi(i, sides[i], bodies[i], p.start.pad.corners, world.time),
      )
    if (time >= endgame && time < duration + 5)
      referee.hanging(
        sides,
        pilots.map((p) => p.climber.rung),
      )
  }

  function score(): Score {
    const t = world.time,
      driver = pilots[0]
    const phase =
      t < autoSeconds
        ? 'Auto'
        : t < endgame
          ? 'Teleop'
          : t < duration
            ? 'Endgame'
            : t < lastTime
              ? 'Review'
              : 'Final'
    const lights = stationLights(referee, t)
    const blue = referee.blue
    return {
      phase,
      blue: referee.total('blue'),
      red: referee.total('red'),
      status:
        t >= lastTime ? 'Match complete' : t >= duration ? 'Checking final Cargo' : driver.status,
      stats: [
        { label: 'Upper', value: blue.upper },
        { label: 'Lower', value: blue.lower },
        t < endgame
          ? { label: 'Taxi', value: blue.taxis + ' / 3' }
          : { label: 'Hangar', value: blue.hangar },
      ],
      target: t < duration ? driver.marker : undefined,
      fixtures: rotors.poses,
      lights,
    }
  }
  return {
    simulation,
    sides,
    step,
    score,
    dispose: () => simulation.free(),
    referee,
    pilots,
  } satisfies GameMatch & { referee: Referee; pilots: Pilot[] }
}

export const season: Season = {
  year: 2022,
  accent: 0xa7ddff,
  name: 'Rapid React',
  objective: 'Shoot blue Cargo through the shared Hub, then climb the Hangar before the buzzer.',
  controls: {
    intake: 'Collect Cargo',
    eject: 'Shoot selected goal',
    assist: 'Find Cargo or line up',
    special: 'Climb in final 30 s',
  },
  poses: ['upper', 'lower'],
  duration: lastTime,
  autoSeconds,
  assessmentSeconds,
  field,
  pieces,
  robot,
  create,
}
