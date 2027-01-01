import * as T from 'three'

// Width and height in metres, then the resolution of one repeating swatch.
const swatches = {
  brushed: [0.36, 0.105, 256],
  clear: [0.49, 0.49, 256],
  birch: [0.68, 0.34, 256],
  molded: [0.088, 0.088, 128],
  grit: [0.082, 0.082, 128],
  pile: [0.115, 0.115, 256],
  weave: [0.04, 0.04, 128],
  foam: [0.076, 0.076, 128],
  pebbled: [0.048, 0.048, 128],
  crosshatch: [0.084, 0.084, 128],
  wrinkles: [0.39, 0.26, 128],
} as const
export type Grain = keyof typeof swatches

/** One linear texture per family, shared by all its colours. The two slopes,
 * dye and roughness can be filtered together, even down to a single texel. */
export function makeGrain(kind: Grain) {
  const [width, height, size] = swatches[kind]
  const mask = size - 1
  const index = (x: number, y: number) => (y & mask) * size + (x & mask)
  let seed = 1414
  function random() {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 4294967296
  }
  const noise = new Float32Array(size * size)
  for (let i = 0; i < noise.length; i++) noise[i] = random() - 0.5
  // Every lattice spacing divides the swatch, including the stretched ones.
  function cloud(x: number, y: number, w: number, h = w) {
    const l = Math.floor(x / w) * w
    const t = Math.floor(y / h) * h
    const u = (x - l) / w
    const v = (y - t) / h
    const a = u * u * (3 - 2 * u)
    const b = v * v * (3 - 2 * v)
    return (
      (1 - b) * ((1 - a) * noise[index(l, t)] + a * noise[index(l + w, t)]) +
      b * ((1 - a) * noise[index(l, t + h)] + a * noise[index(l + w, t + h)])
    )
  }

  // Drag individual fibres or tool marks over the edge and back into the
  // opposite side. Bilinear splats keep the very fine lines continuous.
  const marks = new Float32Array(noise.length)
  const fibres = kind === 'pile'
  const strokes = fibres ? 7200 : kind === 'clear' ? 115 : kind === 'brushed' ? 54 : 0
  for (let i = 0; i < strokes; i++) {
    let x = random() * size
    let y = random() * size
    const length = fibres ? 3 + random() * 10 : 5 + random() ** 2 * 75
    const ink = fibres ? random() - 0.5 : 0.18 + random() * 0.55
    const turn = (random() - 0.5) * (fibres ? 0.33 : 0.008)
    let angle = fibres ? 3 * random() + cloud(x, y, 32) : 1.4 * random() - 0.48
    for (let j = 0; j < length; j++) {
      const l = Math.floor(x)
      const t = Math.floor(y)
      const u = x - l
      const v = y - t
      const value = ink * Math.sin((Math.PI * j) / length)
      marks[index(l, t)] += value * (1 - u) * (1 - v)
      marks[index(l + 1, t)] += value * u * (1 - v)
      marks[index(l, t + 1)] += value * (1 - u) * v
      marks[index(l + 1, t + 1)] += value * u * v
      x += Math.cos(angle)
      y += Math.sin(angle)
      angle += turn
    }
  }

  const relief = new Float32Array(noise.length)
  const pixels = new Uint8ClampedArray(noise.length * 4)
  const tau = 2 * Math.PI
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = index(x, y)
      const speck = noise[i]
      const wear = cloud(x, y, 16)
      const mark = marks[i]
      let dye: number
      let rough: number
      switch (kind) {
        case 'brushed': {
          const cut = 0.7 * cloud(x, y, 32, 1) + 0.35 * cloud(x, y, 64, 4)
          relief[i] = cut + 0.25 * speck - mark
          dye = 0.62 * cut - 0.55 * mark + 0.14 * wear
          rough = 0.67 * cut + 0.57 * wear + mark
          break
        }
        case 'clear': {
          // Here blue is scratch coverage and alpha carries the wipe haze.
          const haze = cloud(x, y, 64, 32) + 0.35 * cloud(x, y, 8, 2)
          relief[i] = -mark + 0.08 * haze
          dye = mark - 0.5
          rough = 0.61 * haze + 0.18 * wear + mark
          break
        }
        case 'birch': {
          // Concentric latewood bends around an elliptical pin knot.
          const radius = ((x - 77) / 25) ** 2 + ((y - 117) / 10) ** 2
          const knot = Math.exp(-0.6 * radius)
          const wave = y + 10 * cloud(x, y, 64, 32) + 1.1 * cloud(x, y, 16, 8)
          const rings = Math.sin((wave * tau) / 8 + 5.2 * knot + 0.22 * speck)
          const fibre = cloud(x, wave, 32, 1)
          dye = 0.39 * fibre - 0.19 * rings ** 5 + 0.18 * wear - 0.5 * knot
          relief[i] = 0.7 * dye + 0.32 * speck
          rough = 0.3 * speck + 0.4 * wear - 0.6 * dye
          break
        }
        case 'pile': {
          const tuft = 0.7 * cloud(x, y, 4, 2) + 0.44 * cloud(x, y, 8)
          relief[i] = tuft + 0.5 * speck + 0.86 * mark
          dye = 0.63 * tuft + 0.29 * speck + 0.81 * mark + 0.13 * wear
          rough = 0.47 * wear - 0.68 * dye
          break
        }
        case 'weave': {
          // Warp passes over the weft on alternate crossings, not just stripes.
          const over = ((x >> 2) + (y >> 2)) & 1
          const yarn = (u: number) => Math.sin((Math.PI * ((u & 3) + 0.5)) / 4)
          const thread = yarn(over ? x : y) + 0.32 * yarn(over ? y : x) - 0.85
          relief[i] = thread + 0.29 * speck
          dye = 0.67 * thread + 0.26 * speck + 0.15 * wear
          rough = -0.65 * thread + 0.4 * wear
          break
        }
        case 'foam': {
          const cell = 0.58 * cloud(x, y, 2) + 0.42 * speck
          const pore = Math.max(0, -cell - 0.18) * 2
          relief[i] = cell - pore + 0.22 * wear
          dye = 0.45 * cell - 0.75 * pore + 0.21 * wear + 0.055
          rough = 0.56 * wear + 0.51 * speck + 0.56 * pore
          break
        }
        case 'pebbled': {
          // Staggered dimples in a playground ball's rubber skin.
          const row = (y & 7) - 3.5
          const col = ((x + ((y >> 1) & 4)) & 7) - 3.5
          const stud = Math.max(0, 1 - (row * row + col * col) / 14) - 0.34
          relief[i] = 1.24 * stud + 0.16 * speck
          dye = 0.46 * stud + 0.21 * speck + 0.14 * wear
          rough = -0.53 * stud + 0.3 * wear + 0.27 * speck
          break
        }
        case 'crosshatch': {
          // Straight diamond tooling, 7.4 mm between the parallel cuts.
          const a = Math.abs(((x + y) & 15) - 8)
          const b = Math.abs(((x - y) & 15) - 8)
          const groove = Math.max(0, 1 - Math.min(a, b) / 2.2)
          relief[i] = 0.19 * speck - 1.15 * groove
          dye = 0.13 + 0.17 * speck - 0.61 * groove + 0.085 * wear
          rough = 0.48 * groove + 0.17 * speck + 0.27 * wear - 0.12
          break
        }
        case 'wrinkles': {
          const draw = cloud(x, y, 32)
          const gather = cloud(x + wear * 10, y + 16 * draw, 32, 8)
          const tuck = Math.max(0, 1 - 9 * Math.abs(gather)) ** 2
          relief[i] = 2.5 * wear + 1.4 * draw + 0.86 * gather - tuck * (0.36 + wear)
          dye = 0.39 * wear + 0.23 * gather - 0.16 * tuck
          rough = 0.5 * wear + 0.4 * gather - 0.15 * tuck
          break
        }
        case 'grit': {
          const chip = cloud(x, y, 2) + 0.8 * speck
          relief[i] = 1.2 * chip + 0.36 * wear
          dye = 0.8 * chip + 0.22 * wear
          rough = 0.39 * wear - 0.6 * chip
          break
        }
        case 'molded': {
          const peel = 0.63 * speck + 0.62 * cloud(x, y, 2)
          relief[i] = peel + 0.2 * wear
          dye = 0.32 * peel + 0.3 * wear
          rough = 0.6 * wear + 0.49 * peel
          break
        }
      }
      pixels[4 * i + 2] = 127.5 + 255 * dye
      pixels[4 * i + 3] = 127.5 + 255 * rough
    }
  }
  // On a rectangular swatch a horizontal texel covers more stock than a
  // vertical one. Its slope must be shallower for the same height change.
  const along = 127.5 * (height / width)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = 4 * index(x, y)
      pixels[k] = 127.5 + along * (relief[index(x + 1, y)] - relief[index(x - 1, y)])
      pixels[k + 1] = 127.5 + 127.5 * (relief[index(x, y + 1)] - relief[index(x, y - 1)])
    }
  }
  const map = new T.DataTexture(new Uint8Array(pixels.buffer), size, size)
  map.name = 'FRC · ' + kind
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(1 / width, 1 / height)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}
