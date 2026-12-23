// Where a piece goes: on the carpet, in the air, in the hand or in a feeder.
import { cos, sin, turn, type Pose, type Quat, type Vec3 } from '../../shared/physics/rigid'
import { add, compose, identity, multiply } from '../../shared/physics/rigid/math'
import { mounted, solveLinks, type RobotSpec } from '../../shared/robot'
import { openings } from './explain'
import { upright, type Place, type Spot } from './fields'
import type { Piece } from './pieces'
import { reach } from './rest'
import { floorPose, reachOf } from './robots'
import type { Placed, Start } from './sim'

export const lays = { flat: 'Upright', side: 'On its side', over: 'Upside down' } as const
export type Lay = keyof typeof lays
const layTurns: Record<Lay, Quat> = {
  flat: identity,
  side: turn([0, 0, 1], -Math.PI / 2),
  over: turn([1, 0, 0], Math.PI),
}
export const layOf = (lay: Lay, yaw = 0) => multiply(upright(yaw), layTurns[lay])

/** Half the length of a piece along the direction the robot comes from. */
const extent = ({ spec }: Piece) => reach(spec, { rotation: identity }, [1, 0, 0])

const chassis = ({ x, z, yaw }: Start['robot']): Pose => ({
  position: [x, 0, z],
  rotation: upright(yaw),
})

/** A point ahead of the chassis, on the carpet. */
function ahead({ x, z, yaw }: Start['robot'], distance: number, height: number): Vec3 {
  return [x + distance * cos(yaw), height, z + distance * sin(yaw)]
}

/** The seat a robot has for this piece, or the middle of its tightest opening. */
export function inHand(
  robot: RobotSpec,
  base: Start['robot'],
  joints: readonly number[],
  piece: Piece,
): Placed | undefined {
  const links = solveLinks(robot, joints)
  // The last seat is the one farthest in.
  const seat = robot.pockets.findLast((p) => p.piece === piece.id)
  if (seat) {
    const { position, rotation } = mounted(links, seat)
    const at = compose(chassis(base), {
      position: position.toArray(),
      rotation: rotation.toArray() as unknown as Quat,
    })
    return { kind: piece.id, ...at }
  }
  if (!robot.rollers.length) return
  const poses = Object.fromEntries(
    [...links].map(([id, { position, rotation }]): [string, Pose] => [
      id,
      { position: position.toArray(), rotation: rotation.toArray() as unknown as Quat },
    ]),
  )
  const between = openings(robot, poses)[0]?.between
  const rollers = between
    ? robot.rollers.filter((r) => between.includes(r.id))
    : robot.rollers.slice(0, 2)
  let middle: Vec3 = [0, 0, 0]
  for (const roller of rollers)
    middle = add(middle, mounted(links, roller).position.toArray(), 1 / rollers.length)
  return { kind: piece.id, ...compose(chassis(base), { position: middle, rotation: identity }) }
}

/** Distance ahead of the chassis at which its floor pose meets a piece. */
export const landing = (robot: RobotSpec, piece: string) =>
  reachOf(robot, floorPose(robot, piece), piece)

export function startAt(
  place: Place,
  spot: Spot,
  robot: RobotSpec,
  joints: readonly number[],
  piece: Piece,
): Start {
  const base = { x: spot.x, z: spot.z, yaw: spot.yaw }
  const feeder = place.physics.feeders?.find(
    (f) => spot.piece && f.id.startsWith(spot.piece) && f.piece === piece.id,
  )
  let first: Placed | undefined
  if (feeder) first = { kind: piece.id, position: feeder.at, rotation: feeder.rotation ?? identity }
  else if (spot.piece === 'hand') first = inHand(robot, base, joints, piece)
  // Far enough to drive at it, whatever the arm is doing.
  first ??= {
    kind: piece.id,
    position: ahead(
      base,
      Math.max(landing(robot, piece.id), robot.half + extent(piece) + 0.1) + 0.45,
      piece.stand,
    ),
    rotation: layOf('flat', spot.yaw),
  }
  return { robot: base, joints: [...joints], pieces: [first] }
}
