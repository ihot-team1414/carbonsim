import * as T from 'three'
import { ground, groundLight, underLamps } from './ground'
import { photo } from './photo'
import brushedPhoto from './photo/brushed.webp'
import scratchPhoto from './photo/scratch.webp'

const photographed = typeof document !== 'undefined'
// The CAD carries how open each corner is to the room as a vertex colour. Dim
// the light that reaches a corner by it, not the paint. Bare metal in the open
// then keeps its highlights. Instances and tinted parts use colour as colour.
export const occlusion = {
  read: `
    float open_ = 1.;
    #if defined( USE_COLOR ) && ! defined( TINTED )
      open_ = clamp(vColor.r,0.,1.);
    #else
      #include <color_fragment>
    #endif
  `,
  apply: `
    {
      float facing_ = saturate(dot(geometryNormal,geometryViewDir));
      float ambient_ = mix(open_,1.,.12);
      reflectedLight.indirectDiffuse *= ambient_;
      reflectedLight.directDiffuse *= mix(1.,sqrt(open_),.8);
      reflectedLight.directSpecular *= mix(1.,sqrt(open_),.8);
      reflectedLight.indirectSpecular *= clamp(pow(facing_+ambient_,exp2(-16.*material.roughness-1.))-1.+ambient_,.08,1.);
    }
  `,
}

export function fieldSurfaces() {
  type Grain = 'brushed' | 'molded' | 'grip' | 'weave' | 'clear'
  const maps = new Map<Grain, T.Texture>()

  // A tile's width and height in metres. The long axis of the brush marks
  // follows the horizontal extrusion on both the side rails and the end walls.
  const tile: Record<Grain, [number, number]> = {
    brushed: [0.48, 0.16],
    molded: [0.19, 0.19],
    grip: [0.24, 0.24],
    weave: [0.096, 0.096],
    clear: [0.64, 0.64],
  }

  function grainMap(grain: Grain) {
    const cached = maps.get(grain)
    if (cached) return cached
    // Aluminium off the shelf and polycarbonate after a season of robots.
    const [url, across] =
      grain === 'brushed' ? [brushedPhoto, 0.42] : grain === 'clear' ? [scratchPhoto, 1.15] : []
    if (url && photographed) {
      const map = photo(url, { repeat: true, anisotropy: 8 })
      map.name = 'Photo · ' + grain
      map.repeat.setScalar(1 / across!)
      maps.set(grain, map)
      return map
    }
    const size = 128
    const heights = new Float32Array(size * size)
    const pixels = new Uint8ClampedArray(size * size * 4)
    let seed = 1414
    const noise = Float32Array.from(heights, () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647 - 0.5
    })
    const mask = size - 1
    const index = (x: number, y: number) => (y & mask) * size + (x & mask)
    // Interpolate between samples on a periodic grid for longer streaks
    // and cloudy patches of wear, without seams at tile boundaries.
    function patch(x: number, y: number, w: number, h: number) {
      const l = x - (x % w),
        t = y - (y % h)
      const u = (x - l) / w
      const row = (j: number) => (1 - u) * noise[index(l, j)] + u * noise[index(l + w, j)]
      return T.MathUtils.lerp(row(t), row(t + h), (y - t) / h)
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = index(x, y)
        const fleck = noise[i]
        const wear = patch(x, y, 16, 16)
        let relief: number
        switch (grain) {
          case 'brushed':
            relief = 0.61 * patch(x, y, 16, 1) + 0.27 * fleck + 0.14 * patch(x, y, 32, 4)
            break
          case 'molded':
            relief = 0.48 * fleck + 0.6 * patch(x, y, 2, 2)
            break
          case 'grip':
            relief = 0.9 * fleck + 0.5 * patch(x, y, 4, 4)
            break
          case 'weave':
            relief = 0.26 * Math.sin((x * Math.PI) / 2) * Math.cos((y * Math.PI) / 2) + 0.35 * fleck
            break
          case 'clear':
            relief = 0.18 * patch(x, y, 32, 1) + 0.45 * wear
            break
        }
        heights[i] = relief
        // Blue modulates base colour, alpha modulates roughness. Both
        // average to neutral under minification, preserving the CAD colours.
        pixels[4 * i + 2] = 128 + 110 * relief + 45 * wear
        pixels[4 * i + 3] = 128 + 134 * relief + 92 * wear
      }
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = index(x, y) * 4
        pixels[i] = 128 + 110 * (heights[index(x - 1, y)] - heights[index(x + 1, y)])
        pixels[i + 1] = 128 + 110 * (heights[index(x, y - 1)] - heights[index(x, y + 1)])
      }
    }
    const map = new T.DataTexture(new Uint8Array(pixels.buffer), size, size)
    map.name = 'Field · ' + grain
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.repeat.set(1 / tile[grain][0], 1 / tile[grain][1])
    map.magFilter = T.LinearFilter
    map.minFilter = T.LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.anisotropy = 4
    map.needsUpdate = true
    maps.set(grain, map)
    return map
  }

  // MeshStandardMaterial.clone() creates a new instance and copies parameters,
  // omitting instance callbacks. Keep the shader on the prototype for mirrored
  // alliances and the materials cloned by the practice-bay loader.
  class FieldMaterial extends T.MeshStandardMaterial {
    private get photographed() {
      return !!this.normalMap?.name.startsWith('Photo')
    }

    override customProgramCacheKey() {
      return `field-${this.transparent ? 'clear' : 'solid'}-${this.normalMap?.name}-${this.name === 'Field · tread'}`
    }

    override onBeforeCompile(shader: T.WebGLProgramParametersWithUniforms) {
      underLamps(shader)
      Object.assign(shader.uniforms, ground)
      const real = this.photographed
      const rolled = this.normalMap?.name === 'Photo · diamond'
      const { instancingColor } = shader as unknown as { instancingColor?: boolean }
      if (instancingColor || this.name === 'Field · tread')
        shader.defines = { ...shader.defines, TINTED: '' }
      // The fixtures have split face normals but no UVs. Project in part space
      // so the grain moves with the hinged deck. Equipment instances use mm.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <uv_vertex>',
        `
      #include <uv_vertex>
      vec3 p = position;
      #ifdef USE_INSTANCING
        p = (instanceMatrix * vec4(p, 1.)).xyz * .001;
      #endif
      vec3 axis = abs(normal);
      vec2 planeUV = axis.y >= max(axis.x, axis.z) ? p.xz : (axis.x > axis.z ? p.zy : p.xy);
      vNormalMapUv = (normalMapTransform * vec3(planeUV, 1.)).xy;
    `,
      )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          `
        #include <roughnessmap_fragment>
        vec4 grain = texture2D(normalMap, vNormalMapUv);
        ${
          real && this.transparent
            ? ''
            : real
              ? // Handling polishes some patches and dulls others.
                `
        float dull = ${rolled ? '.5' : 'texture2D(normalMap, vNormalMapUv*.137+.3).b'};
        roughnessFactor *= .82 + .5*grain.b + .5*(dull-.5);
        diffuseColor.rgb *= .93 + .28*(grain.b-.5) + .22*(dull-.5);`
              : `
        roughnessFactor *= 1. + .72 * (grain.a - .5);
        diffuseColor.rgb *= 1. + .32 * (grain.b - .5);`
        }
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec2 slope = ${real && this.transparent ? 'vec2(0.)' : '(grain.rg * 2. - 1.) * normalScale'};
        normal = normalize(tbn * vec3(slope, 1.));
      `,
        )
      if (this.transparent) {
        // Thin CAD sheets include both faces. Share the reflected light between
        // interfaces instead of adding a full-strength bank to every layer.
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        float grazing = pow(1. - saturate(dot(normal, geometryViewDir)), 5.);
        diffuseColor.a = mix(opacity, .64, grazing);
        float share = .5;
        #ifdef DOUBLE_SIDED
          share *= .5;
        #endif
        ${
          real
            ? `
        // Scratches and wiped-on grime scatter the hall light. That haze, more
        // than any reflection, is what makes a clear panel visible.
        vec4 rub = texture2D(normalMap, mat2(.31,.52,-.52,.31)*vNormalMapUv+.17);
        float marks = (.7*grain.r+.5*grain.g)*smoothstep(.35,.9,rub.b+.25)+.6*rub.r+.4*rub.g;
        float film = clamp(.026+.06*smoothstep(.45,1.,rub.b)+.5*marks,0.,.8);
        vec3 bounce = totalDiffuse/max(diffuseColor.rgb,vec3(.05));
        float clearAlpha = diffuseColor.a;
        diffuseColor.a = 1.-(1.-clearAlpha)*(1.-film);
        outgoingLight = (totalDiffuse*.13*clearAlpha + share*totalSpecular + bounce*.30*film)/max(diffuseColor.a,.001);`
            : 'outgoingLight = totalDiffuse * .13 + share * totalSpecular / max(diffuseColor.a, .001);'
        }
        #include <opaque_fragment>
      `,
        )
      } else {
        // Retain the CAD body colours while letting the actual arena lights
        // determine the colour of reflections off satin aluminium and steel.
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\n' + groundLight)
          .replace(
            '#include <lights_physical_fragment>',
            `
          #include <lights_physical_fragment>
          vec3 f0 = material.specularColorBlended;
          material.specularColorBlended = mix(f0, vec3(average(f0)), .8 * metalnessFactor);
        `,
          )
          .replace('#include <color_fragment>', occlusion.read)
          .replace('#include <aomap_fragment>', occlusion.apply)
          .replace(
            '#include <opaque_fragment>',
            `
          vec3 world = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
          if (world.y < .012 && dot(viewMatrix[1].xyz, normal) > .5) {
            // Tape and mats take the same baked light as the pile they lie on,
            // and the same scuffs from everything that drives over them.
            vec3 light = floorIrradiance(world.xz - groundCentre);
            float worn = texture2D(groundWear, carpetUv(world.xz - groundCentre)).r;
            outgoingLight = mix(diffuseColor.rgb, vec3(.02), .75*(1.-exp(-1.5*worn)))*light;
          }
          #include <opaque_fragment>
        `,
          )
      }
    }
  }

  // Surface colour, metalness, roughness, grain, slope strength, optional opacity.
  const finishes = {
    rail: [0xc3c7cb, 0.88, 0.44, 'brushed', 0.35],
    pole: [0xd6d8da, 0.7, 0.42, 'brushed', 0.25],
    steel: [0xd2d3d3, 0.96, 0.34, 'brushed', 0.3],
    plate: [0xa9aeb3, 0.9, 0.44, 'brushed', 0.4],
    glass: [0xb3c9dc, 0, 0.17, 'clear', 0.024, 0.075],
    deck: [0xc2d0e5, 0, 0.19, 'clear', 0.075, 0.18],
    edge: [0x9aacc7, 0, 0.24, 'clear', 0.1, 0.32],
    plastic: [0x20212a, 0, 0.5, 'molded', 0.07],
    ramp: [0x17212c, 0.04, 0.68, 'molded', 0.19],
    tread: [0xb8b8b6, 0, 0.86, 'grip', 0.36],
    tape: [0xf5faff, 0, 0.72, 'weave', 0.19],
    machined: [0xe2e3e3, 0.97, 0.24, 'brushed', 0.18],
    iron: [0xb4b6b9, 0.92, 0.42, 'brushed', 0.3],
    anodised: [0x101114, 0.35, 0.42, 'brushed', 0.2],
    printed: [0x15161a, 0, 0.62, 'molded', 0.22],
    rubber: [0x111113, 0, 0.82, 'grip', 0.3],
  } as const

  function fieldMaterial(surface: keyof typeof finishes, color?: number): T.MeshStandardMaterial {
    const [base, metalness, roughness, grain, strength, opacity] = finishes[surface]
    const material = new FieldMaterial({
      color: color ?? base,
      metalness,
      roughness,
      normalMap: grainMap(grain),
      normalScale: new T.Vector2(strength, strength),
      opacity: opacity ?? 1,
      transparent: opacity !== undefined,
      // Keep DOUBLE_SIDED defined for the two-sided station panels. Three's
      // default transparent path renders these as two single-sided passes.
      forceSinglePass: surface === 'glass',
      depthWrite: opacity === undefined,
    })
    material.name = 'Field · ' + surface
    return material
  }

  return { fieldMaterial, floorIrradiance: groundLight }
}

/** The same shelf of finishes for robots and other parts outside a field. */
export const { fieldMaterial: finish } = fieldSurfaces()
