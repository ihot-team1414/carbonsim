import { hypot } from '../../shared/physics/rigid/math'
import {
  makeSimulation,
  neutral,
  type Alliance,
  type GameMatch,
  type Input,
  type MatchOptions,
  type Score,
  type Season,
} from '../../shared/game'
import { stop } from '../../shared/physics'
import { type Simulation, type Vec3 } from '../../shared/physics/rigid'
import { field } from './field'
import { pieces, radius } from './fuel'
import { Counters } from './hub'
import { inZone, Indexer } from './indexer'
import { loftRDrive } from './loftRDrive'
import { across, along, barX, center, homeYaw, hub, line, rim, tower } from './measurements'
import { pairedRobot } from './pair'
import { lane, Pilot } from './pilot'
import { half, poses } from './robot'
import {
  active,
  autoEnd,
  duration,
  enabled,
  endgame,
  horn,
  hubUntil,
  lights,
  period,
  teleop,
  zero,
} from './rules'
import { capacity, chuteDoors, stage } from './supply'
import { Climber } from './tower'

const robot = pairedRobot(loftRDrive)

export class Match implements GameMatch {
  readonly sides: Alliance[] = ['blue', 'blue', 'blue', 'red', 'red', 'red']
  readonly simulation: Simulation
  readonly counters: Counters
  readonly climbers: Climber[]
  readonly drivers: Pilot[]
  readonly magazines: Indexer[]
  readonly autoTower = zero()
  private last: Input = neutral

  constructor(private options: MatchOptions) {
    const { seed, auto } = options
    this.climbers = this.sides.map((side) => new Climber(side))
    this.simulation = makeSimulation(field, pieces, seed)
    const { world } = this.simulation
    this.counters = new Counters(seed)
    this.drivers = this.sides.map((s, i) => new Pilot(s, i % 3, seed + i * 73, !auto))
    this.magazines = this.sides.map((side, i) => {
      const start = {
        x: along(side, line - half - 0.012),
        z: across(side, lane(i % 3)),
        yaw: homeYaw(side),
      }
      const bot = this.simulation.addRobot(robot, start)
      return new Indexer(side, bot, world)
    })
    stage(world, seed)
    for (const [i, magazine] of this.magazines.entries()) magazine.preload(8, seed + 101 * i)
  }

  step(input: Input) {
    const { world, bodies } = this.simulation
    const now = world.time
    if (now >= duration) return
    const disabled = !enabled(now),
      auto = now < autoEnd
    const first = this.counters.firstOff
    const balls = world.pieces
    const commands = this.drivers.map((driver, i) => {
      const b = bodies[i],
        mag = this.magazines[i],
        climb = this.climbers[i]
      if (!disabled) driver.camera.record(now, b, bodies, balls)
      const command = disabled
        ? neutral
        : i === 0 && !auto && !this.options.auto
          ? driver.manualCommand(input, b, now, mag.count, mag.mode)
          : driver.command(now, b, mag.count, first)
      if (i === 0) this.last = command
      const joints = climb.step(mag.robot, b, world.dt, command.special, auto, disabled)
      mag.step(b, command.intake, command.eject, command.pose, joints, disabled)
      // Stay lined up until a hook takes some of the weight.
      if (disabled || (climb.engaged && mag.robot.hanging)) return stop
      const { pitch = 0, roll = 0 } = mag.robot.chassis
      const grade = hypot(pitch, roll)
      if (grade < 0.025) return command
      const scale = Math.max(0.52, 1 - 1.6 * grade)
      return { vx: command.vx * scale, vz: command.vz * scale, omega: command.omega * scale }
    })
    this.counters.move(world, balls)
    this.simulation.step(commands)
    this.counters.observe(world, balls)
    for (const mag of this.magazines) mag.sample(balls)
    if (now < autoEnd && world.time >= autoEnd) {
      for (const [i, c] of this.climbers.entries()) {
        if (c.level(world.robots[i]) === 1)
          this.autoTower[c.side] = Math.min(30, this.autoTower[c.side] + 15)
      }
    }
  }

  get towerPoints() {
    const awards = { ...this.autoTower }
    const { world } = this.simulation
    if (world.time >= duration)
      for (const [i, c] of this.climbers.entries()) awards[c.side] += 10 * c.level(world.robots[i])
    return awards
  }

  score(): Score {
    const { world, bodies } = this.simulation
    const now = world.time,
      first = this.counters.firstOff
    const stage = period(now, first),
      live = active('blue', now, first)
    const left = Math.max(0, Math.ceil(stage.until - now))
    const hubLeft = Math.ceil(hubUntil('blue', now, first) - now)
    const mag = this.magazines[0],
      climb = this.climbers[0]
    const level = climb.level(mag.robot)
    const nearTower = this.last.special || climb.engaged
    const loose = enabled(now) && this.drivers[0].aimingAt
    const target: Vec3 = nearTower
      ? [barX, 1.6, tower]
      : loose
        ? [loose.x, radius, loose.z]
        : [hub, rim, center]
    const tally = this.towerPoints
    let status: string
    if (now >= duration) status = 'Match over'
    else if (!enabled(now)) status = 'Counting Fuel in transit'
    else if (nearTower && bodies[0].x > line + 0.05) status = 'Return to Blue to climb'
    else if (nearTower)
      status = level
        ? 'Tower level ' + level
        : climb.engaged
          ? 'Hooking the low rung'
          : 'Line up with the tower'
    else if (now < autoEnd) status = 'Autonomous · ' + left + 's'
    else if (loose) status = 'Tracking loose Fuel'
    else if (!inZone('blue', bodies[0]))
      status = mag.count >= capacity ? 'Full · return over the bump' : 'Collect Fuel in midfield'
    else if (!live) status = 'Hub dark · reload for the next shift'
    else if (!mag.count) status = 'Sweep up loose Fuel'
    else if (this.last.eject) status = mag.ready ? 'Feeding flywheels' : 'Spinning up'
    else if (now >= endgame) status = 'Both Hubs live · hold climb near home'
    else status = 'Aim at the blue Hub'
    return {
      blue: this.counters.fuel.blue + tally.blue,
      red: this.counters.fuel.red + tally.red,
      phase: stage.phase,
      status,
      target,
      lights: lights(now, first),
      fixtures: chuteDoors(now),
      stats: [
        { label: 'Fuel', value: mag.count + ' / ' + capacity },
        {
          label: 'Blue Hub',
          value: now >= horn ? 'Off' : (live ? 'Active' : 'Dark') + ' · ' + hubLeft + 's',
        },
        nearTower
          ? { label: 'Tower', value: 'L' + level }
          : { label: 'Hood exits', value: mag.fired },
      ],
    }
  }

  dispose() {
    this.simulation.free()
  }
}

export const season: Season = {
  year: 2026,
  accent: 0xffe04d,
  name: 'REBUILT',
  objective:
    'Collect Fuel, shoot into your active Hub from home and climb the tower before time expires.',
  controls: {
    intake: 'Sweep up Fuel',
    eject: 'Shoot from home',
    assist: 'Aim at Hub or seek Fuel with intake',
    special: 'Hold near home to align and climb',
  },
  poses,
  autoSeconds: teleop,
  assessmentSeconds: duration - horn,
  duration,
  field,
  pieces,
  robot,
  create: (options) => new Match(options),
}
