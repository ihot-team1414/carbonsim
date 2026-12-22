import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { stageLighting, type HallOptions } from './stage'
import { stationCamera } from './stations'
import { createDetail } from './detail'
import * as T from 'three'

export function createRenderer(host: HTMLElement) {
  const renderer = new T.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  host.prepend(renderer.domElement)
  renderer.domElement.className = 'world'
  renderer.setPixelRatio(
    Math.min(
      window.devicePixelRatio,
      2,
      Math.sqrt(2850000 / (window.innerWidth * window.innerHeight)),
    ),
  )
  return renderer
}

export function createStage(
  host: HTMLElement,
  cx: number,
  cz: number,
  irradiance: string,
  options: {
    near: number
    far: number
    minDistance: number
    maxDistance: number
    maxPolarAngle: number
    enablePan: boolean
    dampingFactor?: number
    hall?: HallOptions
  },
) {
  const renderer = createRenderer(host)
  const scene = new T.Scene()
  const { near, far, hall, ...orbit } = options
  const camera = new T.PerspectiveCamera(32, 1, near, far)
  const lights = stageLighting(scene, renderer, cx, cz, irradiance, hall)
  const controls = new OrbitControls(camera, renderer.domElement)
  Object.assign(controls, orbit, { enableDamping: true })
  const station = stationCamera(camera, controls)
  const updateDetail = createDetail(renderer)
  function render(
    reflect?: (camera: T.PerspectiveCamera, beauty: () => void) => void,
    updateRays?: () => void,
  ) {
    lights.update(camera, controls.target)
    updateRays?.()
    // Settle the transforms once for the detail, shadow, mirror and main passes.
    scene.updateMatrixWorld()
    scene.matrixWorldAutoUpdate = false
    try {
      updateDetail(scene, camera)
      lights.updateShadows()
      const beauty = () => lights.render(scene, camera)
      if (reflect) reflect(camera, beauty)
      else beauty()
    } finally {
      scene.matrixWorldAutoUpdate = true
    }
  }
  return { renderer, scene, camera, lights, controls, station, render }
}
