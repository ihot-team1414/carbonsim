import * as T from 'three'
import { blendEstimate, framePeriod, horizon, latency, type Estimate } from '../sim'
const clamp = T.MathUtils.clamp
const colors = { blue: new T.Color(0x68caff), red: new T.Color(0xff7875) }
type Roster = { alliance: keyof typeof colors }[]
const rows = 56,
  cap = 8,
  across = 8,
  stride = across + 1,
  vertices = (rows + cap + 1) * stride

// One continuous translucent shape. Both the soft edge and the pool of
// light at the forecast tip are in field units, including on a tilted deck.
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
    void main() {
      float d = length(vec2(v.x, max(v.y, 0.0)));
      float edge = max(0.035, fwidth(d));
      float cone = 1.0 - smoothstep(0.90 - edge, 1.0 + edge, d);
      float glow = exp(-2.7 * dot(v.xy, v.xy));
      float alpha = cone * (0.11 + 0.22 * v.z) + 0.34 * glow;
      vec3 color = mix(tint.rgb, vec3(1.0), 0.46 * glow);
      gl_FragColor = vec4(color, tint.a * alpha);
      #include <colorspace_fragment>
    }`,
  })

// Only estimates and team colors cross this boundary. The mesh has no
// access to the recording or the simulated robots' true positions.
export class Predictions {
  private readonly geometry = new T.BufferGeometry()
  private readonly mesh = new T.Mesh(this.geometry, material())
  private readonly positions: T.BufferAttribute
  private readonly ink: T.BufferAttribute
  private readonly mark: T.BufferAttribute
  private live?: Estimate

  constructor(
    scene: T.Scene,
    private teams: Roster,
    private terrainHeight: (x: number, z: number, tilts: number[]) => number = () => 0,
    private decisionPeriod = 0.05,
    private blend = blendEstimate,
  ) {
    const size = teams.length * vertices
    const attribute = (name: string, count: number) => {
      const a = new T.BufferAttribute(new Float32Array(size * count), count)
      this.geometry.setAttribute(name, a.setUsage(T.DynamicDrawUsage))
      return a
    }
    this.positions = attribute('position', 3)
    this.ink = attribute('ink', 4)
    this.mark = attribute('mark', 3)
    const indices = []
    for (let i = 0; i < size; i++) {
      if (i % vertices < stride || i % stride === 0) continue
      indices.push(i, i - 1, i - stride, i - stride, i - 1, i - stride - 1)
    }
    this.geometry.setIndex(indices)
    this.mesh.name = 'Camera predictions'
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -2
    scene.add(this.mesh)
  }

  roster(teams: Roster) {
    this.teams = teams
    this.live = undefined
  }

  show(estimate: Estimate | undefined, tilts: number[], live = false) {
    this.mesh.visible = false
    if (!live || !estimate?.tracks.length) this.live = undefined
    if (!estimate?.tracks.length) return
    // Live packets arrive at render cadence. Use simulation time so the
    // filter responds the same way on a 60 Hz and a 120 Hz display.
    if (live) {
      if (this.live) {
        const dt = estimate.time - this.live.time
        if (dt >= 0 && dt < 0.25)
          estimate = this.blend(this.live, estimate, estimate.time, 1 - Math.exp(-dt / 0.09))
      }
      this.live = estimate
    }
    const tips = estimate.predict(estimate.time + horizon)
    let n = 0
    for (const [j, track] of estimate.tracks.entries()) {
      const tip = tips[j]
      const dx = tip.x - track.x,
        dz = tip.z - track.z
      const length = Math.hypot(dx, dz)
      // Fade low-speed noise out before it can swing a cone in place.
      const movement = T.MathUtils.smoothstep(length, 0.48, 1.08)
      if (!movement) continue
      const color = colors[this.teams[track.index].alliance]
      // A packet stays fresh until both the next exposure and the next
      // steering tick could have delivered a replacement.
      const stale = estimate.time - track.seen - latency - framePeriod - this.decisionPeriod
      const gain = movement * clamp(1 - stale / 0.24, 0, 1)
      const radius = Math.min(length * 0.28, Math.max(0.04, tip.uncertainty ?? track.uncertainty))
      const c = dx / length,
        s = dz / length
      for (let i = 0; i <= rows + cap; i++) {
        const u = Math.min(i / rows, 1)
        const v = (u - 1) * length + (Math.max(0, i - rows) * 1.16 * radius) / cap
        const width = radius * (0.09 + 0.91 * u)
        for (let k = 0; k <= across; k++) {
          const side = ((2 * k) / across - 1) * 1.16
          const x = tip.x + c * v - s * side * width
          const z = tip.z + s * v + c * side * width
          this.positions.setXYZ(n, x, this.terrainHeight(x, z, tilts) + 0.023, z)
          this.ink.setXYZW(n, color.r, color.g, color.b, gain)
          this.mark.setXYZ(n++, side, v / radius, u)
        }
      }
    }
    this.mesh.visible = n > 0
    this.geometry.setDrawRange(0, (n / vertices) * (rows + cap) * across * 6)
    if (n) for (const a of [this.positions, this.ink, this.mark]) a.needsUpdate = true
  }
}
