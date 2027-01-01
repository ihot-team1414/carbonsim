// Set the stage for an Encore test or trial. A game never does any of this.
// During play only forces move robots and Notes.
import { loadPhysics, Simulation, type Impact, type Vec3 } from '../shared/physics/rigid'
import { compose } from '../shared/physics/rigid/math'
import { stop, type Body } from '../shared/physics'
import { Climber } from '../src/2024/climb'
import { FIELD, NOTE_HEIGHT, type XZ } from '../src/2024/field'
import type { Game2024 as Match } from '../src/2024/game'
import { Stock } from '../src/2024/notes'
import { crescendo } from '../src/2024/pieces'
import type { Player } from '../src/2024/robot'
import { loaded } from '../src/2024/robots/encore'
import type { Note } from '../src/2024/types'

await loadPhysics()
/** Length of one tick of the world. */
export const tick = 1 / 120
/** A Note that only planners and cameras will look at. It is in no world. */
export const floorNote = (id: number, { x, z }: XZ): Note => ({
  id,
  piece: -1,
  state: 'floor',
  x,
  y: NOTE_HEIGHT / 2,
  z,
  vx: 0,
  vy: 0,
  vz: 0,
  rotation: [0, 0, 0, 1],
})
/** The field with nothing on it. Free `sim` afterwards. */
export function field() {
  const sim = new Simulation({ ...crescendo, walls: FIELD })
  return { sim, stock: new Stock(sim.world) }
}
type Hidden = {
  stock: { live: Map<number, Note> }
  simulation: { chassis: Body[] }
}
const inside = (g: Match) => g as unknown as Hidden

/** Lay a Note on the carpet, or throw one from a height. */
export function lay(g: Match, at: XZ & { y?: number }, velocity?: Vec3) {
  return g.stock.add({ position: [at.x, at.y ?? NOTE_HEIGHT / 2, at.z], velocity })
}
/** Take a Note out of the match. */
export function clear(g: Match, ...notes: Note[]) {
  for (const n of notes) {
    if (!inside(g).stock.live.delete(n.piece)) continue
    g.simulation.world.remove(n.piece)
    n.state = 'out'
    for (const p of g.players) if (p.held === n) p.take(undefined)
  }
}
/** Defenders have used up their first Note by the end of Auto. */
export function disarm(g: Match) {
  for (const team of [g.home, g.away]) {
    const held = team?.designatedDefender?.held
    if (held) clear(g, held)
  }
}
export const clearFloor = (g: Match) => clear(g, ...g.notes.filter((n) => n.state === 'floor'))

/** Pick a robot up and set it down elsewhere, with its Note if it has one. */
export function place(
  g: Match,
  p: Player,
  to: Partial<Pick<Body, 'x' | 'z' | 'yaw' | 'vx' | 'vz'>>,
  load = !!p.held,
) {
  const { simulation: sim } = g
  const { body, robot, held } = p
  const { vx = 0, vz = 0, ...spot } = to
  const start = { x: body.x, z: body.z, yaw: body.yaw, ...spot }
  if (held) sim.world.remove(held.piece)
  const next = sim.replaceRobot(robot.id, robot.spec, start)
  // Everything else in the game holds on to the same body.
  inside(g).simulation.chassis[robot.id] = Object.assign(body, sim.bodies[robot.id], { vx, vz })
  Object.assign(p, { robot: next, climber: new Climber(p.side, next) })
  const { state } = sim.rig(robot.id)
  state.velocity = [vx, 0, vz]
  for (const m of state.modules) {
    m.angle = Math.atan2(vz, vx) - start.yaw
    m.speed = Math.hypot(vx, vz)
  }
  if (!held) return
  const { live } = inside(g).stock
  live.delete(held.piece)
  if (!load) {
    held.state = 'out'
    p.take(undefined)
    return
  }
  const seat = compose(next.link('shooter'), loaded)
  held.piece = sim.world.add('note', { ...seat, bend: loaded.bend })
  live.set(held.piece, held)
  const [x, y, z] = seat.position
  Object.assign(held, { x, y, z })
}
/** Run the match clock forward with nothing happening. */
export function skipTo(g: Match, seconds: number) {
  for (const team of [g.home, g.away])
    team?.match.tick(
      seconds - team.match.elapsed,
      team.lead.body,
      team.players.slice(1).map((p) => p.body),
      team.climber.body,
    )
}

/** Step the world while some robots follow the commands they have. No pilot
 *  decides anything, no referee looks, and everyone else holds still. */
export function run(
  g: Match,
  seconds: number,
  who: readonly Player[],
  options: { manual?: boolean; impact?: Impact; each?: (time: number) => void } = {},
) {
  const { simulation: sim, players } = g
  const { manual = false, impact, each } = options
  const ticks = Math.round(seconds / tick)
  for (let i = 0; i < ticks; i++) {
    const time = g.time + i * tick
    const drives = players.map((p) => (who.includes(p) ? p.request() : stop))
    for (const p of who) p.work(tick, time, manual, false)
    sim.step(drives, impact, (k, wheels) => players[k].effort(wheels))
    each?.(time)
  }
}
