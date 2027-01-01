import * as T from 'three'
import { materials, type MaterialId } from '../materials'
import { makeGrain, type Grain } from './finish/grain'
import { finishShader, type Treatment } from './finish/shader'

type Surface = {
  grain: Grain
  // Strength of the normal, linear albedo variation and roughness variation.
  response: [slope: number, dye: number, roughness: number]
  treatment?: Treatment
  /** Relative thread or cell density, independent of the part dimensions. */
  density?: number
  sheen?: number
  anisotropy?: number
  ior?: number
  opacity?: number
}

const clearSheet: Surface = {
  grain: 'clear',
  response: [0.09, 0, 0.28],
  treatment: 'clear',
  ior: 1.585,
  opacity: 0.067,
}

// Keep the base colour and BRDF values with the corresponding contact model.
// Different stock cut from the same material can share its swatch.
const surfaces: Record<MaterialId, Surface> = {
  carpet: {
    grain: 'pile',
    response: [0.43, 1.32, 0.23],
    density: 0.48,
    treatment: 'floor',
    sheen: 0.22,
  },
  gaffer: { grain: 'weave', response: [0.22, 0.46, 0.24], treatment: 'floor' },
  aluminum: { grain: 'brushed', response: [0.23, 0.38, 0.36], anisotropy: 0.39 },
  steel: { grain: 'brushed', response: [0.16, 0.26, 0.29], anisotropy: 0.28 },
  pin: { grain: 'brushed', response: [0.09, 0.12, 0.21], anisotropy: 0.19 },
  chute: { grain: 'brushed', response: [0.14, 0.26, 0.26], anisotropy: 0.31 },
  polycarbonate: clearSheet,
  thinPolycarbonate: { ...clearSheet, opacity: 0.05 },
  acrylic: {
    grain: 'clear',
    response: [0.04, 0, 0.16],
    treatment: 'clear',
    ior: 1.49,
    opacity: 0.041,
  },
  hdpe: { grain: 'molded', response: [0.095, 0.19, 0.25], ior: 1.54 },
  thinHdpe: { grain: 'molded', response: [0.095, 0.19, 0.25], ior: 1.54 },
  texturedHdpe: { grain: 'molded', response: [0.17, 0.44, 0.37], ior: 1.54 },
  acetal: { grain: 'molded', response: [0.038, 0.11, 0.12], ior: 1.48 },
  uhmw: { grain: 'molded', response: [0.054, 0.13, 0.17], ior: 1.54 },
  pvc: { grain: 'molded', response: [0.05, 0.12, 0.21], ior: 1.54 },
  plywood: { grain: 'birch', response: [0.22, 0.98, 0.28], treatment: 'plywood' },
  abs: { grain: 'molded', response: [0.12, 0.21, 0.34], ior: 1.56 },
  printed: { grain: 'molded', response: [0.11, 0.34, 0.29], treatment: 'printed' },
  granite: { grain: 'grit', response: [0.035, 1.17, 0.11], density: 0.55 },
  rubber: { grain: 'grit', response: [0.13, 0.34, 0.27] },
  tread: { grain: 'grit', response: [0.36, 0.82, 0.46] },
  compliantWheel: { grain: 'molded', response: [0.19, 0.26, 0.36] },
  hardWheel: { grain: 'molded', response: [0.09, 0.22, 0.34] },
  sleeve: { grain: 'grit', response: [0.28, 0.47, 0.36], density: 1.4 },
  flywheel: { grain: 'foam', response: [0.21, 0.29, 0.33] },
  bumper: { grain: 'weave', response: [0.49, 0.85, 0.38], sheen: 0.3, treatment: 'cloth' },
  vinyl: { grain: 'molded', response: [0.1, 0.18, 0.28], ior: 1.54 },
  nylon: { grain: 'weave', response: [0.39, 0.69, 0.42], sheen: 0.37, density: 1.4 },
  cloth: { grain: 'weave', response: [0.42, 0.77, 0.35], treatment: 'cloth', sheen: 0.25 },
  net: { grain: 'weave', response: [0.41, 0.49, 0.31], treatment: 'net' },
  felt: { grain: 'pile', response: [0.39, 0.94, 0.26], sheen: 0.48 },
  foam: { grain: 'foam', response: [0.38, 0.82, 0.31] },
  polyethylene: { grain: 'foam', response: [0.32, 0.65, 0.25], density: 1.3 },
  foamBall: { grain: 'foam', response: [0.31, 0.73, 0.27], treatment: 'moldedBall' },
  tennis: {
    grain: 'pile',
    response: [0.45, 0.96, 0.29],
    treatment: 'tennis',
    density: 1.65,
    sheen: 0.49,
  },
  powerCube: { grain: 'weave', response: [0.45, 0.78, 0.41], treatment: 'cloth', sheen: 0.34 },
  hatch: { grain: 'pile', response: [0.52, 0.73, 0.46], sheen: 0.19 },
  cargo2019: { grain: 'pebbled', response: [0.32, 0.63, 0.49], treatment: 'playground' },
  powerCell: { grain: 'foam', response: [0.17, 0.47, 0.31], treatment: 'moldedBall' },
  cargo: { grain: 'pile', response: [0.47, 1.06, 0.28], treatment: 'tennis', sheen: 0.46 },
  cone: { grain: 'molded', response: [0.14, 0.29, 0.32] },
  cube: { grain: 'weave', response: [0.37, 0.68, 0.38], treatment: 'cloth', sheen: 0.32 },
  note: { grain: 'foam', response: [0.32, 0.63, 0.34] },
  coral: { grain: 'molded', response: [0.07, 0.14, 0.19], ior: 1.54 },
  algae: { grain: 'crosshatch', response: [0.5, 0.68, 0.48], treatment: 'playground' },
  fuel: { grain: 'foam', response: [0.29, 0.72, 0.37], treatment: 'moldedBall', density: 1.16 },
}

// Three omits instance callbacks when cloning a material for a ghost or a
// second alliance. Prototype hooks keep both the projection and lamp volume.
class FrcMaterial extends T.MeshPhysicalMaterial {
  treatment: Treatment = 'plain'
  density = 1
  variation = new T.Vector2()
  folds?: T.Texture
  molded?: T.Texture

  override copy(source: this) {
    super.copy(source)
    this.treatment = source.treatment
    this.density = source.density
    this.variation.copy(source.variation)
    this.folds = source.folds
    this.molded = source.molded
    return this
  }

  override customProgramCacheKey() {
    return this.molded ? 'frc-brushed' : 'frc-' + this.treatment
  }

  override onBeforeCompile(
    shader: T.WebGLProgramParametersWithUniforms,
    renderer: T.WebGLRenderer,
  ) {
    if (!this.normalMap) return super.onBeforeCompile(shader, renderer)
    const repeat = this.normalMap.repeat.clone().multiplyScalar(this.density)
    finishShader(shader, this.treatment, repeat, this.variation, this.folds, this.molded)
  }
}

/** One library per scene. Borrow the results for every matching mesh, including
 * instanced pieces. Clone before modifying, and dispose the library at teardown.
 * Keep balls centred at local zero. Use net on panels, nylon on actual cords.
 * Omit transparent surfaces from the shadow casters. */
export function createFrcMaterials() {
  const cache = new Map<string, FrcMaterial>()
  const maps = new Map<Grain, T.DataTexture>()
  let disposed = false
  function texture(kind: Grain) {
    let map = maps.get(kind)
    if (!map) {
      map = makeGrain(kind)
      maps.set(kind, map)
    }
    return map
  }
  function get(id: MaterialId, color = materials[id].color): T.MeshStandardMaterial {
    if (disposed) throw new Error('FRC material library has been disposed')
    const key = id + '/' + color
    const existing = cache.get(key)
    if (existing) return existing
    const { name, metalness, roughness } = materials[id]
    const {
      grain,
      response: [slope, dye, variation],
      treatment = 'plain',
      density = 1,
      sheen = 0,
      anisotropy = 0,
      ior = 1.5,
      opacity = 1,
    } = surfaces[id]
    const transparent = treatment === 'net' || treatment === 'clear'
    const material = new FrcMaterial({
      name,
      color,
      metalness,
      roughness,
      normalMap: texture(grain),
      normalScale: new T.Vector2(slope, slope),
      sheen,
      sheenRoughness: 0.76,
      sheenColor: 0xffffff,
      specularIntensity: sheen > 0 ? 0.62 : grain === 'foam' ? 0.74 : 1,
      anisotropy,
      anisotropyRotation: Math.PI / 2,
      ior,
      opacity,
      transparent,
      depthWrite: !transparent,
      side: transparent ? T.DoubleSide : T.FrontSide,
      forceSinglePass: transparent,
    })
    material.treatment = treatment
    material.variation.set(dye, variation)
    material.density = density
    if (treatment === 'cloth') material.folds = texture('wrinkles')
    if (grain === 'brushed') material.molded = texture('molded')
    cache.set(key, material)
    return material
  }
  function dispose() {
    if (disposed) return
    disposed = true
    for (const material of cache.values()) material.dispose()
    for (const map of maps.values()) map.dispose()
    cache.clear()
    maps.clear()
  }
  return { get, dispose }
}
