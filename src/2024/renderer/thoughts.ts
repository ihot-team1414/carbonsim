import * as T from 'three'
import { defaultLimits } from '../../../shared/physics'
import { DriveRibbon } from '../../../shared/view/trails'
import type { Track } from '../../../shared/sim'
import { FieldInk as Paths, sweep as forecast } from '../../../shared/view/predictions'
import { robot2024 as cad } from '../calibration'
import { BOUNDS, NOTE_HEIGHT, NOTE_RADIUS, type Alliance } from '../field'
import type { Frame } from '../replay'

const { hypot, sin } = Math
const field = { ...cad, bounds: BOUNDS }
export const sweep = (track: Track, now: number) => forecast(track, now, field)

// Color the selected target and its distance by the recorded decision.
// An alternative is never presented as a second instruction.
export function actionTone(action: string) {
  if (
    /^(Break contact|Dodge defender|Back off|Replan|Yield|Give |Release pin|Clear protected|Escape|Disengage)/.test(
      action,
    )
  )
    return 'recover'
  if (
    /^(Cut off pass|Guard|Block|Mark|Challenge|Screen|Disrupt|Pin |Watch Source|Cover |Seal )|defense/.test(
      action,
    )
  )
    return 'defend'
  if (
    /^(Collect|Load|Steal|Search|Read incoming|Meet incoming|Cut off delivery|Watch passing)/.test(
      action,
    )
  )
    return 'collect'
  if (
    /^(Shoot|Line up · (amp|speaker)|Find a cleaner|Latch|Park|Stage for amplification|Ready · Amplify)/.test(
      action,
    )
  )
    return 'score'
  return 'drive'
}

export function thoughts(g: Frame) {
  if (g.liveDrive || g.match.phase === 'done') return []
  const options = [...g.insight.options].sort((a, b) => Number(b.chosen) - Number(a.chosen))
  const tone = actionTone(g.insight.action)
  const marks = options.map((p) => ({
    ...p,
    kind: p.chosen ? 'chosen' : 'option',
    tone: p.chosen
      ? tone
      : p.label.startsWith('Then ')
        ? 'score'
        : p.label.startsWith('Next ·')
          ? 'collect'
          : 'alternative',
  }))
  // The selected object can be beyond the intended drive endpoint (a pass,
  // for example). Measure the actual remaining route, not the sight line.
  let distance = 0
  for (let i = 1; i < g.path.length; i++) {
    const a = i === 1 ? g.robot : g.path[i - 1],
      b = g.path[i]
    distance += hypot(b.x - a.x, b.z - a.z)
  }
  const action = options.some((o) => o.label === g.insight.action) ? '' : g.insight.action
  const remaining = distance >= 0.4 ? distance.toFixed(1) + ' m planned' : ''
  const label = [action, remaining].filter(Boolean).join(' · ')
  if (label)
    marks.splice(options[0]?.chosen ? 1 : 0, 0, {
      x: g.robot.x,
      z: g.robot.z,
      chosen: false,
      label,
      kind: 'action',
      tone,
    })
  for (const p of g.landings) {
    const label = 'Landing · ' + Math.max(0, p.at - g.time).toFixed(1) + ' s'
    const close = marks.find((m) => m.kind !== 'action' && hypot(m.x - p.x, m.z - p.z) < 0.32)
    if (close) {
      if (close.label === 'Landing') Object.assign(close, { label, x: p.x, z: p.z })
    } else marks.push({ ...p, kind: 'option', tone: 'collect', label, chosen: false })
  }
  return marks
}

// Follow the top of the orange tube with a bright rim and let the light
// spill down onto the carpet. Keep the open center dark. Instance at the
// delivered camera positions, including when the real Note has moved on.
function noteGlow() {
  const r = NOTE_RADIUS,
    h = NOTE_HEIGHT
  const profile = [
    [0, 0.009, 0],
    [r - h, 0.03, 0.24],
    [r - h * 0.76, h, 0.62],
    [r - h * 0.5, h + 0.003, 1],
    [r - h * 0.22, h, 0.72],
    [r, 0.035, 0.55],
    [r + 0.045, 0.012, 0.29],
    [r + 0.13, 0.01, 0.09],
    [r + 0.25, 0.009, 0],
  ]
  const geometry = new T.LatheGeometry(
    profile.map(([x, y]) => new T.Vector2(x, y)),
    48,
  )
  const color = new T.BufferAttribute(new Float32Array(geometry.attributes.position.count * 4), 4)
  for (let i = 0; i < color.count; i++) {
    const strength = profile[i % profile.length][2]
    color.setXYZW(i, 1, 0.27 + 0.49 * strength, 0.04 + 0.34 * strength, strength)
  }
  geometry.setAttribute('color', color)
  const mesh = new T.InstancedMesh(
    geometry,
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: T.AdditiveBlending,
      toneMapped: false,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
    }),
    128,
  )
  mesh.name = 'Camera Note glow'
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  return mesh
}

export class FieldInk {
  private glow = noteGlow()
  private paths: Paths
  private drive: DriveRibbon
  constructor(scene: T.Scene) {
    this.paths = new Paths(scene, field)
    this.drive = new DriveRibbon(scene, defaultLimits.maxSpeed)
    this.drive.mesh.name = 'Planned drive'
    scene.add(this.glow)
  }
  show(
    g: Frame,
    layers: { drive: boolean; predictions: boolean; decisions: boolean },
    roster: { alliance: Alliance }[],
    marks: ReturnType<typeof thoughts>,
  ) {
    this.glow.count = 0
    if (layers.decisions && !g.liveDrive && g.match.phase !== 'done') {
      const matrix = new T.Matrix4()
      for (const p of g.sightings)
        this.glow.setMatrixAt(this.glow.count++, matrix.makeTranslation(p.x, 0, p.z))
      this.glow.instanceMatrix.needsUpdate = true
      this.glow.material.opacity = 0.89 + 0.1 * sin(g.time * 3.6)
    }
    const active = g.match.phase !== 'done'
    this.paths.show({
      roster,
      marks,
      estimate: active && layers.predictions && g.traffic ? g.estimate : undefined,
    })
    // Skip the pose at the last decision. Only the current pose and
    // remaining waypoints belong to this frame's forward plan.
    if (active && layers.drive && !g.liveDrive && g.path.length > 1) {
      const { x, z, vx, vz } = g.robot
      this.drive.plan(
        { x, z, speed: hypot(vx, vz) },
        g.path.slice(1),
        defaultLimits.acceleration,
        g.requestedSpeed,
      )
    } else {
      this.drive.reset()
      this.drive.show(false)
    }
  }
}
