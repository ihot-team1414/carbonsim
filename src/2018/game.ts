import {
  makeSimulation,
  type Alliance,
  type GameMatch,
  type Input,
  type MatchOptions,
  type Score,
  type Season,
} from '../../shared/game'
import { Platform } from './climb'
import { loadRobot, pieces, stageCubes } from './cubes'
import { assignments, autonomous, duration, endgame, opposite, sides, signs } from './dimensions'
import { Driver, roles, start } from './driver'
import { field } from './field'
import { beamIds } from './goals'
import { along, delta, gap } from './navigation'
import { portalDistance, portalHeight, robot, slide } from './robot'
import { Scorekeeper } from './scoring'
import { columns, portal, type Power } from './stations'
import { Vision } from './vision'

const roster = sides.flatMap((side) => roles.map(() => side))
const portals = sides.flatMap((side) =>
  signs.map((s) => ({ ...portal(side, s), serves: opposite(side) })),
)
const name = (side?: Alliance) => (side === 'blue' ? 'Blue' : side ? 'Red' : 'Level')
const powerName: Record<Power, string> = { force: 'Force', levitate: 'Levitate', boost: 'Boost' }
const levels = ['Empty', 'Switch', 'Scale', 'Both']

export class PowerUpMatch implements GameMatch {
  readonly sides = roster
  readonly platform = new Platform()
  readonly simulation
  readonly referee: Scorekeeper
  readonly drivers: Driver[]
  private cameras: Vision[]
  private lastFeed = new Map<string, number>()
  private button = false
  constructor(readonly options: MatchOptions) {
    this.simulation = makeSimulation(field, pieces, options.seed)
    const layout = assignments(options.seed)
    this.referee = new Scorekeeper(layout)
    this.drivers = roster.map((side, i) => {
      const job = roles[i % 3]
      const r = this.simulation.addRobot(robot, start(side, job, layout), 'stow')
      loadRobot(this.simulation.world, side, r.id)
      return new Driver(side, job, layout, options.seed + 23 * i)
    })
    this.cameras = roster.map((_, i) => new Vision(options.seed + i * 521))
    stageCubes(this.simulation.world)
  }
  private feedPortals() {
    const { world, bodies } = this.simulation
    for (const p of portals) {
      if (world.time - (this.lastFeed.get(p.id) ?? 0) < 3.25) continue
      const at = along(p, portalDistance)
      const offered = bodies.some((b, i) => {
        if (
          roster[i] !== p.serves ||
          gap(b, at) > 0.031 ||
          Math.abs(delta(b.yaw - p.yaw - Math.PI)) > 0.038
        )
          return false
        const r = world.robots[i]
        const [height, extension] = r.joints
        return (
          !r.held.length &&
          Math.abs(height - portalHeight) < 0.03 &&
          extension > slide - 0.013 &&
          r.treads.some((speed) => speed > 0.1)
        )
      })
      if (!offered) continue
      if (world.pieces.some(({ position: [x, , z] }) => gap(p, { x, z }) < 0.89)) continue
      world.feed(p.id)
      this.lastFeed.set(p.id, world.time)
    }
  }
  step(input: Input) {
    const { world, bodies } = this.simulation
    const { time, robots, dt } = world
    if (time >= duration) return
    const { power, beams, owners } = this.referee
    const manual = !this.options.auto && time >= autonomous
    const all = world.pieces
    const requests = robots.map((r, i) => {
      const driver = this.drivers[i]
      const view = this.cameras[i].read(time, i, bodies, all)
      return driver.driveRobot(
        r,
        {
          body: bodies[i],
          frame: view,
          time,
          owners,
          vault: power[driver.side].cubes,
          latched: this.platform.latched(r, driver.side),
        },
        manual && i === 0 ? input : undefined,
      )
    })
    if (manual) {
      const selection = columns.find((c) => c === this.drivers[0].selected)
      if (selection && input.pose) power.blue.preferred = selection
      if (selection && input.special && !this.button) power.press('blue', selection, time)
      this.button = input.special
    }
    this.simulation.step(requests)
    const left = world.pieces
    for (const id of beamIds) beams[id].read(world, left)
    for (const r of robots) {
      if (time < autonomous) this.referee.autoRun(r.id, roster[r.id], r.chassis)
      if (time >= endgame) this.platform.afterStep(r, roster[r.id])
    }
    if (world.time >= autonomous) {
      this.feedPortals()
      for (const side of sides) power[side].step(world)
    }
    this.referee.update(world.time)
    if (world.time >= autonomous && world.time < duration) {
      for (const side of sides) this.referee.strategy(side, world.time)
    }
    if (world.time >= duration) {
      for (const side of sides) {
        const own = robots.filter((r) => roster[r.id] === side)
        this.referee.finish(
          side,
          own.map((r) => this.platform.result(r, side)),
        )
      }
    }
  }
  score(): Score {
    const { time } = this.simulation.world
    const { power, owners, beams, totals } = this.referee
    const player = this.drivers[0]
    const { active, queued, blue } = power
    const done = time >= duration
    const selection = columns.find((c) => c === player.selected)
    const tally = totals.blue
    const direction = (s: number) => (s > 0 ? 'Right' : 'Left')
    let status = player.status
    let bank = { label: 'Vault', value: blue.cubes + '/9' + (blue.played.levitate ? ' ↑' : '') }
    if (selection && !done) {
      const level = blue.count[selection]
      const progress =
        queued?.side === 'blue' && queued.power === selection
          ? 'Queued'
          : blue.played[selection]
            ? 'Played'
            : level + '/3'
      bank = { label: powerName[selection], value: progress }
      if (!blue.played[selection]) {
        status =
          selection === 'levitate'
            ? level === 3
              ? 'Ready to levitate'
              : 'Bank 3 cubes to levitate'
            : level
              ? 'Play ' + powerName[selection] + ' · ' + levels[level]
              : 'Feed the exchange'
      }
    }
    if (active)
      status =
        name(active.side) +
        ' ' +
        powerName[active.power] +
        ' · ' +
        levels[active.level] +
        ' · ' +
        Math.ceil(active.until - time) +
        's'
    if (done) status = 'Blue · ' + tally.climbed + ' climbed · ' + tally.parked + ' parked'
    return {
      blue: this.referee.score('blue'),
      red: this.referee.score('red'),
      phase: done ? 'Final' : time < autonomous ? 'Auto' : time < endgame ? 'Teleop' : 'Endgame',
      status,
      target: done ? undefined : player.target,
      fixtures: { blue: beams.blue.pose, red: beams.red.pose, scale: beams.scale.pose },
      lights: this.referee.lights(time),
      stats: [
        { label: 'Switch', value: owners.blue ? 'Owned' : direction(beams.blue.blue) },
        { label: 'Scale', value: owners.scale ? name(owners.scale) : direction(beams.scale.blue) },
        bank,
      ],
    }
  }
  dispose() {
    this.simulation.free()
  }
}

export const season: Season = {
  year: 2018,
  accent: 0xffda38,
  name: 'Power Up',
  objective:
    'Tip your switch and the scale for points each second, feed the vault and climb the rung.',
  controls: {
    intake: 'Lower and collect · aim at a portal to load',
    eject: 'Reverse rollers',
    assist: 'Collect or deliver to selected goal',
    special: 'Play selected power or climb in endgame',
  },
  poses: ['floor', 'switch', 'scale', 'exchange', 'carry', 'force', 'levitate', 'boost', 'climb'],
  duration,
  autoSeconds: autonomous,
  field,
  pieces,
  robot,
  create: (options) => new PowerUpMatch(options),
}
