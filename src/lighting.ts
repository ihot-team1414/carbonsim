import { stageLighting } from '../shared/view/stage'
import * as THREE from 'three'
import { floorIrradiance } from './fieldMaterials'
import { bindRayLighting, type RobotLights } from './rayLighting'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz } from './fieldLayout'
export function createLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  const { carpet, carpetShadows, rays, render, update } = stageLighting(
    scene,
    renderer,
    cx,
    cz,
    floorIrradiance,
  )
  let updateRays: (() => void) | undefined
  return {
    render,
    bindRobot(robot: RobotLights) {
      if (rays) updateRays = bindRayLighting(robot, carpet, carpetShadows)
    },
    update(camera: THREE.PerspectiveCamera, target: THREE.Vector3, _robot: THREE.Vector3) {
      update(camera, target)
      updateRays?.()
    },
  }
}
