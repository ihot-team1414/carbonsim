// Checks a robot's named poses against the real field. Used by the pose finder
// and the tests, never during a match.
import { Matrix4, Quaternion, Vector3 } from 'three'
import {
  drivenJoints,
  mounted,
  solveLinks,
  type LinkCollider,
  type LinkPose,
  type RobotSpec,
  type Vec3,
} from '../../../shared/robot'
import { FIELD_CENTER_Z, GRID, LOW_X } from '../fieldLayout'
import { BUMPER, RAD, type Piece } from '../kinematics'
import { shelfReach, type Task } from '../team/alignment'

const { abs, cos, sin, hypot, min, max } = Math

/** Chassis centre to a piece on the carpet before any standoff. */
export const groundReach = 0.85
/** Where the chassis stands in these poses: a few centimetres short of the grid, and
 *  half a metre from the wall of the single substation. */
export const stops = { grid: GRID - BUMPER - 0.04, chute: { x: LOW_X, z: FIELD_CENTER_Z + 3.15 } }
/** Chassis centre to the front edge of the grid, with the robot docked. */
const grid = GRID - stops.grid
/** Chassis centre to the front of the tray, with the robot at the shelf. */
const tray = shelfReach - 0.117
const shelfTop = 0.9477
/** Base of a cone in the chute's mouth, and how steeply its point looks down. */
const chuteY = 0.73804,
  chuteZ = 5.19031,
  CHUTE_PITCH = 35

type Goal = {
  /** Where the piece's own origin ends up, in the plane of the arm. */
  x: number
  y: number
  /** Height the piece has to clear on the way in. */
  over: number
  /** How far either side of `x` still lands. */
  slack?: number
  /** Direction of a cone's tip. Upright unless it lies in the chute. */
  tip?: Vec3
}
type Goals = Partial<Record<Exclude<Task, 'stow'>, Goal>>

// Posts and shelves from the field STEP file. A cone goes onto its post along
// its own axis, and a cube goes over the lip of its shelf.
export const goals: Record<Piece, Goals> = {
  cone: {
    high: { x: grid + 1.009, y: 1.1703, over: 1.1703 },
    mid: { x: grid + 0.577, y: 0.8655, over: 0.8655 },
    hybrid: { x: grid + 0.205, y: 0.004, over: 0.004 },
    shelf: { x: shelfReach, y: shelfTop, over: shelfTop },
    single: {
      x: chuteZ - stops.chute.z,
      y: chuteY,
      over: 0,
      tip: [-cos(CHUTE_PITCH * RAD), -sin(CHUTE_PITCH * RAD), 0],
    },
    ground: { x: groundReach, y: 0, over: 0 },
  },
  cube: {
    high: { x: grid + 1.025, y: 0.8263, over: 0.9033, slack: 0.095 },
    mid: { x: grid + 0.58, y: 0.5223, over: 0.5992, slack: 0.095 },
    hybrid: { x: grid + 0.154, y: 0.004, over: 0.004 },
    shelf: { x: shelfReach, y: shelfTop, over: shelfTop },
    ground: { x: groundReach, y: 0, over: 0 },
  },
}
/** Every pose a robot could have. The last two carry a piece between stops. */
export const tasks = (piece: Piece) => [...Object.keys(goals[piece]), 'stow'] as Task[]

/** Corners and middle of each piece, in the plane of the arm. */
const outline: Record<Piece, { corners: [number, number][]; round: number; middle: number }> = {
  cone: {
    corners: [
      [-0.106, 0],
      [0.106, 0],
      [-0.106, 0.023],
      [0.106, 0.023],
      [-0.023, 0.3255],
      [0.023, 0.3255],
    ],
    round: 0,
    middle: 0.11,
  },
  cube: {
    corners: [
      [-0.082, -0.082],
      [0.082, -0.082],
      [-0.082, 0.082],
      [0.082, 0.082],
    ],
    round: 0.039,
    middle: 0,
  },
}

/** Link poses with the robot facing its target, or with its back to it. */
function linked(spec: RobotSpec, q: readonly number[], name: string, standoff: number) {
  const links = solveLinks(spec, q)
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI)
  for (const pose of links.values()) {
    if (spec.rear?.includes(name)) {
      pose.position.applyQuaternion(turn)
      pose.rotation.premultiply(turn)
    }
    pose.position.x -= standoff
  }
  return links
}

/** How far a seated piece is from its goal, metres, and how far it leans. */
export function report(
  spec: RobotSpec,
  q: readonly number[],
  task: Task,
  piece: Piece,
  standoff = spec.standoff?.[`${task}:${piece}`] ?? 0,
) {
  const pocket = spec.pockets.find((p) => p.piece === piece)
  if (!pocket) throw new Error(`${spec.id} cannot hold a ${piece}`)
  const pose = mounted(linked(spec, q, `${task}:${piece}`, standoff), pocket)
  const { corners, round, middle } = outline[piece]
  const place = (x: number, y: number) =>
    new Vector3(x, y, 0).applyQuaternion(pose.rotation).add(pose.position)
  // An intake that grips across the robot turns the outline out of the plane.
  const spots = corners.flatMap(([x, y]) => [
    place(x, y),
    new Vector3(0, y, x).applyQuaternion(pose.rotation).add(pose.position),
  ])
  const lowest = min(...spots.map((p) => p.y)) - round
  const up = new Vector3(0, 1, 0).applyQuaternion(pose.rotation)
  const side = abs(pose.position.z)
  if (task === 'stow') {
    const front = max(...spots.map((p) => abs(p.x))) + round
    const out = max(0, front - spec.half - 0.3) + max(0, 0.03 - lowest)
    return { miss: out, tilt: 0, x: front, y: pose.position.y }
  }
  const goal = goals[piece][task as keyof Goals]
  if (!goal) throw new Error(`Nothing to do for ${task}:${piece}`)
  const seen = { x: pose.position.x, y: pose.position.y }
  const rest = new Vector3(...(goal.tip ?? [0, 1, 0]))
  const angle = Math.atan2(up.y, up.x)
  const quarter = Math.PI / 2
  // Every face of a cube is alike, so a quarter turn does not count as a lean.
  const tilt =
    piece === 'cone' ? up.angleTo(rest) : abs(angle - Math.round(angle / quarter) * quarter)
  if (task === 'shelf' || task === 'ground' || task === 'single') {
    // The wheels draw a waiting piece in, so its middle may move a little.
    const from = new Vector3(goal.x, goal.y, 0).addScaledVector(rest, middle)
    if (piece === 'cube') from.y += 0.121
    const to = pose.position.clone().addScaledVector(up, middle)
    // The chassis can stop anywhere short of a piece on the carpet.
    const across = max(0, abs(to.x - from.x) - (task === 'ground' ? 0.12 : 0.03))
    const lift = max(0, to.y - from.y - 0.17, from.y - to.y - 0.05)
    return { miss: hypot(across, lift, side) + max(0, goal.over - lowest), tilt, ...seen }
  }
  if (piece === 'cone' && task !== 'hybrid') {
    // Follow the cone's axis out of its open base. The post has to be on it.
    const post = new Vector3(goal.x, goal.y, 0).sub(pose.position)
    const along = -post.dot(up)
    const off = post.addScaledVector(up, along).length()
    return {
      miss: hypot(max(0, off - 0.015), max(0, 0.012 - along, along - 0.12)),
      tilt,
      ...seen,
    }
  }
  // The wheels push a piece straight out. Anywhere along that line will do.
  const out = exit(spec, pocket.link, piece, linked(spec, q, `${task}:${piece}`, standoff))
  const slack = goal.slack ?? 0.09
  let miss = Infinity
  for (let push = 0; push <= 0.24; push += 0.03) {
    const drop = lowest + push * out.y - goal.over
    const across = max(0, abs(pose.position.x + push * out.x - goal.x) - slack)
    miss = min(miss, hypot(across, max(0, 0.015 - drop, drop - 0.18), side))
  }
  return { miss, tilt, ...seen }
}

/** Which way the wheels send a piece when they reverse, in the robot frame. */
function exit(spec: RobotSpec, link: string, piece: Piece, links: Map<string, LinkPose>) {
  const pocket = spec.pockets.find((p) => p.piece === piece && p.link === link)!
  const wheels = spec.rollers.filter((r) => (r.strokes?.[piece] ?? 1) !== 0)
  const middle = new Vector3()
  for (const r of wheels) middle.add(mounted(links, r).position)
  return mounted(links, pocket).position.sub(middle.divideScalar(wheels.length)).setZ(0).normalize()
}

/**
 * Fly a thrown cube to its shelf or the carpet. Returns how far outside the
 * target it comes down, metres, or how much too low it crosses the edge.
 */
export function lob(spec: RobotSpec, name: string) {
  const [task, piece] = name.split(':') as [keyof Goals, Piece]
  const shot = spec.shots![name]
  const pocket = spec.pockets.find((p) => p.piece === piece)!
  const links = linked(spec, spec.poses[name], name, spec.standoff?.[name] ?? 0)
  const { position: p } = mounted(links, pocket)
  const v = new Vector3(...shot.direction)
    .applyQuaternion(links.get(pocket.link)!.rotation)
    .multiplyScalar(shot.speed)
  const { x, y, over, slack = 0.15 } = goals[piece][task]!
  const edge = task === 'hybrid' ? spec.half : x - slack - 0.121 - 0.121
  const dt = 0.002
  let low = 0
  for (let t = 0; t < 2; t += dt) {
    v.y -= 9.81 * dt
    p.addScaledVector(v, dt)
    const crossing = p.x > edge && p.x < edge + 0.05
    if (crossing) low = max(low, (task === 'hybrid' ? 0.17 : over) + 0.118 - p.y)
    if (v.y < 0 && p.y <= y + 0.121) break
  }
  return max(low, abs(p.x - x) - slack - 0.02)
}

type Solid = { link: string; index: number; at: Vector3; axes: Vector3[]; half: Vec3 }

function solid(link: string, index: number, pose: LinkPose, half: Vec3): Solid {
  const m = new Matrix4().makeRotationFromQuaternion(pose.rotation)
  const axes = [0, 1, 2].map((i) => new Vector3().setFromMatrixColumn(m, i))
  return { link, index, at: pose.position, axes, half }
}
const halves = (c: LinkCollider): Vec3 => {
  const { shape } = c
  if (shape.type === 'box') return shape.half
  if (shape.type === 'ball') return [shape.radius, shape.radius, shape.radius]
  if (shape.type === 'cylinder') return [shape.radius, shape.halfHeight, shape.radius]
  throw new Error('Describe a robot with boxes, balls and cylinders')
}

/** Depth of the shallowest way out of an overlap, or zero when apart. */
function depth(a: Solid, b: Solid) {
  const between = b.at.clone().sub(a.at)
  const axes = [...a.axes, ...b.axes]
  for (const u of a.axes) for (const v of b.axes) axes.push(new Vector3().crossVectors(u, v))
  let least = Infinity
  for (const axis of axes) {
    if (axis.lengthSq() < 1e-6) continue
    axis.normalize()
    let reach = -abs(between.dot(axis))
    for (const s of [a, b]) s.axes.forEach((u, i) => (reach += s.half[i] * abs(u.dot(axis))))
    if (reach <= 0) return 0
    least = min(least, reach)
  }
  return least
}

const upright = new Quaternion()
const block = (link: string, from: Vec3, to: Vec3) =>
  solid(
    link,
    0,
    {
      position: new Vector3(...from.map((v, i) => (v + to[i]) / 2)),
      rotation: upright,
    },
    from.map((v, i) => (to[i] - v) / 2) as unknown as Vec3,
  )

/** What the mechanism has to stay out of while it works, in the robot frame. */
function surroundings(task: Task, piece: Piece) {
  const field = [block('carpet', [-2, -0.5, -2], [3, 0, 2])]
  if (task === 'shelf')
    field.push(block('shelf', [tray, 0.565, -0.3], [tray + 0.43, shelfTop, 0.3]))
  if (task !== 'high' && task !== 'mid') return field
  if (piece === 'cube')
    return [
      ...field,
      block('mid shelf', [grid + 0.357, 0, -0.23], [grid + 0.797, 0.599, 0.23]),
      block('high shelf', [grid + 0.797, 0, -0.23], [grid + 1.243, 0.903, 0.23]),
    ]
  return [
    ...field,
    block('mid post', [grid + 0.556, 0, -0.021], [grid + 0.598, 0.8655, 0.021]),
    block('high post', [grid + 0.988, 0, -0.021], [grid + 1.03, 1.1703, 0.021]),
    block('guard', [grid + 0.41, 0, -0.32], [grid + 0.9, 0.33, 0.32]),
  ]
}

// A cone as a stack of blocks, and a cube without its soft corners.
const bodies: Record<Piece, { y: number; half: Vec3 }[]> = {
  cone: [
    { y: 0.0115, half: [0.104, 0.0115, 0.104] },
    { y: 0.08, half: [0.058, 0.057, 0.058] },
    { y: 0.19, half: [0.042, 0.053, 0.042] },
    { y: 0.28, half: [0.024, 0.04, 0.024] },
  ],
  cube: [{ y: 0, half: [0.107, 0.107, 0.107] }],
}

const parents = (spec: RobotSpec) =>
  new Map<string, string>(spec.joints.map((j) => [j.id, j.parent ?? 'base']))
/** Parts that touch in the CAD are bolted, geared or nested by design. */
const nested = new WeakMap<RobotSpec, Set<string>>()

/** Deepest overlap of the arm and its piece with the robot or the field. */
export function overlap(
  spec: RobotSpec,
  q: readonly number[],
  task: Task,
  piece?: Piece,
  standoff = spec.standoff?.[`${task}:${piece}`] ?? 0,
) {
  const links = linked(spec, q, `${task}:${piece}`, standoff)
  let joined = nested.get(spec)
  if (!joined) {
    joined = new Set()
    // The CAD pose is every joint at zero, before any follower's offset.
    const cad: RobotSpec = {
      ...spec,
      joints: spec.joints.map((j) =>
        j.follows ? { ...j, follows: { ...j.follows, offset: 0 } } : j,
      ),
    }
    const links = solveLinks(
      cad,
      drivenJoints(spec).map(() => 0),
    )
    const rest = spec.colliders.map((c, i) => solid(c.link, i, mounted(links, c), halves(c)))
    for (const a of rest)
      for (const b of rest)
        if (a.index < b.index && depth(a, b)) joined.add(`${a.index},${b.index}`)
    nested.set(spec, joined)
  }
  const parts = spec.colliders.map((c, i) => solid(c.link, i, mounted(links, c), halves(c)))
  const above = parents(spec)
  let worst = 0
  for (const a of parts)
    for (const b of parts) {
      if (a.index >= b.index || a.link === b.link) continue
      if (joined.has(`${a.index},${b.index}`)) continue
      // A gearbox may turn inside the plates of the link that carries it.
      if (a.link !== 'base' && b.link !== 'base')
        if (above.get(a.link) === b.link || above.get(b.link) === a.link) continue
      worst = max(worst, depth(a, b))
    }
  const pocket = piece && spec.pockets.find((p) => p.piece === piece)
  const seated = (of: Map<string, LinkPose>) => {
    if (!pocket) return []
    const pose = mounted(of, pocket)
    return bodies[piece].map(({ y, half }, i) =>
      solid(
        'piece',
        -1 - i,
        {
          position: new Vector3(0, y, 0).applyQuaternion(pose.rotation).add(pose.position),
          rotation: pose.rotation,
        },
        half,
      ),
    )
  }
  const held = seated(links)
  if (pocket) {
    // A seated piece presses on its own gripper, and only as it does at rest.
    const gripping = new Set([pocket.link, above.get(pocket.link)!])
    for (const [child, parent] of above) if (gripping.has(parent)) gripping.add(child)
    gripping.delete('base')
    const still = linked(
      spec,
      drivenJoints(spec).map(() => 0),
      '',
      0,
    )
    const resting = seated(still)
    held.forEach((s, i) => {
      for (const part of parts) {
        if (part.link === pocket.link) continue
        const c = spec.colliders[part.index]
        if (
          gripping.has(part.link) &&
          depth(resting[i], solid(c.link, part.index, mounted(still, c), halves(c)))
        )
          continue
        worst = max(worst, depth(s, part))
      }
    })
  }
  for (const thing of surroundings(task, piece ?? 'cone')) {
    for (const part of parts) if (part.link !== 'base') worst = max(worst, depth(part, thing))
    // A piece being picked up rests on the carpet or the tray already.
    if (task === 'ground' || task === 'shelf' || thing.link.endsWith('post')) continue
    for (const s of held) worst = max(worst, depth(s, thing))
  }
  return worst
}

/** How far the mechanism reaches past the bumpers, and how tall it stands. */
export function footprint(spec: RobotSpec, q: readonly number[]) {
  const links = solveLinks(spec, q)
  let out = 0,
    top = 0
  for (const [i, c] of spec.colliders.entries()) {
    if (c.link === 'base') continue
    const { at, axes, half } = solid(c.link, i, mounted(links, c), halves(c))
    const span = (k: 'x' | 'y') => axes.reduce((sum, u, j) => sum + half[j] * abs(u[k]), 0)
    out = max(out, abs(at.x) + span('x') - spec.half)
    top = max(top, at.y + span('y'))
  }
  return { out: max(0, out), top }
}

/** Distance from the closest intake wheel to a piece waiting to be collected. */
export function touch(
  spec: RobotSpec,
  q: readonly number[],
  task: Task,
  piece: Piece,
  standoff = spec.standoff?.[`${task}:${piece}`] ?? 0,
) {
  const goal = goals[piece][task as keyof Goals]!
  const links = linked(spec, q, `${task}:${piece}`, standoff)
  const wheels = spec.rollers.map((r) => ({ at: mounted(links, r).position, radius: r.radius }))
  const reached = (x: number) =>
    min(...wheels.map(({ at, radius }) => outside(piece, { ...goal, x }, at) - radius))
  if (task !== 'ground') return reached(goal.x)
  // The driver closes the last few centimetres to a piece on the carpet.
  let closest = Infinity
  for (let shift = -0.12; shift <= 0.121; shift += 0.02)
    closest = min(closest, reached(goal.x + shift))
  return closest
}
function outside(piece: Piece, goal: Goal, p: Vector3) {
  // Work in the piece's own frame, with its axis along Y.
  const tip = new Vector3(...(goal.tip ?? [0, 1, 0]))
  const base = new Vector3(goal.x, goal.y + (piece === 'cube' ? 0.121 : 0), 0)
  const v = p.clone().sub(base).setZ(0)
  const y = v.dot(tip)
  const r = v.addScaledVector(tip, -y).length()
  if (piece === 'cube') return hypot(max(0, abs(y) - 0.082), max(0, r - 0.082)) - 0.039
  const body = (h: number) => 0.0762 - ((h - 0.023) * 0.0534) / 0.3025
  if (y > 0.3255) return hypot(y - 0.3255, max(0, r - 0.0228))
  if (y < 0.023) return hypot(max(0, -y), max(0, r - 0.1063))
  return r - body(y)
}
