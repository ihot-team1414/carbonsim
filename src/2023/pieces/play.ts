// The CHARGED UP match around the robots: staged pieces, human players, both
// substations and the scoring grid. Auto, solo and multiplayer share it. It
// knows nothing about seats, networking, clocks or who drives. Everything that
// changes is plain data, so it copies along with a saved or forked world.
import { compose } from '../../../shared/physics/rigid/math'
import {
  turn,
  type Pose,
  type RigidRobot,
  type RigidWorld,
  type Vec3,
} from '../../../shared/physics/rigid'
import { wayOut, type RobotSpec } from '../../../shared/robot'
import { draw } from '../../../shared/sim/random'
import { FIELD_CENTER_X, FIELD_CENTER_Z } from '../fieldLayout'
import { alliances, feeders, nodeRegion, regions, slide, staging, type Alliance } from './field'
import { cube } from './pieces'

export type Kind = 'cone' | 'cube'

// Before the match -----------------------------------------------------------

/** Set the eight pieces on their marks, cones and cubes in turn. Returns IDs. */
export function stage(world: RigidWorld, sides: readonly Alliance[] = alliances) {
  return sides.flatMap((side) =>
    staging(side).map(([x, y, z], i) =>
      i % 2
        ? world.add('cube', { position: [x, y + cube.half, z] })
        : world.add('cone', { position: [x, y, z] }),
    ),
  )
}

/** Hand a robot its first piece and start its wheels. Run the world for about
 *  half a second before kickoff, as a crew does, and look at `robot.held`. */
export function preload(
  world: RigidWorld,
  robot: RigidRobot,
  kind: Kind,
  /** Where on the pocket's link, if not in the pocket. */
  at?: Vec3,
) {
  const pocket = robot.spec.pockets.find((p) => p.piece === kind)
  if (!pocket) return
  const { position, rotation } = compose(robot.link(pocket.link), {
    position: at ?? pocket.at,
    rotation: pocket.rotation ?? [0, 0, 0, 1],
  })
  const id = world.add(kind, { position, rotation })
  robot.intake()
  return id
}

// Human players --------------------------------------------------------------

type Tray = {
  /** What the player puts here, and what is lying or arriving there now. */
  offer?: Kind
  kind?: Kind
  piece?: number
  due: number
  /** When the player began to bring a piece, or to take one back. */
  since?: number
  back?: number
  from?: Vec3
}
type Side = {
  /** Until when somebody wants a cone in the chute, and may have it. */
  wanted: number
  clear: number
  /** Cone at the top of the slide: when it was brought, and when to let go. */
  shown?: number
  letGo?: number
  /** Cube in the player's hands, and the throw it is about to get. */
  toss?: { seed: number; began: number; aim?: { x: number; z: number } }
  sliding?: number
  thrown: number
  next: number
  trays: Tray[]
}
export type PlayerState = { sides: Side[] }
export type Players = {
  /** Alliances with somebody at their substations. Both when left out. */
  sides?: readonly Alliance[]
  seed?: number
  /** Throw cubes by themselves and keep at most this many lying in the lane.
   *  Zero waits for `toss`. */
  cubes?: number
  /** What the double substation keeps on its two trays, inner one first. */
  trays?: readonly (Kind | undefined)[]
}

const carryIn = 0.35 // s for a player to bring a piece into view
const restock = 1.1 // s before a player reaches for the next one
const doorTime = 0.5 // s to bring a piece through a tray's door
const swing = 0.45 // s of wind-up before a cube leaves the player's hands
const g = 9.80665
const feeder = (id: string) => {
  const found = feeders.find((f) => f.id === id)!
  return { position: found.at, rotation: found.rotation ?? ([0, 0, 0, 1] as const) }
}
const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t))
  return u * u * (3 - 2 * u)
}
/** Rows from the wall. Blue loads at the far end from its own grid. */
const mirror = (side: Alliance, x: number) => (side === 'blue' ? x : 2 * FIELD_CENTER_X - x)
/** Edge of the loading lane, where cubes for an alliance lie. */
const laneZ = FIELD_CENTER_Z + 1.2

/** One throw from the single substation: pose, velocity and spin at release. */
export function playerThrow(side: Alliance, seed: number, aim?: { x: number; z: number }) {
  const range = (channel: number, low: number, high: number) =>
    low + (high - low) * draw(seed, channel)
  const { position } = feeder(`${side} toss`)
  const from: Vec3 = [
    position[0] + range(1, -0.09, 0.09),
    range(2, 0.9, 0.96),
    range(3, 5.03, 5.07),
  ]
  const target = aim ?? landing(side, seed)
  const up = range(4, -0.4, 1.5)
  // Aim the first bounce. The carpet, the rail and other pieces do the rest.
  const airtime = (up + Math.sqrt(up * up + 2 * g * (from[1] - 0.15))) / g
  const velocity: Vec3 = [(target.x - from[0]) / airtime, up, (target.z - from[2]) / airtime]
  const spin: Vec3 = [range(5, -7, 7), range(6, -8, 8), range(7, -10, 7)]
  const start = turn([0, 1, 0], range(8, -Math.PI, Math.PI))
  const lean = turn([1, 0, 0], range(9, -0.5, 0.5))
  const { rotation } = compose(
    { position: from, rotation: start },
    { position: [0, 0, 0], rotation: lean },
  )
  return { position: from, rotation, velocity, spin }
}
/** Where a throw first meets the carpet. */
function landing(side: Alliance, seed: number) {
  const x = -11.278 + 1.1 + 2.1 * draw(seed, 10)
  return { x: mirror(side, x), z: 4.15 + 0.85 * draw(seed, 11) }
}

/** The people behind both substations. Call `step` before every advance. */
export class HumanPlayers {
  readonly state: PlayerState
  private readonly sides: readonly Alliance[]
  private readonly seed: number
  private readonly cubes: number

  /** Pass the state of another one, copied, to carry on with a copied world. */
  constructor(
    private readonly world: RigidWorld,
    { sides = alliances, seed = 1414, cubes = 2, trays = ['cone', 'cube'] }: Players = {},
    state?: PlayerState,
  ) {
    this.sides = sides
    this.seed = seed
    this.cubes = cubes
    this.state = state ?? {
      sides: sides.map((_, i) => ({
        wanted: -Infinity,
        clear: -Infinity,
        thrown: 0,
        next: world.time + 1.8 + 0.45 * i,
        trays: trays.map((offer) => ({ offer, due: -Infinity })),
      })),
    }
  }
  private of(side: Alliance) {
    return this.state.sides[this.sides.indexOf(side)]
  }

  /** Ask for a cone in the chute. Repeat it while it is still wanted. The player
   *  lets go once `ready` says the intake is in place. */
  cone(side: Alliance, ready: boolean) {
    const s = this.of(side)
    // One at a time. Look again once this cone is in the hand or on the carpet.
    if (!s || s.sliding !== undefined) return
    s.wanted = this.world.time + 0.5
    if (ready) s.clear = this.world.time + 0.1
  }
  /** Throw a cube now, or as soon as the opening is free. */
  toss(side: Alliance, seed: number, aim?: { x: number; z: number }) {
    const s = this.of(side)
    if (!s || s.toss || this.world.waiting(`${side} toss`) !== undefined) return false
    s.toss = { seed, began: Infinity, aim }
    return true
  }
  /** Change what a tray offers, 0 being the inner one. A piece lying there goes
   *  back through the door first, unless a robot has hold of it. */
  offer(side: Alliance, tray: number, kind?: Kind) {
    const s = this.of(side)
    if (s?.trays[tray]) s.trays[tray].offer = kind
  }

  step() {
    this.sides.forEach((side, i) => {
      this.chute(side, this.state.sides[i], i)
      this.thrower(side, this.state.sides[i], i)
      this.state.sides[i].trays.forEach((tray, j) => this.shelf(side, tray, j))
    })
  }

  private chute(side: Alliance, s: Side, i: number) {
    const { world } = this
    const { time } = world
    const id = `${side} chute`
    if (s.sliding !== undefined) {
      const cone = world.get(s.sliding)
      const inside = cone && cone.holder === undefined && cone.position[2] > slideFront - 0.1
      if (!inside) s.sliding = undefined
    }
    const wanted = time <= s.wanted
    if (s.shown === undefined) {
      if (!wanted || s.toss || s.sliding !== undefined) return
      const { position, rotation } = feeder(id)
      world.feed(id, { position: up(position, 0.55), rotation })
      s.shown = time
      s.letGo = undefined
    }
    const { position, rotation } = feeder(id)
    const t = time - s.shown
    if (t < carryIn + world.dt) {
      world.present(id, { position: up(position, 0.55 * (1 - smooth(t / carryIn))), rotation })
      return
    }
    // Nobody is coming for it after all. It goes back the way it came.
    if (time > s.wanted + 1) {
      const back = time - s.wanted - 1
      if (back > carryIn) {
        world.remove(world.waiting(id)!)
        s.shown = undefined
      } else world.present(id, { position: up(position, 0.55 * smooth(back / carryIn)), rotation })
      return
    }
    if (time <= s.clear) s.letGo ??= time + 0.08 + 0.17 * draw(this.seed + i, Math.round(time * 60))
    if (s.letGo === undefined || time < s.letGo) return
    // A light push, never quite the same. The slide is slippery enough to do
    // the rest.
    const push = 0.6 * draw(this.seed + i, Math.round(time * 60) + 1)
    const drift = 0.03 * (2 * draw(this.seed + i, Math.round(time * 60) + 2) - 1)
    s.sliding = world.open(id, { velocity: [drift, -0.574 * push, -0.819 * push] })
    s.shown = s.letGo = undefined
  }

  private thrower(side: Alliance, s: Side, i: number) {
    const { world } = this
    const { time } = world
    if (!s.toss && this.cubes && time >= s.next) {
      const lane = world.pieces.filter(
        ({ kind, holder, position: [x, y, z] }) =>
          kind === 'cube' && holder === undefined && z > laneZ && y < 0.6 && ours(side, x),
      )
      // Nobody throws over a robot that is loading right in front of them.
      const { position: hands } = feeder(`${side} toss`)
      const crowded = world.robots.some(
        ({ chassis }) =>
          Math.abs(chassis.x - hands[0]) < 1.1 && Math.abs(chassis.z - hands[2]) < 1.5,
      )
      if (crowded || lane.length >= this.cubes) s.next = time + 0.35
      else {
        // Of a few throws, pick the one that comes down furthest from the rest.
        const key = this.seed + i * 10000 + s.thrown * 11
        let best = -1,
          seed = key
        for (let k = key; k < key + 5; k++) {
          const to = landing(side, k)
          const room = lane.reduce(
            (d, p) => Math.min(d, Math.hypot(p.position[0] - to.x, p.position[2] - to.z)),
            9,
          )
          if (room > best) {
            best = room
            seed = k
          }
        }
        s.next = time + 5.5 + 1.5 * draw(key, 68)
        s.toss = { seed, began: Infinity }
      }
    }
    if (!s.toss) return
    // One opening for both. A cone on its way has it first.
    if (s.toss.began === Infinity) {
      if (s.shown !== undefined || s.sliding !== undefined) return
      s.toss.began = time
      s.thrown++
    }
    const { position, rotation, velocity, spin } = playerThrow(side, s.toss.seed, s.toss.aim)
    // Wind up along a curve that ends at the pose and speed of the release.
    const left = swing - (time - s.toss.began)
    const id = `${side} toss`
    const u = Math.max(0, Math.min(1, 1 - left / swing))
    const start: Vec3 = [position[0], 1.18, 5.72]
    const h = (a: number, b: number, v: number) => {
      const w = u * u * (3 - 2 * u)
      return a + (b - a) * w + v * swing * (u * u * u - u * u)
    }
    const speed = Math.sqrt(spin[0] ** 2 + spin[1] ** 2 + spin[2] ** 2)
    const axis: Vec3 = [spin[0] / speed, spin[1] / speed, spin[2] / speed]
    const pose: Pose = {
      position: [
        h(start[0], position[0], velocity[0]),
        h(start[1], position[1], velocity[1]),
        h(start[2], position[2], velocity[2]),
      ],
      // Spin up evenly, so it is turning at full speed when it leaves.
      rotation: compose(
        { position: [0, 0, 0], rotation: turn(axis, (-speed * swing * (1 - u) * (1 + u)) / 2) },
        { position: [0, 0, 0], rotation },
      ).rotation,
    }
    if (world.waiting(id) === undefined) {
      world.feed(id, pose)
      return
    }
    if (left > 1e-9) return world.present(id, pose)
    world.open(id, { velocity, spin })
    s.toss = undefined
  }

  private shelf(side: Alliance, tray: Tray, j: number) {
    const { world } = this
    const { time } = world
    const id = (kind: Kind) => `${side} shelf ${j + 1} ${kind}`
    const spot = feeder(id(tray.kind ?? tray.offer ?? 'cone'))
    const at = onTray(spot.position, j)
    // Through the door behind the tray, and down onto it.
    const out = side === 'blue' ? -1 : 1
    const along = (u: number, [x, y, z] = at): Vec3 => [
      x + out * 0.5 * (1 - smooth(u)),
      y + 0.05 * (1 - smooth(2 * u - 1)),
      z,
    ]
    if (tray.kind && tray.since !== undefined) {
      const u = (time - tray.since) / doorTime
      if (u < 1 + 2 * world.dt)
        return world.present(id(tray.kind), { position: along(u), rotation: spot.rotation })
      tray.piece = world.open(id(tray.kind))
      tray.since = undefined
      return
    }
    const piece = tray.piece === undefined ? undefined : world.get(tray.piece)
    if (tray.kind && tray.back !== undefined) {
      const u = (time - tray.back) / doorTime
      if (piece && u < 1)
        return world.present(id(tray.kind), {
          position: along(1 - u, tray.from),
          rotation: piece.rotation,
        })
      if (tray.piece !== undefined) world.remove(tray.piece)
      tray.piece = tray.kind = tray.back = tray.from = undefined
      tray.due = time
      return
    }
    const here = ([x, y, z]: Vec3) =>
      Math.abs(x - at[0]) < 0.42 && Math.abs(y - at[1]) < 0.35 && Math.abs(z - at[2]) < 0.4
    // Wait for hands and other pieces to leave the tray before reaching out.
    const busy = () =>
      world.pieces.some((p) => p.id !== tray.piece && here(p.position)) ||
      world.robots.some((r) => r.spec.rollers.some((w) => here(r.link(w.link).position)))
    if (piece && piece.holder === undefined && here(piece.position)) {
      if (tray.kind === tray.offer || busy()) return
      if (world.take(id(tray.kind!), piece.id)) {
        tray.back = time
        tray.from = piece.position
      }
      return
    }
    if (tray.piece !== undefined) {
      tray.piece = tray.kind = undefined
      tray.due = time + restock
    }
    if (!tray.offer || time < tray.due) return
    if (busy()) {
      tray.due = time + 0.25
      return
    }
    tray.kind = tray.offer
    tray.since = time
    const start = feeder(id(tray.kind))
    world.feed(id(tray.kind), {
      position: along(0, onTray(start.position, j)),
      rotation: start.rotation,
      gate: true,
    })
  }
}
/** Toward the middle of the lane. A robot that stood square to the middle of a
 *  tray would rub on the divider at the inner one and on the rail at the outer. */
export const trayOffset = [0.07, -0.055] as const
const onTray = ([x, y, z]: Vec3, j: number): Vec3 => [x, y, z + (trayOffset[j] ?? 0)]
const slideFront = FIELD_CENTER_Z + slide.front
/** Further up the slide, by metres along it. */
function up([x, y, z]: Vec3, by: number): Vec3 {
  const c = 1 / Math.sqrt(1 + slide.slope ** 2)
  return [x, y + by * slide.slope * c, z + by * c]
}
/** Which half of the field an alliance's substations are in. */
const ours = (side: Alliance, x: number) => (side === 'blue') === x < FIELD_CENTER_X

// Handling -------------------------------------------------------------------

/** What a robot can be asked to do. Rows are named as the operator calls them. */
export type Task = 'stow' | 'single' | 'shelf' | 'ground' | 'high' | 'mid' | 'hybrid'
// Carbon's poses predate the other robots and carry their own names.
const carbonNames: Partial<Record<Task, (kind: Kind) => string>> = {
  single: () => 'chute',
  shelf: (kind) => `shelf ${kind}`,
  ground: (kind) => `floor ${kind}`,
  high: (kind) => `high ${kind}`,
  mid: (kind) => `mid ${kind}`,
  hybrid: (kind) => `low ${kind}`,
}
/** Name of the pose for a task, or undefined if this robot has none. */
export function poseName(spec: RobotSpec, task: Task, kind: Kind) {
  const names =
    task === 'stow' ? [`stow:${kind}`, 'stow'] : [`${task}:${kind}`, carbonNames[task]!(kind)]
  return names.find((name) => spec.poses[name])
}
/** Whether a robot says it can do this with this piece. */
export function handles(spec: RobotSpec, task: Task, kind: Kind) {
  const name = task === 'stow' ? undefined : poseName(spec, task, kind)
  return name !== undefined && !!spec.handles[kind]?.includes(name)
}
/** Wheel program for a piece, or undefined for full output on every shaft. */
export const strokeFor = (spec: RobotSpec, kind: Kind) =>
  spec.rollers.some((r) => r.strokes?.[kind] !== undefined) ? kind : undefined
/** The same for letting a piece go, where that is not just the way in reversed. */
export const strokeOut = (spec: RobotSpec, kind: Kind) => wayOut(spec, strokeFor(spec, kind))
/** Share of full output that lets a piece go: a gentle roll out onto a node, or
 *  the exit speed of a robot that throws. */
export function ejectOutput(spec: RobotSpec, task: Task, kind: Kind) {
  const fastest = Math.max(...spec.rollers.map((r) => r.speed))
  const name = poseName(spec, task, kind)
  return Math.min(1, ((name && spec.shots?.[name]?.speed) || placing) / fastest)
}
const placing = 1.47 // m/s at the tread, the middle of what scores for Carbon

// Scoring --------------------------------------------------------------------

export type Scored = { node: number; piece: number; kind: Kind; time: number }
type Volume = { center: Vec3; half: Vec3 }
const volumes = new Map(
  regions.map(({ id, volume }): [string, Volume] => {
    if (volume.shape.type !== 'box') throw new Error('Nodes are boxes')
    return [id, { center: volume.at!, half: volume.shape.half }]
  }),
)
const centerOfMass = { cone: 0.1034, cube: 0 }
/** Whether a piece is still where it scored, give or take a wobble. */
function within(region: string, { kind, position: p, rotation: [x, y, z, w] }: Resting) {
  const { center, half } = volumes.get(region)!
  const up = centerOfMass[kind as Kind]
  const at = [
    p[0] + 2 * (x * y - w * z) * up,
    p[1] + (1 - 2 * (x * x + z * z)) * up,
    p[2] + 2 * (y * z + w * x) * up,
  ]
  return at.every((v, i) => Math.abs(v - center[i]) < half[i] + 0.02)
}
type Resting = { kind: string; position: Vec3; rotation: Pose['rotation'] }

export type BoardState = (Scored | undefined)[]
/**
 * What counts on one grid. A piece scores once it has settled in a node with no
 * robot on it. It keeps the node through a nudge, and loses it when it leaves or
 * a robot takes it back.
 */
export class Board {
  /** One entry for each of the 27 nodes, numbered as in match.ts. */
  readonly nodes: BoardState
  constructor(
    private readonly world: RigidWorld,
    readonly side: Alliance,
    nodes?: BoardState,
  ) {
    this.nodes = nodes ?? Array<Scored | undefined>(27).fill(undefined)
  }
  /** A piece that counts has left its node, so `update` cannot wait. */
  get strayed() {
    return this.nodes.some((had) => {
      const piece = had && this.world.get(had.piece)
      return !!had && (!piece || !within(nodeRegion(this.side, had.node), piece))
    })
  }
  /** Look again after an advance. Returns what changed. */
  update() {
    const scored: Scored[] = [],
      lost: Scored[] = []
    const { world, side, nodes } = this
    for (const had of nodes) {
      if (!had) continue
      const region = nodeRegion(side, had.node)
      const piece = world.get(had.piece)
      const out =
        !piece ||
        piece.holder !== undefined ||
        !within(region, piece) ||
        // Come to rest leaning on something. Free pieces only: a robot that
        // merely touches one has not taken the points away.
        (piece.asleep &&
          !world.settled(region).includes(had.piece) &&
          !world.touching(had.piece).some((p) => p.type === 'robot'))
      if (!out) continue
      lost.push(had)
      nodes[had.node] = undefined
    }
    for (const piece of world.pieces) {
      if (piece.holder !== undefined || !home(side, piece.position[0])) continue
      if (nodes.some((n) => n?.piece === piece.id)) continue
      const kind = piece.kind as Kind
      for (let node = 0; node < 27; node++) {
        const region = nodeRegion(side, node)
        if (nodes[node] || !within(region, piece)) continue
        if (!world.settled(region).includes(piece.id)) continue
        scored.push((nodes[node] = { node, piece: piece.id, kind, time: world.time }))
        break
      }
    }
    return { scored, lost }
  }
}
/** Scored pieces that a robot's arm could sweep off their nodes from where it is. */
export function standing(
  boards: readonly Board[],
  world: RigidWorld,
  { x, z }: { x: number; z: number },
) {
  const found: number[] = []
  // Out in the field no arm reaches a node.
  if (Math.abs(x - FIELD_CENTER_X) < 4) return found
  for (const { nodes } of boards)
    for (const node of nodes) {
      const at = node && world.get(node.piece)?.position
      if (at && Math.abs(at[0] - x) < 2.2 && Math.abs(at[2] - z) < 1) found.push(node.piece)
    }
  return found
}
/** Pieces beyond the front edge of a grid are the only ones that can score. */
const home = (side: Alliance, x: number) => mirror(side, x) > 1.5
