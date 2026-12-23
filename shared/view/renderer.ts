import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { stageLighting, type HallOptions } from './stage'
import { stationCamera } from './stations'
import { createDetail } from './detail'
import * as T from 'three'

import { fit, Governor, guess, qualities, ruledOut, ruleOut, type Quality } from './quality'

// Canvas pixels per CSS pixel that keep a frame within its budget.
function density(renderer: T.WebGLRenderer, pixels: number) {
  const size = renderer.getSize(new T.Vector2())
  const area = Math.max(1, size.x * size.y)
  return Math.min(window.devicePixelRatio, 2, Math.sqrt(pixels / area))
}

export function createRenderer(host: HTMLElement) {
  const renderer = new T.WebGLRenderer({
    // The scene is antialiased in its own target before it reaches the canvas.
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  })
  host.prepend(renderer.domElement)
  renderer.domElement.className = 'world'
  return renderer
}

/** The setting to open with. An address can pin one, for tests and screenshots. */
function opening(renderer: T.WebGLRenderer) {
  const asked = new URLSearchParams(location.search).get('quality')
  const pinned = qualities.findIndex((q) => q.name === asked)
  if (pinned >= 0) return { tier: pinned }
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
  const tier = Math.min(qualities.length - 1, Math.max(guess(gpu), ruledOut() + 1))
  return { tier, governor: new Governor(tier) }
}

export function createStage(
  host: HTMLElement,
  cx: number,
  cz: number,
  options: {
    near: number
    far: number
    minDistance: number
    maxDistance: number
    maxPolarAngle: number
    enablePan: boolean
    dampingFactor?: number
    hall: HallOptions
  },
) {
  const renderer = createRenderer(host)
  const scene = new T.Scene()
  const { near, far, hall, ...orbit } = options
  const camera = new T.PerspectiveCamera(32, 1, near, far)
  const start = opening(renderer)
  const { governor } = start
  let measured = !governor
  let quality: Quality = qualities[start.tier]
  const lights = stageLighting(scene, renderer, cx, cz, hall, quality)
  const controls = new OrbitControls(camera, renderer.domElement)
  Object.assign(controls, orbit, { enableDamping: true })
  const station = stationCamera(camera, controls)
  const updateDetail = createDetail(renderer)
  type Reflect = (camera: T.PerspectiveCamera, beauty: () => void, live?: boolean) => void
  let mirror: Reflect | undefined
  let drawn = false
  function apply(tier: number) {
    quality = qualities[tier]
    lights.configure(quality)
    renderer.domElement.dataset.quality = quality.name
  }
  apply(start.tier)
  function paint(reflect?: Reflect, updateRays?: () => void) {
    const ratio = density(renderer, quality.pixels)
    if (Math.abs(ratio - renderer.getPixelRatio()) > 0.002) renderer.setPixelRatio(ratio)
    lights.update(camera)
    updateRays?.()
    // Settle the transforms once for the detail, shadow, mirror and main passes.
    scene.updateMatrixWorld()
    scene.matrixWorldAutoUpdate = false
    const { shadowMap } = renderer
    try {
      updateDetail(scene, camera)
      shadowMap.autoUpdate = !lights.updateShadows()
      const beauty = () =>
        lights.finish.render(scene, camera, camera.position.distanceTo(controls.target))
      if (reflect) reflect(camera, beauty, quality.extras)
      else beauty()
    } finally {
      shadowMap.autoUpdate = true
      scene.matrixWorldAutoUpdate = true
    }
  }

  // The first frame uploads everything, so draw it again and time that one with
  // the GPU caught up. The scene, the camera and the window are the real ones.
  function measure(draw: () => void) {
    const gl = renderer.getContext()
    const pixel = new Uint8Array(4)
    const finished = () => {
      renderer.setRenderTarget(null)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return performance.now()
    }
    finished()
    for (let tier = qualities.indexOf(quality); ;) {
      // Something else on the machine can hold up one frame. The fastest of a
      // few is what the scene costs. A clear answer needs only one.
      let cost = Infinity
      for (let i = 0; i < 4; i++) {
        const before = finished()
        draw()
        const took = finished() - before
        cost = Math.min(cost, took)
        if (took < 8 || took > 60) break
      }
      // Leave a fifth of each refresh for the simulation and the browser.
      const next = fit(tier, 1.2 * cost)
      if (next === tier) break
      apply((tier = next))
      draw()
    }
    if (governor) governor.tier = qualities.indexOf(quality)
  }

  // The time between refreshes only says something about this scene while it
  // draws on every one of them. Menus draw their backdrop at a lower rate.
  let changes: number | undefined
  let draws = 0
  let drew = false
  let previous = 0
  function watch(now: number) {
    requestAnimationFrame(watch)
    const elapsed = now - previous
    previous = now
    draws = drew && !document.hidden ? draws + 1 : 0
    drew = false
    if (draws > 3) changes = governor!.tick(elapsed) ?? changes
  }
  if (governor) requestAnimationFrame(watch)

  function render(reflect?: Reflect, updateRays?: () => void) {
    mirror = reflect
    drew = true
    if (changes !== undefined) {
      apply(changes)
      ruleOut(governor!.failed)
      changes = undefined
    }
    paint(reflect, updateRays)
    drawn = true
    const { width, height } = renderer.domElement
    if (!measured && width > 1 && height > 1) {
      measured = true
      measure(() => paint(reflect, updateRays))
    }
  }
  /** Call instead of render while nothing moves. The still picture collects
   * more samples, for clean edges and a true lens blur, and then stops. */
  function refine() {
    if (!drawn) return
    scene.matrixWorldAutoUpdate = false
    renderer.shadowMap.autoUpdate = false
    try {
      lights.finish.refine(() => mirror?.(camera, () => {}), camera)
    } finally {
      renderer.shadowMap.autoUpdate = true
      scene.matrixWorldAutoUpdate = true
    }
  }
  /** Await once, after the last object is in the scene. Shaders then compile
   * side by side while the page stays responsive, not one by one in a frame. */
  async function prepare() {
    const target = renderer.getRenderTarget()
    renderer.setRenderTarget(lights.finish.target ?? null)
    const compiled = renderer.compileAsync(scene, camera)
    renderer.setRenderTarget(target)
    await compiled
  }
  const { ready } = lights
  return { renderer, scene, camera, lights, controls, station, render, refine, ready, prepare }
}
