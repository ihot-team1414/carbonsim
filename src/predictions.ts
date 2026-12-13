import * as T from 'three'
import { otherHalf } from './avoidance'
import { clamp } from './kinematics'
import { horizon, latency, type Estimate } from './perception'
import { terrainHeight } from './terrain'

const colors = { blue: new T.Color(0x6fc8ff), red: new T.Color(0xff837c) }
type Roster = { alliance: keyof typeof colors }[]
const rows = 64,
  across = 4,
  grid = 10

// Distances are in field metres. The trail uses the measured velocity, the
// footprint uses the estimated yaw. A swerve drive can translate sideways.
const material = () =>
  new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    vertexShader: `
    attribute vec4 ink;
    attribute vec3 mark;
    varying vec4 tint;
    varying vec3 v;
    void main() {
      tint = ink;
      v = mark;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
    fragmentShader: `
    varying vec4 tint;
    varying vec3 v;
    float mask(float d, float aa) {
      return 1.0 - smoothstep(-aa, aa, d);
    }
    void main() {
      float alpha;
      float aa = clamp(fwidth(v.x) + fwidth(v.y), 0.004, 0.05) * 0.55;
      if (v.z < 0.0) {
        // Round the corners just inside the predicted bumper footprint.
        vec2 d = abs(v.xy) - vec2(${(otherHalf - 0.09).toFixed(3)});
        float edge = length(max(d, vec2(0.0))) + min(max(d.x,d.y), 0.0) - 0.09;
        alpha = 0.10 * mask(edge, aa) + 0.79 * mask(abs(edge) - 0.016, aa);
      } else {
        float side = abs(v.x);
        float band = 1.0 - smoothstep(0.55, 1.0, side / max(0.01, v.z));
        float dash = max(abs(mod(v.y, 0.32) - 0.16) - 0.10, side - 0.024);
        float arrow = max(abs(side - 0.67 * (v.y - 0.025)) - 0.041, v.y - 0.235);
        float line = min(arrow, max(0.30 - v.y, dash));
        alpha = max(0.20 * band, 0.98 * mask(line, aa));
      }
      gl_FragColor = vec4(tint.rgb, tint.a * alpha);
      #include <colorspace_fragment>
    }`,
  })

// All five projections share a single draw call. Only an estimate and team
// colors cross this boundary, never the replay or the robots' true poses.
export class Predictions {
  private readonly geometry = new T.BufferGeometry()
  private readonly mesh = new T.Mesh(this.geometry, material())
  private readonly positions: T.BufferAttribute
  private readonly ink: T.BufferAttribute
  private readonly mark: T.BufferAttribute
  private last?: Estimate
  private tilts: number[] = []

  constructor(
    scene: T.Scene,
    private teams: Roster,
  ) {
    const size = teams.length * ((rows + 1) * (across + 1) + (grid + 1) ** 2)
    const attribute = (name: string, count: number) => {
      const a = new T.BufferAttribute(new Float32Array(size * count), count)
      this.geometry.setAttribute(name, a.setUsage(T.DynamicDrawUsage))
      return a
    }
    this.positions = attribute('position', 3)
    this.ink = attribute('ink', 4)
    this.mark = attribute('mark', 3)
    this.geometry.setIndex(
      new T.BufferAttribute(
        new Uint16Array(teams.length * (rows * across + grid ** 2) * 6),
        1,
      ).setUsage(T.DynamicDrawUsage),
    )
    this.mesh.name = 'Camera predictions'
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -2
    scene.add(this.mesh)
  }

  roster(teams: Roster) {
    this.teams = teams
    this.last = undefined
  }

  show(estimate: Estimate | undefined, tilts: number[]) {
    this.mesh.visible = !!estimate?.tracks.length
    if (!estimate?.tracks.length) return
    if (estimate === this.last && tilts.every((a, i) => a === this.tilts[i])) return
    this.last = estimate
    this.tilts = tilts
    const indices = this.geometry.index!
    let count = 0,
      n = 0
    const frames = Array.from({ length: rows + 1 }, (_, i) =>
      estimate.predict(estimate.time + (i / rows) * horizon),
    )
    for (const [j, track] of estimate.tracks.entries()) {
      const color = colors[this.teams[track.index].alliance]
      const gain = clamp(1 - 2.3 * (estimate.time - track.seen - latency), 0.3, 1)
      const vertex = (x: number, z: number, u: number, v: number, width: number) => {
        this.positions.setXYZ(n, x, terrainHeight(x, z, tilts) + 0.023, z)
        this.ink.setXYZW(n, color.r, color.g, color.b, gain)
        this.mark.setXYZ(n++, u, v, width)
      }
      function cell(stride: number) {
        const a = n - 1,
          b = a - stride
        indices.setXYZ(count, a, a - 1, b)
        indices.setXYZ(count + 3, b, a - 1, b - 1)
        count += 6
      }
      const end = frames[rows][j]
      const distance = Math.hypot(end.x - track.x, end.z - track.z)
      if (distance > 0.54) {
        let remaining = 0
        for (let i = rows; i >= 0; i--) {
          const r = frames[i][j],
            next = frames[Math.min(rows, i + 1)][j],
            prev = frames[Math.max(0, i - 1)][j]
          remaining += Math.hypot(next.x - r.x, next.z - r.z)
          const angle = Math.atan2(next.z - prev.z, next.x - prev.x)
          const width = r.uncertainty ?? track.uncertainty
          for (let k = 0; k <= across; k++) {
            const offset = ((2 * k) / across - 1) * width
            vertex(
              r.x - Math.sin(angle) * offset,
              r.z + Math.cos(angle) * offset,
              offset,
              remaining,
              width,
            )
            if (i < rows && k) cell(across + 1)
          }
        }
      }
      const c = Math.cos(end.yaw),
        s = Math.sin(end.yaw)
      for (let i = 0; i <= grid; i++) {
        for (let k = 0; k <= grid; k++) {
          const u = (i / grid - 0.5) * 0.98,
            v = (k / grid - 0.5) * 0.98
          vertex(end.x + u * c - v * s, end.z + u * s + v * c, u, v, -1)
          if (i && k) cell(grid + 1)
        }
      }
    }
    this.geometry.setDrawRange(0, count)
    for (const a of [this.positions, this.ink, this.mark, indices]) a.needsUpdate = true
  }
}
