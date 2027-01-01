import * as T from 'three'
import type { TrackedRobot } from '../physics/rigid'
import { solveLinks, type RobotSpec } from '../robot'
import { layerShader } from './cloth'
import { chassis, hardware, moduleParts, pads } from './competition/chassis'
import { Fabrication, vector } from './competition/fabrication'
import { finishes } from './competition/hardware'
import { mechanisms } from './competition/mechanisms'
import { roller, rollerSupports, shaftRotation } from './competition/rollers'
import { slides } from './competition/slides'
import type { createFrcMaterials } from './frcMaterials'
import { robotFinish } from './robot'
import { initialJoints, placeLinks } from './robotLinks'
import { bumperCloth } from './traffic'

type Paint = ReturnType<typeof createFrcMaterials>

function fabricate(spec: RobotSpec, paint: Paint) {
  const m = finishes(spec)
  const model = new Fabrication()
  const links = new Map(['base', ...spec.joints.map((j) => j.id)].map((id) => [id, model.frame()]))
  const base = links.get('base')!
  const { wheelRadius: r, modules } = hardware(spec)
  const { cover, railTop } = pads(spec)
  const ceiling = chassis(base, spec, m, railTop)
  const { panels, pinions, casters } = mechanisms(spec, links, m, model)
  slides(spec, links, m)
  rollerSupports(links, spec, m)
  const drive = modules.map(([x, z]) => {
    const yoke = model.frame(),
      wheel = model.frame()
    moduleParts(base, yoke, wheel, m, x, z, r, ceiling)
    return { x, z, r, yoke: yoke.bone, wheel: wheel.bone }
  })
  const rollers = spec.rollers.map((shaft) => {
    const spin = model.frame()
    roller(spin, m, shaft)
    return { shaft, bone: spin.bone, link: links.get(shaft.link)!.bone }
  })
  const { geometry, reach } = model.bake()
  // Include all the decorations mounted to each solved link. Their rotations
  // cannot increase this bound, so a pose need only visit the actual links.
  for (const { x, z, yoke, wheel } of drive)
    reach[0] = Math.max(reach[0], Math.hypot(x, r, z) + Math.max(reach[yoke], reach[wheel]))
  for (const { shaft, link, bone } of rollers)
    reach[link] = Math.max(reach[link], vector(shaft.at).length() + reach[bone])
  for (const { at, link, bone } of casters)
    reach[link] = Math.max(reach[link], vector(at).length() + reach[bone])
  for (const { parent, at, bone } of pinions)
    reach[parent] = Math.max(reach[parent], vector(at).length() + reach[bone])
  const finish = robotFinish(paint.get('aluminum', 0xffffff).clone())
  // Grain is projected in link coordinates. Carry its normal basis through
  // the same skinning rotation as the rail, even on a tilted shooter.
  layerShader(finish, 'competition', (shader) => {
    if (shader.vertexShader.includes('frcAxes'))
      shader.vertexShader = shader.vertexShader.replace(
        '#include <morphtarget_vertex>',
        '#include <morphtarget_vertex>\nfrcAxes *= mat3(link);',
      )
  })
  return {
    geometry,
    finish,
    panels,
    pinions,
    drive,
    casters,
    rollers,
    reach,
    pads: cover,
    users: 0,
  }
}

// Six robots can run the same design with independent mechanisms and prints.
// Keep GPU buffers only until the last instance in this paint library leaves.
const cache = new WeakMap<Paint, WeakMap<RobotSpec, ReturnType<typeof fabricate>>>()

/** A procedural competition model. The second argument to pose is elapsed
 * simulation time since the last visible sample, zero for a redraw or seek. */
export function competitionRobot(
  spec: RobotSpec,
  paint: ReturnType<typeof createFrcMaterials>,
  alliance: 'blue' | 'red',
  number: number,
) {
  let designs = cache.get(paint)
  if (!designs) cache.set(paint, (designs = new WeakMap()))
  let kit = designs.get(spec)
  if (!kit) designs.set(spec, (kit = fabricate(spec, paint)))
  kit.users++
  const { geometry, finish, panels, pinions, drive, casters, rollers, reach, pads } = kit
  const root = new T.Group()
  root.name = `${spec.name} · ${alliance} ${number}`
  const bones = Array.from(reach, () => new T.Bone())
  const links = Array.from(solveLinks(spec, initialJoints(spec)), ([id, pose], i) => {
    const link = bones[i]
    link.name = id
    link.position.copy(pose.position)
    link.quaternion.copy(pose.rotation)
    root.add(link)
    return link
  })
  const modules = drive.map(({ x, z, r, yoke, wheel }, index) => {
    const fork = bones[yoke],
      tread = bones[wheel]
    fork.name = `Swerve ${index + 1}`
    tread.name = `Drive wheel ${index + 1}`
    fork.position.set(x, r, z)
    fork.add(tread)
    links[0].add(fork)
    return { fork, tread, r, last: new T.Vector3() }
  })
  const feet = casters.map(({ bone, link, at, r }, index) => {
    const wheel = bones[bone]
    wheel.name = `Jack wheel ${index + 1}`
    wheel.position.set(...at)
    links[link].add(wheel)
    return { wheel, link: links[link], r, last: new T.Vector3() }
  })
  const shafts = rollers.map(({ shaft, link, bone }) => {
    const spin = bones[bone]
    spin.name = shaft.id
    spin.position.set(...shaft.at)
    spin.quaternion.copy(shaftRotation(shaft))
    bones[link].add(spin)
    return spin
  })
  for (const { bone, parent, driven, at } of pinions) {
    bones[bone].name = links[driven].name + ' pinion'
    bones[bone].position.set(...at)
    links[parent].add(bones[bone])
  }

  const skeleton = new T.Skeleton(
    bones,
    bones.map(() => new T.Matrix4()),
  )
  const machine = new T.SkinnedMesh(geometry, finish)
  machine.name = 'Frame and mechanisms'
  machine.bind(skeleton, new T.Matrix4())
  const limits = new T.Sphere(new T.Vector3(0, 0.42, 0))
  machine.boundingSphere = limits
  machine.castShadow = machine.receiveShadow = true
  machine.layers.enable(1)
  root.add(machine)
  for (const { bone, geometry, surface } of panels) {
    const panel = new T.Mesh(geometry, paint.get(surface))
    panel.name = surface === 'polycarbonate' ? 'Polycarbonate shield' : panel.material.name
    panel.castShadow = !panel.material.transparent
    panel.layers.enable(1)
    panel.receiveShadow = true
    bones[bone].add(panel)
  }
  const cloth = bumperCloth({ team: number, alliance }, () => paint.get('bumper', 0xffffff).clone())
  const bumper = new T.Mesh(pads, cloth)
  bumper.name = 'Bumper'
  bumper.castShadow = bumper.receiveShadow = true
  bumper.layers.enable(1)
  links[0].add(bumper)

  function updateMechanisms() {
    // The 11-tooth input counter-rotates twice for each turn of the 22-tooth
    // output. Use the motion relative to the carrier, including during seeks.
    for (const { bone, parent, driven } of pinions) {
      const q = bones[bone].quaternion
      q.copy(links[driven].quaternion).invert().multiply(links[parent].quaternion)
      q.multiply(q)
    }
    limits.radius = 0
    for (let i = 0; i < links.length; i++)
      limits.radius = Math.max(
        limits.radius,
        links[i].position.distanceTo(limits.center) + reach[i],
      )
  }
  updateMechanisms()
  const previous = new T.Quaternion(),
    inverse = new T.Quaternion()
  const center = new T.Vector3(),
    moved = new T.Vector3()
  let placed = false,
    disposed = false
  function travel(at: T.Vector3, last: T.Vector3, link?: T.Bone) {
    center.copy(at)
    if (link) center.applyQuaternion(link.quaternion).add(link.position)
    center.applyQuaternion(root.quaternion).add(root.position)
    moved.subVectors(center, last).applyQuaternion(inverse)
    last.copy(center)
    return moved
  }

  return {
    root,
    pose(state: TrackedRobot, seconds = 0) {
      placeLinks(root, links, state.links)
      updateMechanisms()
      for (let i = 0; i < shafts.length; i++) {
        if (!seconds || !state.treads[i]) continue
        const r = spec.rollers[i]
        shafts[i].rotateY((r.inward * state.treads[i] * seconds) / r.radius)
      }
      // Compare each module's world positions in the mid-step chassis frame.
      // Reversing a tread can save a half-turn of steering, just like a
      // swerve controller. Signed travel also works when replay runs backward.
      inverse.copy(previous).slerp(root.quaternion, 0.5).invert()
      for (const { fork, tread, r, last } of modules) {
        const { x, z } = travel(fork.position, last)
        const distance = Math.hypot(x, z)
        if (!placed || !seconds || distance < 1e-7) continue
        const angle = -Math.atan2(z, x)
        const reverse = Math.cos(angle - fork.rotation.y) < 0
        fork.rotation.y = angle + (reverse ? Math.PI : 0)
        tread.rotation.z += (reverse ? distance : -distance) / r
      }
      for (const { wheel, link, r, last } of feet) {
        const { x } = travel(wheel.position, last, link)
        if (placed && seconds) wheel.rotation.z -= x / r
      }
      previous.copy(root.quaternion)
      placed = true
    },
    dispose() {
      if (disposed) return
      disposed = true
      root.removeFromParent()
      skeleton.dispose()
      cloth.map?.dispose()
      cloth.dispose()
      if (--kit.users === 0) {
        designs.delete(spec)
        geometry.dispose()
        pads.dispose()
        finish.dispose()
        for (const panel of panels) panel.geometry.dispose()
      }
    },
  }
}
