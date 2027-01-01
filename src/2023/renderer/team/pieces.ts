// Draws every piece where the engine has it. A piece in a hand is squeezed by
// the wheels and plates that touch it, worked out from the poses alone, so a
// replay shows the same dents as the match did.
import * as T from 'three'
import type { RobotSpec } from '../../../../shared/robot'
import { dents, type Dent } from '../../../../shared/physics/rigid/dents'
import { Mechanism } from '../../../../shared/physics/rigid/mechanism'
import { relative, turnBetween, type Pose } from '../../../../shared/physics/rigid/math'
import { pieces as specs } from '../../pieces/pieces'
import { designOf } from '../../team/alignment'
import { terrainPose } from '../../terrain'
import type { Frame, FramePiece, Robot } from '../../team/game'
import { gamePiece } from '../gamePiece'

type Kind = FramePiece['piece']
const half = 0.121 // from a cube's middle to the base its model stands on

/** How a robot sits. Recordings from before robots could tip do not say, and
 *  they always stood on the ground below them. */
export function leanOf(b: Robot, tilts?: number[]) {
  const { y: height, pitch = 0, roll = 0 } = b
  return height === undefined ? terrainPose(b.x, b.z, b.yaw, tilts) : { height, pitch, roll }
}

const mechanisms = new WeakMap<RobotSpec, Mechanism>()
/** World pose of every link of a robot, as the engine had them. */
export function linksOf(b: Robot, tilts?: number[]) {
  const spec = designOf(b.design)
  let mechanism = mechanisms.get(spec)
  if (!mechanism) mechanisms.set(spec, (mechanism = new Mechanism(spec)))
  const { height, pitch, roll } = leanOf(b, tilts)
  const poses = mechanism.solve({ x: b.x, z: b.z, yaw: b.yaw, y: height, pitch, roll }, b.joints)
  const links: Record<string, Pose> = {}
  mechanism.links.forEach((id, i) => (links[id] = poses[i]))
  return { spec, links }
}
export type Links = ReturnType<typeof linksOf>

const toMatrix = ({ position, rotation }: Pose, out = new T.Matrix4()) =>
  out.compose(new T.Vector3(...position), new T.Quaternion(...rotation), new T.Vector3(1, 1, 1))

// Vertices that share a spot, so that a seam in the texture stays smooth.
const seams = new WeakMap<T.BufferGeometry, number[][]>()
function seamsOf(geometry: T.BufferGeometry) {
  let found = seams.get(geometry)
  if (found) return found
  const { position } = geometry.attributes
  const spots = new Map<string, number[]>()
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)]
      .map((v) => Math.round(v * 1e5))
      .join()
    const spot = spots.get(key)
    if (spot) spot.push(i)
    else spots.set(key, [i])
  }
  found = [...spots.values()].filter((s) => s.length > 1)
  seams.set(geometry, found)
  return found
}

/** Push the skin out of whatever presses into it. */
export function squeeze(rest: T.BufferGeometry, out: T.BufferGeometry, found: readonly Dent[]) {
  const from = rest.attributes.position.array as Float32Array
  const to = out.attributes.position.array as Float32Array
  to.set(from)
  for (const { at, normal, depth, axis, radius } of found) {
    if (depth < 0.001) continue
    const n = new T.Vector3(...normal)
    if (axis && radius) {
      const along = new T.Vector3(...axis)
      n.addScaledVector(along, -n.dot(along)).normalize()
      // A little wider than the tread, so the drawn one never pokes through.
      const r = radius + 0.0015
      const hub = new T.Vector3(...at).addScaledVector(n, radius)
      const wide = 0.032
      for (let i = 0; i < to.length; i += 3) {
        const x = to[i] - hub.x,
          y = to[i + 1] - hub.y,
          z = to[i + 2] - hub.z
        const across = Math.abs(x * along.x + y * along.y + z * along.z)
        if (across > wide + 0.014) continue
        const up = x * n.x + y * n.y + z * n.z
        const chord = r * r - (x * x + y * y + z * z - across * across - up * up)
        if (chord <= 0) continue
        const push = up + Math.sqrt(chord)
        if (push <= 0 || push > 2 * depth + 0.02) continue
        const share = 1 - T.MathUtils.smoothstep(across, wide, wide + 0.014)
        to[i] -= n.x * push * share
        to[i + 1] -= n.y * push * share
        to[i + 2] -= n.z * push * share
      }
    } else if (depth > 0.003 && depth < 0.05) {
      for (let i = 0; i < to.length; i += 3) {
        const x = to[i] - at[0],
          y = to[i + 1] - at[1],
          z = to[i + 2] - at[2]
        const push = x * n.x + y * n.y + z * n.z
        if (push <= 0 || push > depth + 0.004) continue
        const aside = Math.sqrt(Math.max(0, x * x + y * y + z * z - push * push))
        const share = 1 - T.MathUtils.smoothstep(aside, 0.02, 0.07)
        to[i] -= n.x * push * share
        to[i + 1] -= n.y * push * share
        to[i + 2] -= n.z * push * share
      }
    }
  }
  out.attributes.position.needsUpdate = true
  out.computeVertexNormals()
  const { normal } = out.attributes
  const sum = new T.Vector3(),
    one = new T.Vector3()
  for (const spot of seamsOf(rest)) {
    sum.set(0, 0, 0)
    for (const i of spot) sum.add(one.fromBufferAttribute(normal, i))
    sum.normalize()
    for (const i of spot) normal.setXYZ(i, sum.x, sum.y, sum.z)
  }
  normal.needsUpdate = true
}

type Shown = {
  kind: Kind
  group: T.Group
  skin: T.Mesh
  rest: T.BufferGeometry
  /** This piece's own copy of the skin, once something has dented it. */
  own?: T.BufferGeometry
  /** Where the hand had it when the dents were last worked out. */
  seen?: { robot: number; design: string; pose: Pose; joints: number[] }
}
const near = 0.62 // m from a wheel to the origin of a piece it could touch

export class MatchPieces {
  private shown = new Map<number, Shown>()
  private spare: Record<Kind, Shown[]> = { cone: [], cube: [] }
  private readonly stock: Record<Kind, T.Group>
  constructor(private readonly scene: T.Scene) {
    this.stock = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
    this.stock.cone.userData.compress(0)
    this.stock.cube.userData.grip(0, 0)
    this.stock.cone.visible = this.stock.cube.visible = false
  }
  private take(kind: Kind): Shown {
    const spare = this.spare[kind].pop()
    if (spare) return spare
    const group = this.stock[kind].clone()
    this.scene.add(group)
    const skin = (kind === 'cone' ? group.children[0] : group.children[0].children[0]) as T.Mesh
    return { kind, group, skin, rest: skin.geometry }
  }
  hide() {
    for (const [id, piece] of this.shown) this.drop(id, piece)
  }
  private drop(id: number, piece: Shown) {
    piece.group.visible = false
    this.smooth(piece)
    this.spare[piece.kind].push(piece)
    this.shown.delete(id)
  }

  /**
   * `robots` are the links as measured. `drawn` gives the matrix that carries a
   * piece along where the scene leans, flexes or predicts a robot.
   */
  show(
    frame: { pieces: readonly FramePiece[]; robots: readonly Pick<Robot, 'joints'>[] },
    robots: readonly Links[],
    drawn: (robot: number) => T.Matrix4,
  ) {
    const present = new Set<number>()
    const at = new T.Matrix4(),
      turn = new T.Quaternion(),
      unit = new T.Vector3()
    for (const p of frame.pieces) {
      present.add(p.id)
      let shown = this.shown.get(p.id)
      // A new match counts its pieces from one again.
      if (shown && shown.kind !== p.piece) {
        this.drop(p.id, shown)
        shown = undefined
      }
      if (!shown) this.shown.set(p.id, (shown = this.take(p.piece)))
      const { group } = shown
      group.visible = true
      toMatrix({ position: p.at, rotation: p.turn }, at)
      if (p.by !== undefined) at.premultiply(drawn(p.by))
      at.decompose(group.position, turn, unit)
      if (p.piece === 'cone') group.quaternion.copy(turn)
      else {
        // The model stands on its base and turns about its middle.
        group.quaternion.identity()
        group.position.y -= half
        group.children[0].quaternion.copy(turn)
      }
      this.press(shown, p, robots, frame.robots)
    }
    for (const [id, piece] of this.shown) if (!present.has(id)) this.drop(id, piece)
  }

  private press(
    shown: Shown,
    p: FramePiece,
    robots: readonly Links[],
    bots: readonly Pick<Robot, 'joints'>[],
  ) {
    const pose: Pose = { position: p.at, rotation: p.turn }
    let best = -1,
      least = near
    robots.forEach(({ spec, links }, i) => {
      if (p.by !== undefined && p.by !== i) return
      for (const { link, at } of spec.rollers) {
        const [x, y, z] = links[link].position
        const reach = Math.hypot(...at)
        const d = Math.hypot(x - p.at[0], y - p.at[1], z - p.at[2]) - reach
        if (d < least) {
          least = d
          best = i
        }
      }
    })
    if (best < 0) return this.smooth(shown)
    const { spec, links } = robots[best]
    const hand = links[spec.rollers[0].link]
    const now = relative(hand, pose)
    const { seen } = shown
    const { joints } = bots[best]
    // A grip keeps its shape. Only work it out again when something slipped.
    if (
      seen?.robot === best &&
      seen.design === spec.id &&
      Math.hypot(...now.position.map((v, k) => v - seen.pose.position[k])) < 0.0015 &&
      Math.hypot(...turnBetween(seen.pose.rotation, now.rotation)) < 0.012 &&
      spec.rollers.every((r) => r.link === spec.rollers[0].link)
    )
      return
    shown.seen = { robot: best, design: spec.id, pose: now, joints }
    const found = dents(specs[p.piece], pose, spec, links).filter((d) => d.depth > 0.001)
    if (!found.length) {
      this.plain(shown)
      return
    }
    if (!shown.own) {
      const own = (shown.own = new T.BufferGeometry())
      const { rest } = shown
      own.setIndex(rest.index)
      for (const [name, attribute] of Object.entries(rest.attributes))
        own.setAttribute(
          name,
          name === 'position' || name === 'normal' ? attribute.clone() : attribute,
        )
      own.groups = rest.groups
      own.boundingSphere = new T.Sphere(new T.Vector3(0, 0.1, 0), 0.4)
    }
    squeeze(shown.rest, shown.own, found)
    shown.skin.geometry = shown.own
  }
  private plain(shown: Shown) {
    shown.skin.geometry = shown.rest
  }
  private smooth(shown: Shown) {
    shown.seen = undefined
    this.plain(shown)
  }
}

/** Carries a pose from the measured base of a robot to the drawn one. */
export function carried(measured: Pose, drawn: T.Matrix4) {
  return toMatrix(measured).invert().premultiply(drawn)
}
