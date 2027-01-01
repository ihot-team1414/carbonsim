import type { Alliance, GameMatch, Input, MatchOptions, Score, Season } from '../../shared/game'
import { stop } from '../../shared/physics/drive'
import { FieldCrew } from './crew'
import type { Patrol } from './defense'
import { DepotView } from './depot'
import { ScoreFeed } from './feedback'
import { shutterPoses } from './arena'
import { field, floors } from './field'
import type { Station } from './layout'
import { pieces } from './pieces'
import { Pilot } from './pilot'
import { duration, endgame, Loaders, Referee, storm } from './referee'
import { poses, robot } from './robot'
import { roster, start } from './setup'

const assessment = 5
export class DeepSpace implements GameMatch {
  readonly simulation
  readonly sides = roster
  readonly referee: Referee
  private feed = new ScoreFeed()
  private crew: FieldCrew
  private depot = new DepotView()
  private loaders: Loaders
  readonly pilots: Pilot[]
  private patrol?: Patrol
  private moving = shutterPoses(0)
  constructor(private options: MatchOptions) {
    this.simulation = start(options.seed)
    this.referee = new Referee(this.simulation.world, roster)
    this.crew = new FieldCrew(this.simulation.world)
    this.loaders = new Loaders(this.simulation.world)
    const stations = new Map<Station | Alliance, number>()
    this.pilots = this.simulation.world.robots.map(
      (r, i) => new Pilot(r, roster[i], options.seed, stations, this.depot),
    )
    this.patrol = this.pilots.find((p) => p.patrol)?.patrol
  }
  step(input: Input) {
    const { world } = this.simulation
    if (world.time >= duration + assessment) return
    const time = world.time + world.dt
    if (time >= storm && world.time < storm) for (const id of floors) world.release(id)
    if (time >= storm && world.time < storm + 2) {
      this.moving = shutterPoses(time)
      for (const [id, pose] of Object.entries(this.moving)) world.move(id, pose)
    }
    if (world.time < duration) {
      this.crew.step()
      this.loaders.stock()
      this.depot.record(world)
      if (this.patrol?.expose(world.time))
        this.patrol.observe(
          world.time,
          world.robots.map((r) => r.chassis),
        )
      const report = this.feed.read(world.time, this.referee)
      const commands = this.pilots.map((p, i) =>
        p.step(world.time, report, this.loaders, i === 0 && !this.options.auto ? input : undefined),
      )
      this.simulation.step(commands)
    } else {
      if (world.time === duration)
        for (const r of world.robots) {
          r.hold()
          r.stop()
        }
      this.simulation.step(world.robots.map(() => stop))
    }
    this.referee.update()
  }
  score(): Score {
    const { world } = this.simulation
    const { time } = world
    const { blue, red } = this.referee.scores
    const { target, status } = this.pilots[0]
    const awards = time >= duration + assessment ? this.referee.ranking('blue') : undefined
    return {
      blue: blue.points,
      red: red.points,
      phase:
        time < storm
          ? 'Sandstorm'
          : time < endgame
            ? 'Teleop'
            : time < duration
              ? 'Endgame'
              : time < duration + assessment
                ? 'Settling'
                : 'Final',
      status: awards
        ? [awards.total + ' RP', awards.rocket && 'Rocket', awards.docking && 'HAB docking']
            .filter(Boolean)
            .join(' · ')
        : time >= duration
          ? 'Robots disabled'
          : status,
      stats: [
        { label: 'Hatches', value: blue.panels },
        { label: 'Cargo', value: blue.cargo },
        time < endgame
          ? { label: 'Sandstorm', value: blue.crossing }
          : { label: 'HAB', value: blue.climb },
      ],
      target: time < duration ? target : undefined,
      fixtures: {
        ...this.moving,
        ...Object.fromEntries(floors.map((id) => [id, world.fixturePose(id)])),
      },
      lights: { ...this.referee.lit },
    }
  }
  dispose() {
    this.simulation.free()
  }
}

export const season: Season = {
  year: 2019,
  accent: 0xffa552,
  name: 'Destination Deep Space',
  objective:
    'Clear the HAB in Sandstorm, seal hatches, fill the ship and rockets with Cargo, then climb home.',
  controls: {
    intake: 'Collect from a station or roll in loose Cargo',
    eject: 'Release a panel or launch Cargo',
    assist: 'Hold to drive a scoring cycle',
    special: 'Hold to return and climb the HAB',
  },
  poses,
  field,
  pieces,
  robot,
  duration: duration + assessment,
  assessmentSeconds: assessment,
  create: (options) => new DeepSpace(options),
}
