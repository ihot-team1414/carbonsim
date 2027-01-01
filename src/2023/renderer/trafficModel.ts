import {
  practiceTraffic,
  along,
  sides,
  type Point,
  type XYZ,
  type TrafficKit,
} from '../../../shared/view/traffic'
import { Vector3 } from 'three'
import type { TrackedRobot } from '../../../shared/physics/rigid'
import type { Piece } from '../kinematics'
import { standIns } from '../robots/lineup'
import { fieldMaterial } from './fieldMaterials'
import { CadRobot, seat } from './team/cad'
import { terrainPose } from '../terrain'

type Extension = (x: number, y: number, amount: number) => void
type Teams = Parameters<typeof practiceTraffic>[1]
/** A robot as measured: its chassis, how that stands, and its joints. */
type Measured = Pick<TrackedRobot, 'chassis' | 'joints'>

export function trafficModel(
  scene: Parameters<typeof practiceTraffic>[0],
  teams: Teams,
  articulated = false,
) {
  const extensions: Extension[] = []
  let measured: readonly Measured[] = []
  const level = { height: 0, pitch: 0, roll: 0, tilts: [] }
  /** How the robot at this spot stands. */
  const ground = (x: number, z: number, yaw: number) => {
    const at = measured.find(({ chassis: c }) => c.x === x && c.z === z && c.yaw === yaw)?.chassis
    return at ? { ...level, height: at.y ?? 0, pitch: at.pitch ?? 0, roll: at.roll ?? 0 } : level
  }
  const traffic = practiceTraffic(
    scene,
    teams,
    fieldMaterial,
    (kit) => chargedUp(kit, articulated ? extensions : undefined),
    articulated ? terrainPose : ground,
  )
  // The live match drives these models itself.
  if (articulated) return { ...traffic, extensions, carry: () => undefined, update: undefined }

  let roster = teams
  let cast = standIns(teams.map(({ team }) => Number(team)))
  let frames = 0
  const robots = traffic.group.children.map((robot) => new CadRobot(robot, [...robot.children]))
  return {
    ...traffic,
    extensions,
    update(robotsNow: readonly Measured[]) {
      measured = robotsNow
      // The stand-ins make the first picture. Fetch the CAD behind it.
      if (++frames > 1)
        robots.forEach((robot, i) => {
          robot.show(cast[i], roster[i])
          const { model, spec } = robot
          if (model && spec && measured[i]) robot.pose(measured[i].joints)
        })
      traffic.update(measured.map(({ chassis: { x, z, yaw } }) => ({ x, z, yaw, vx: 0, vz: 0 })))
    },
    roster(next: Teams) {
      traffic.roster(next)
      roster = next
      cast = standIns(next.map(({ team }) => Number(team)))
    },
    /** Seat of a piece this robot is known to hold, in its own frame. */
    carry(slot: number, piece: Piece) {
      const { model, spec } = robots[slot]
      if (!model || !spec) return
      const at = seat(
        spec,
        robots[slot].pose(spec.poses[`stow:${piece}`] ?? spec.poses.stow),
        piece,
      )
      if (!at) return
      if (piece === 'cube') at.position.sub(new Vector3(0, 0.121, 0).applyQuaternion(at.rotation))
      return at
    },
  }
}

function chargedUp(
  {
    joint,
    slot,
    steel,
    graphite,
    rubber,
    trim,
    red,
    axle,
    box,
    link,
    signal,
    camera,
    cable,
    belt,
    pivot,
  }: TrafficKit,
  extensions?: Extension[],
) {
  // A pair of cheek plates carries two roller axles and compliant wheels.
  function intake(wrist: Point, span: number, lower: Point, upper: Point) {
    if (!extensions) return rollers(wrist, span, lower, upper)
    // Replay traffic stays fully batched. In a live match, split off the
    // roller cassette and connect its travel to the stock wrist with rails.
    const head = joint(wrist, () => rollers(wrist, span, lower, upper))
    const rails = joint(wrist, () => {
      for (const s of sides) box(steel, wrist[0] + 0.5, wrist[1], s * span, 1, 0.042, 0.025)
    })
    rails.visible = false
    const center = along(lower, upper, 0.5)
    extensions.push((x, y, amount) => {
      const dx = (x - center[0]) * amount
      const dy = (y - center[1]) * amount
      head.position.set(wrist[0] + dx, wrist[1] + dy, 0)
      rails.scale.x = Math.hypot(dx, dy)
      rails.rotation.z = Math.atan2(dy, dx)
      rails.visible = rails.scale.x > 0.001
    })
  }

  function rollers(wrist: Point, span: number, lower: Point, upper: Point) {
    // A belt from the live wrist shaft drives the bottom roller. The top
    // roller idles. Vary the contact patch with split and full-width tread.
    belt(wrist, lower, span + 0.025, 0.036)
    axle(trim, lower, span + 0.025, 0.036, 0.014)
    axle(trim, upper, span + 0.011, 0.021, 0.01)
    const urethane = [0x589f5a, 0x36ada6, 0xc78330, 0x60ad66, 0xd67833][slot]
    for (const p of [lower, upper]) {
      const wide = p === upper ? slot === 0 || slot === 4 : slot === 1 || slot === 3
      const reach = p === lower ? 0.037 : 0.02
      axle(steel, p, (reach - 0.017) / 2, 0.01, 2 * span + reach + 0.017)
      for (const s of sides) {
        link(graphite, wrist, p, s * span, 0.042, 0.012)
        if (wide) {
          axle(rubber, p, s * span * 0.46, 0.04, span * 0.83)
          axle(trim, p, s * (span - 0.013), 0.028, 0.012)
        } else {
          axle(rubber, p, s * span * 0.69, 0.047, 0.048, urethane)
          axle(rubber, p, s * span * 0.26, 0.045, 0.036)
        }
      }
    }
    pivot(wrist, span)
  }

  if (slot === 0 || slot === 3) {
    // Twin-stage elevator. The second layout rakes the tracks over the nose.
    const raked = slot === 3
    const top: Point = raked ? [0.11, 0.94] : [-0.22, 1.055]
    const foot: Point = [-0.22, 0.17]
    const wrist: Point = raked ? [0.086, 0.5] : [0.04, 0.39]
    const span = raked ? 0.18 : 0.145
    const carriage = along(foot, top, (wrist[1] - foot[1]) / (top[1] - foot[1]))
    const winch = along(foot, top, 0.1)
    const brace: Point = [0.116, 0.17]
    const tie = along(foot, top, 0.32)
    for (const p of [top, winch]) axle(steel, p, 0, 0.011, 0.548)
    axle(graphite, winch, 0.096, 0.037, 0.132)
    cable(
      [0.04, 0.18, -0.074],
      [-0.04, 0.23, -0.17],
      [-0.32, 0.18, -0.19],
      [carriage[0], carriage[1], -0.169],
    )
    for (const s of sides) {
      link(steel, foot, top, s * 0.216, 0.052, 0.026)
      link(graphite, foot, top, s * 0.198, 0.028, 0.011)
      link(steel, [foot[0], 0.216], [top[0], top[1] + 0.046], s * 0.18, 0.04)
      box(trim, 0.116, 0.144, s * 0.263, 0.056, 0.06, 0.074)
      link(graphite, brace, top, s * 0.263, 0.026, 0.018)
      box(trim, ...tie, s * 0.246, 0.036, 0.044, 0.048)
      link(trim, tie, along(brace, top, 0.56), s * 0.263, 0.019, 0.015)
      for (const p of [top, winch]) axle(trim, p, s * 0.24, 0.036, 0.032)
      belt(winch, top, s * 0.245, 0.036)
      box(trim, ...carriage, s * 0.19, 0.082, 0.138, 0.039)
      axle(steel, carriage, s * 0.214, 0.017, 0.045)
      link(steel, carriage, wrist, s * span, 0.049)
    }
    box(steel, top[0], top[1] + 0.046, 0, 0.034, 0.029, 0.42)
    signal(top[0], top[1] + 0.06, -0.126)
    camera(top[0], top[1] + 0.081, 0.092)
    box(graphite, ...carriage, 0, 0.04, 0.068, 0.39)
    intake(wrist, span, [0.292, 0.279], raked ? [0.31, 0.497] : [0.238, 0.463])
  } else {
    // Braced shoulder towers carry a folded elbow, four-bar or sliding boom.
    const shoulder: Point =
      slot === 1 ? [-0.175, 0.51] : slot === 2 ? [-0.205, 0.775] : [-0.207, 0.905]
    const wrist: Point = slot === 1 ? [0.136, 0.443] : slot === 2 ? [0.131, 0.51] : [0.105, 0.415]
    const elbow: Point = [-0.014, 0.972]
    const span = slot === 2 ? 0.185 : 0.133
    const rear: Point = [-0.264, 0.17]
    const front: Point = [0.128, 0.17]
    for (const s of sides) {
      link(steel, rear, shoulder, s * 0.218, 0.05)
      link(steel, front, shoulder, s * 0.218, 0.032)
      link(trim, along(rear, shoulder, 0.24), along(front, shoulder, 0.54), s * 0.218, 0.022, 0.017)
      if (slot === 1) {
        link(graphite, shoulder, elbow, s * 0.178, 0.073)
        link(trim, shoulder, elbow, s * 0.193, 0.015, 0.006)
        link(steel, elbow, wrist, s * span, 0.051)
      } else if (slot === 2) {
        const a: Point = [shoulder[0], shoulder[1] - 0.185]
        const b: Point = [wrist[0], wrist[1] - 0.185]
        link(graphite, a, shoulder, s * 0.204, 0.044)
        link(steel, a, b, s * span, 0.032)
        link(graphite, shoulder, wrist, s * span, 0.053)
        link(trim, b, wrist, s * 0.164, 0.045)
        axle(trim, a, s * 0.197, 0.034, 0.05)
        axle(steel, b, s * 0.177, 0.026, 0.055)
      } else {
        const collar: Point = [0.006, 0.57]
        link(graphite, shoulder, collar, s * span, 0.089, 0.054)
        link(trim, [-0.017, 0.607], collar, s * span, 0.098, 0.063)
        link(steel, collar, wrist, s * span, 0.056, 0.035)
        // Nested actuator and rod parallel to the sliding boom.
        const offset = ([x, y]: Point): Point => [x + 0.05, y + 0.032]
        link(steel, offset(shoulder), offset(collar), s * span, 0.024, 0.021)
        link(graphite, offset(collar), offset(wrist), s * span, 0.013, 0.013)
        for (const p of [shoulder, wrist]) axle(trim, offset(p), s * span, 0.016, 0.036)
      }
    }
    // Geared shoulder, live shaft and a service loop for the moving joint.
    axle(graphite, shoulder, 0.076, 0.037, 0.118)
    const clip: XYZ = [...along(front, shoulder, 0.15), 0.201]
    cable([0.04, 0.18, 0.074], [0.083, 0.228, 0.107], [0.134, 0.207, 0.198], clip, red)
    cable(
      clip,
      [...along(front, shoulder, 0.46), 0.201],
      [...along(front, shoulder, 0.92), 0.21],
      [...shoulder, 0.09],
      red,
    )
    box(graphite, ...clip, 0.032, 0.018, 0.025)
    box(graphite, shoulder[0] - 0.023, shoulder[1] - 0.068, 0, 0.05, 0.029, 0.457)
    signal(shoulder[0] - 0.036, shoulder[1] - 0.054, -0.085)
    camera(shoulder[0] + 0.029, shoulder[1] - 0.07, -0.021)
    pivot(shoulder, 0.225)
    if (slot === 1) {
      pivot(elbow, 0.178)
      for (const p of [shoulder, elbow]) axle(trim, p, 0.146, 0.034, 0.02)
      belt(shoulder, elbow, 0.146, 0.034)
    }
    intake(wrist, span, [0.311, 0.275], [0.298, slot === 2 ? 0.536 : 0.466])
  }
}
