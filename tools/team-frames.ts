// Scenes for team-frames.mjs. Each one is a real match with the crews told what
// to do, so a picture shows what a player would see. Nothing here moves a piece.
import { loadPhysics } from '../shared/physics/rigid'
import { teamView } from '../src/2023/renderer/team/view'
import { carbon } from '../src/2023/pieces/carbon'
import { robots } from '../src/2023/robots'
import { chuteGoal, floorGoal, gridGoal, shelfGoal, type Goal } from '../src/2023/team/alignment'
import { bit, idle } from '../src/2023/team/controls'
import { names, TeamGame, type Crew } from '../src/2023/team/game'
import type { RobotSpec } from '../shared/robot'
import type { Piece } from '../src/2023/kinematics'

type Scene = {
  game: TeamGame
  seats: Crew[]
  robot: number
  /** Camera and target, in the frame of the robot's goal: along, up, across. */
  from: number[]
  at: number[]
  seconds: number
  /** Skip this much before the first picture. */
  skip?: number
  each?: (time: number) => void
}
const back = (g: Goal, by: number, aside = 0) => {
  const c = Math.cos(g.heading),
    s = Math.sin(g.heading)
  return { x: g.x - by * c - aside * s, z: g.z - by * s + aside * c, yaw: g.yaw }
}
/** A point in front of a target: metres along the run, up, and to its right. */
const beside = (g: Goal, along: number, up: number, across: number) => {
  const c = Math.cos(g.heading),
    s = Math.sin(g.heading)
  return [g.at.x + along * c - across * s, up, g.at.z + along * s + across * c]
}
function setup(spec: RobotSpec, robot = 1) {
  const game = new TeamGame(names.map((_, i) => (i === robot ? spec : carbon)))
  const seats: Crew[] = names.map(() => ({ driver: idle().drive, operator: 0 }))
  // One crew practises with the assist held and an AI operator.
  seats[robot] = { driver: { ...idle().drive, align: true } }
  return { game, seats, robot }
}
function fetch(spec: RobotSpec, goalOf: (game: TeamGame) => Goal | undefined, height = 0): Scene {
  const s = setup(spec)
  const goal = goalOf(s.game)
  if (!goal) throw Error(`${spec.id} cannot do that`)
  s.game.place(s.robot, back(goal, 0.7))
  s.game.robots[s.robot].mode = goal.piece
  return {
    ...s,
    from: beside(goal, -0.75, 1.15 + height, -2.1),
    at: beside(goal, -0.3, 0.45 + 0.75 * height, 0),
    seconds: 3.4,
  }
}
function put(spec: RobotSpec, node: number, piece: Piece, aside = 0): Scene {
  const s = setup(spec)
  const goal = gridGoal(s.robot, node, piece, s.game.world.robots[s.robot].spec)
  if (!goal) throw Error(`${spec.id} cannot do that`)
  s.game.place(s.robot, back(goal, 0.5), piece)
  // A crew that lets go without lining up.
  if (aside) s.game.place(s.robot, back(goal, 0, aside), piece)
  // The operator picks the row and says when. Hybrid is the place button alone.
  const row = node < 9 ? bit('high') : node < 18 ? bit('mid') : 0
  let left: number | undefined
  s.seats[s.robot] = { driver: { ...idle().drive, align: !aside }, operator: 0 }
  return {
    ...s,
    from: beside(goal, -0.9, 1.75, 2.5),
    at: beside(goal, 0.35, 0.8, 0),
    seconds: 4.6,
    each: (t) => {
      s.seats[s.robot].operator = t > 1.9 ? bit('place') : t > 0.1 ? row : 0
      // Then back away, as a driver does.
      if (!s.game.robots[s.robot].held && t > 2) left ??= t
      const drive = s.seats[s.robot].driver!
      drive.align = !aside && left === undefined
      drive.forward = left !== undefined && t > left + 0.8 && t < left + 1.6 ? 0.25 : 0
    },
  }
}
const onFloor = (game: TeamGame, piece: Piece) => {
  for (const p of game.world.pieces) if (p.id <= 8) game.world.remove(p.id)
  const spot = [-5.3, 2.6]
  game.world.add(piece, { position: [spot[0], piece === 'cube' ? 0.121 : 0, spot[1]] })
  return { id: 0, piece, x: spot[0], z: spot[1] }
}
export const scenes: Record<string, (spec: RobotSpec) => Scene> = {
  chute: (r) => fetch(r, (g) => chuteGoal(1, g.world.robots[1].spec), 0.5),
  'shelf-cone': (r) => fetch(r, (g) => shelfGoal(1, 'cone', g.world.robots[1].spec), 0.75),
  'shelf-cube': (r) => fetch(r, (g) => shelfGoal(1, 'cube', g.world.robots[1].spec), 0.75),
  'floor-cone': (r) =>
    fetch(r, (g) => floorGoal(onFloor(g, 'cone'), Math.PI, g.world.robots[1].spec)),
  'floor-cube': (r) =>
    fetch(r, (g) => floorGoal(onFloor(g, 'cube'), Math.PI, g.world.robots[1].spec)),
  'fallen-cone': (r) =>
    fetch(r, (g) => {
      for (const p of g.world.pieces) if (p.id <= 8) g.world.remove(p.id)
      // On its side with the point toward the robot.
      const lean = -(Math.PI / 2 + 0.25) / 2
      g.world.add('cone', {
        position: [-5.3, 0.112, 2.6],
        rotation: [0, 0, Math.sin(lean), Math.cos(lean)],
      })
      const item = { id: 0, piece: 'cone' as const, x: -5.3, z: 2.6, point: 0 }
      return floorGoal(item, Math.PI, g.world.robots[1].spec)
    }),
  'high-cone': (r) => put(r, 5, 'cone'),
  'mid-cone': (r) => put(r, 14, 'cone'),
  'low-cone': (r) => put(r, 23, 'cone'),
  'high-cube': (r) => put(r, 4, 'cube'),
  'mid-cube': (r) => put(r, 13, 'cube'),
  'low-cube': (r) => put(r, 22, 'cube'),
  miss: (r) => put(r, 5, 'cone', 0.18),
  plough: (r) => {
    const s = setup(r)
    for (const p of s.game.world.pieces) if (p.id <= 8) s.game.world.remove(p.id)
    for (const [dx, dz] of [
      [0, 0],
      [0.32, 0.24],
      [0.3, -0.26],
      [0.62, 0.02],
      [0.95, 0.3],
      [0.9, -0.22],
    ])
      s.game.world.add('cone', { position: [-5.2 - dx, 0, 2.7 + dz] })
    s.game.world.add('cube', { position: [-6.6, 0.121, 2.75] })
    s.game.place(1, { x: -3.6, z: 2.72, yaw: Math.PI })
    s.seats[1] = { driver: { ...idle().drive, forward: 1 }, operator: 0 }
    return {
      ...s,
      from: [-5.9, 2.9, 7.1],
      at: [-6.7, 0.1, 2.7],
      seconds: 2.4,
      each: (t) => (s.seats[1].driver!.forward = t < 0.75 ? 1 : 0),
    }
  },
}

declare global {
  interface Window {
    scene: (name: string, robot: string) => { seconds: number }
    step: (ticks: number) => string
    scenes: string[]
  }
}
const [draw] = await Promise.all([teamView(document.getElementById('host')!), loadPhysics()])
let live: Scene | undefined
const show = () => {
  const { game, robot } = live!
  const frame = game.frame()
  const teams = frame.robots.map((b) => Number(b.design) || 1414)
  draw(frame, teams, 'free', robot, true)
}
window.scenes = Object.keys(scenes)
window.scene = (name, robot) => {
  live?.game.dispose()
  live = scenes[name](robot === 'carbon' ? carbon : robots[robot])
  show()
  draw.look(live.from, live.at)
  show()
  return { seconds: live.seconds }
}
window.step = (ticks) => {
  const { game, seats, robot, each } = live!
  for (let k = 0; k < ticks; k++) {
    each?.(game.time)
    game.step(1 / 60, seats)
  }
  show()
  const b = game.robots[robot]
  return `${game.time.toFixed(2)} s · ${b.status}${b.held ? ' · holds ' + b.held : ''}`
}
