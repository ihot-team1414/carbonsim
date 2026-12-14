import * as T from 'three'
export function fieldSurfaces(
  cx: number,
  cz: number,
  halfX: number,
  halfZ: number,
  blueAtLeft = false,
) {
  // Shared by the pile, the field tape and the feet of the guardrails. Work in
  // metres about the centreline so the two mirrored ends see the same rig.
  const floorIrradiance = /* glsl */ `
  vec3 floorIrradiance(vec2 p) {
    vec2 d = abs(p);
    vec2 wall = d - vec2(${halfX}, ${halfZ});
    float contact = max(wall.x, wall.y);
    float rail = 1. - .47 / (1. + 118. * contact * contact);
    float apron = 1. - .56 * smoothstep(.65, 1.12, max(d.x/8.3, d.y/4.07));
    vec2 beam = vec2(min(d.x, abs(d.x - 6.)), p.y + .36);
    float pool = .73 + .38 * exp(-dot(beam, beam) * .19);
    vec3 spill = p.x ${blueAtLeft ? '>' : '<'} 0. ? vec3(1., .91, .89) : vec3(.89, .94, 1.);
    return rail * apron * pool * mix(vec3(1.), spill, smoothstep(5., 8.3, d.x));
  }
`

  type Grain = 'brushed' | 'molded' | 'grip' | 'weave' | 'clear'
  const maps = new Map<Grain, T.DataTexture>()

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
    override customProgramCacheKey() {
      return this.transparent ? 'field-clear' : 'field-solid'
    }

    override onBeforeCompile(shader: T.WebGLProgramParametersWithUniforms) {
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
        roughnessFactor *= 1. + .72 * (grain.a - .5);
        diffuseColor.rgb *= 1. + .32 * (grain.b - .5);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec2 slope = (grain.rg * 2. - 1.) * normalScale;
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
        outgoingLight = totalDiffuse * .13 + share * totalSpecular / max(diffuseColor.a, .001);
        #include <opaque_fragment>
      `,
        )
      } else {
        // Retain the CAD body colours while letting the actual arena lights
        // determine the colour of reflections off satin aluminium and steel.
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\n' + floorIrradiance)
          .replace(
            '#include <lights_physical_fragment>',
            `
          #include <lights_physical_fragment>
          vec3 f0 = material.specularColorBlended;
          material.specularColorBlended = mix(f0, vec3(average(f0)), .8 * metalnessFactor);
        `,
          )
          .replace(
            '#include <opaque_fragment>',
            `
          vec3 world = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
          if (world.y < .16) {
            vec3 light = floorIrradiance(world.xz - vec2(${cx}, ${cz}));
            outgoingLight *= mix(light, vec3(1.), smoothstep(.004, .16, world.y));
          }
          #include <opaque_fragment>
        `,
          )
      }
    }
  }

  // Surface colour, metalness, roughness, grain, slope strength, optional opacity.
  const finishes = {
    rail: [0x808c9e, 0.76, 0.43, 'brushed', 0.075],
    pole: [0x484e55, 0.63, 0.4, 'brushed', 0.06],
    steel: [0xd5d6d7, 0.8, 0.36, 'brushed', 0.055],
    plate: [0x89939c, 0.65, 0.46, 'brushed', 0.082],
    glass: [0xb3c9dc, 0, 0.17, 'clear', 0.024, 0.075],
    deck: [0xc2d0e5, 0, 0.19, 'clear', 0.075, 0.18],
    edge: [0x9aacc7, 0, 0.24, 'clear', 0.1, 0.32],
    plastic: [0x20212a, 0, 0.58, 'molded', 0.16],
    ramp: [0x17212c, 0.04, 0.68, 'molded', 0.19],
    tread: [0xb8b8b6, 0, 0.86, 'grip', 0.36],
    tape: [0xf5faff, 0, 0.72, 'weave', 0.19],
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

  return { fieldMaterial, floorIrradiance }
}
