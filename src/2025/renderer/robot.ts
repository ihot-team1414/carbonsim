import * as T from 'three'
import { group, loadAssembly, mesh, physical, shadow } from '../../../shared/view'
import { bumperCloth, bumperWeave } from '../../../shared/view/cloth'
import { arenaProbe } from '../../../shared/view/reflections'
import { ChassisSway } from '../../../shared/view/sway'
import { armPin, cageLean } from '../climb'
import { design, folded, handover, inch } from '../design'
import { LENGTH, WIDTH } from '../field'
import type { Frame } from '../replay'
import { assetURL } from './arena'

const { PI, max, min } = Math
const corners = ['fl', 'fr', 'rl', 'rr'] as const

// The packed mesh is in the robot's y-up frame (x, z, -y) with every joint at
// home. Each body hangs under its own pivot, so a pose is a set of transforms.
export async function createRobot(scene: T.Scene, renderer: T.WebGLRenderer) {
  const root = group(scene)
  root.name = '1414 · Atoll'
  const frame = group(root)
  const anchor = (parent: T.Object3D, x: number, y: number, z: number) => {
    const pivot = group(parent, x, y, z)
    return { pivot, inner: group(pivot, -x, -y, -z) }
  }
  const stage1 = group(frame),
    carriage = group(frame)
  const arm = anchor(carriage, design.planeX, design.elevator.home, -design.pivotY)
  const intake = anchor(frame, design.intakePivot[0], design.intakePivot[1], 0)
  // The front roller arms turn about a hinge on the intake. The drawing holds
  // the intake folded, so the hinge starts where the fold leaves it.
  const [hingeX, hingeZ] = folded(design.intakeHinge, design.intake.home)
  const front = anchor(intake.inner, hingeX, hingeZ, 0)
  // The jaws turn about the rear wheel shafts, which hang straight down here.
  const jaws = [1, -1].map((side) =>
    anchor(
      arm.inner,
      design.planeX + side * design.jawHinge[0],
      handover.at[2],
      -(handover.at[1] + handover.dir[1] * design.jawHinge[1]),
    ),
  )
  const hooks = anchor(frame, design.climberPivot[0], design.climberPivot[1], 0)
  const [pinX, pinZ] = armPin(design.climberStart)
  const head = anchor(hooks.inner, pinX, pinZ, 0)
  const modules = design.wheels.map(([x, y]) => {
    const steer = anchor(frame, x, 0, -y)
    const wheel = anchor(steer.inner, x, 2 * inch, -y)
    return { steer, wheel }
  })
  const bodies: Record<string, T.Object3D> = {
    chassis: frame,
    bumpers: group(frame),
    stage1,
    carriage,
    arm: arm.inner,
    intake: intake.inner,
    climber: hooks.inner,
    climber_head: head.inner,
    ee_front: arm.inner,
    ee_rear: arm.inner,
    jaw_front: jaws[0].inner,
    jaw_rear: jaws[1].inner,
    intake_swing: front.inner,
    roller_A: front.inner,
    roller_K: intake.inner,
    latch_l: head.inner,
    latch_r: head.inner,
  }
  corners.forEach((c, i) => {
    bodies['module_' + c] = modules[i].steer.inner
    bodies['wheel_' + c] = modules[i].wheel.inner
  })
  const spinners: { pivot: T.Group; tool: boolean; sense: number; axis: 'y' | 'z' }[] = []
  const split = new Map<string, T.Group>()

  const data = (window as Window & { assembly?: string }).assembly
  const parts = await loadAssembly(assetURL('robot.bin'), data)
  const cloth = bumperCloth(bumperWeave())
  const finishes = new Map<string, T.Material>()
  const finish = (surface: string) => {
    const known = finishes.get(surface)
    if (known) return known
    const [name, colour, metal, rough, alpha] = surface.split('|')
    let m: T.Material
    if (name === 'bumper') m = cloth
    else {
      const [r, g, b] = colour.split(',').map(Number)
      const clear = Number(alpha) < 0.99
      const s = physical(0xffffff, min(0.85, Number(metal)), Number(rough), {
        transparent: clear,
        opacity: clear ? max(0.3, Number(alpha)) : 1,
        side: clear ? T.DoubleSide : T.FrontSide,
        depthWrite: !clear,
      })
      s.color.setRGB(r, g, b)
      m = s
    }
    m.name = 'Atoll · ' + name
    finishes.set(surface, m)
    return m
  }
  for (const { body, surface, geometry } of parts) {
    const [name, spot] = body.split('#')
    let parent = bodies[name]
    if (!parent) throw new Error('Unknown robot body ' + body)
    if (spot) {
      let inner = split.get(body)
      if (!inner) {
        const [x, y, z] = spot.split('@')[1].split(',').map(Number)
        const a = anchor(parent, x, y, z)
        inner = a.inner
        split.set(body, inner)
        const tool = name.startsWith('ee')
        // The two rollers turn against each other to pull a tube between them.
        const sense = tool ? (name.endsWith('front') ? 1 : -1) : name.endsWith('K') ? 1 : -1
        spinners.push({ pivot: a.pivot, tool, sense, axis: tool ? 'y' : 'z' })
      }
      parent = inner
    }
    const m = mesh(parent, geometry, finish(surface))
    m.name = body.split('@')[0] + ' · ' + surface.split('|')[0]
    if ((m.material as T.Material).transparent) {
      m.castShadow = false
      m.renderOrder = 1
    }
  }
  const shade = shadow(scene, 1.35, 1.3, 0.42)
  arenaProbe(LENGTH / 2, WIDTH / 2, renderer, scene, root, [shade])
  const sway = new ChassisSway()
  let last = 0
  return {
    root,
    bumpers: bodies.bumpers,
    update(g: Frame) {
      const r = g.robots[0],
        a = g.atoll
      const { pitch, roll } = sway.update(g.time, r)
      const grounded = 1 - min(1, a.climb * 6)
      root.position.set(r.x, r.rise, r.z)
      root.rotation.set(roll * grounded, -r.yaw, pitch * grounded - r.pitch, 'YZX')
      cloth.color.set(g.side === 'blue' ? 0x10379a : 0xb01424)
      cloth.sheenColor.set(g.side === 'blue' ? 0x708ddd : 0xff7892)
      shade.position.set(r.x, 0.004, r.z)
      const up = a.elevator - design.elevator.home
      stage1.position.y = up / 2
      carriage.position.y = up
      arm.pivot.rotation.x = a.arm - design.arm.home
      intake.pivot.rotation.z = a.intake - design.intake.home
      front.pivot.rotation.z = a.front
      jaws.forEach(({ pivot }, i) => (pivot.rotation.y = (i ? -1 : 1) * a.jaw))
      hooks.pivot.rotation.z = design.climberStart - a.hooks
      // The head turns with the arms until it holds a Cage, then with the Cage.
      head.pivot.rotation.z = a.climb ? a.hooks - design.climberOut - cageLean(a.hooks) : 0
      modules.forEach(({ steer, wheel }, i) => {
        steer.pivot.rotation.y = -a.modules[i][0]
        wheel.pivot.rotation.z = -a.modules[i][1]
      })
      const dt = max(0, min(0.1, g.time - last))
      last = g.time
      for (const s of spinners) {
        const rate = s.sense * (s.tool ? a.wheels * 60 : a.rollers * 70)
        s.pivot.rotation[s.axis] = (s.pivot.rotation[s.axis] + rate * dt) % (2 * PI)
      }
    },
  }
}
