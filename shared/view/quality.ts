// Pick a setting this machine can hold at 60 fps, without asking anyone.
export type Quality = {
  name: 'high' | 'medium' | 'low' | 'lowest'
  /** Most pixels to shade in a frame. */
  pixels: number
  samples: number
  /** Ambient occlusion and contact shading. */
  occlusion: boolean
  /** Depth of field while things move. */
  blur: boolean
  /** Extra texture taps for soft shadows, cloth and grain. */
  fine: boolean
  /** Draw the deck mirror and refine a still picture. */
  extras: boolean
  /** Frames between updates of the lamp light on robots and fixtures. */
  shadeEvery: number
}

export const qualities: readonly Quality[] = [
  {
    name: 'high',
    pixels: 2_850_000,
    samples: 4,
    occlusion: true,
    blur: true,
    fine: true,
    extras: true,
    shadeEvery: 1,
  },
  {
    name: 'medium',
    pixels: 1_700_000,
    samples: 4,
    occlusion: true,
    blur: false,
    fine: true,
    extras: true,
    shadeEvery: 2,
  },
  {
    name: 'low',
    pixels: 1_050_000,
    samples: 4,
    occlusion: false,
    blur: false,
    fine: false,
    extras: false,
    shadeEvery: 3,
  },
  {
    name: 'lowest',
    pixels: 560_000,
    samples: 2,
    occlusion: false,
    blur: false,
    fine: false,
    extras: false,
    shadeEvery: 4,
  },
]
const bottom = qualities.length - 1

/** Longest frame, in ms, that still counts as 60 fps with room for jitter. */
const smooth = 18.2
const budget = 1000 / 60

/** Where to start before anything has been measured. */
export function guess(gpu: string) {
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return bottom
  if (/intel.*(\bu?hd\b|gma)|mali|powervr|adreno \(tm\) [2-5]/i.test(gpu)) return 2
  if (/intel|iris|radeon.*graphics|vega \d\b|adreno|apple a\d/i.test(gpu)) return 1
  return 0
}

/** How far to drop when a frame takes `ms` at `tier`. */
export function fit(tier: number, ms: number) {
  const over = ms / budget
  return Math.min(bottom, tier + (over < 1.05 ? 0 : over < 1.7 ? 1 : over < 3.2 ? 2 : bottom))
}

/** Smooth play, in ms, before trying the next setting up. Longer after a miss. */
const patience = [12_000, 30_000]

// Watches the time between display refreshes while the scene draws on each one.
// Another program can steal a second or two from the fastest machine, so one
// failure proves nothing. A setting is ruled out when it fails twice.
export class Governor {
  private window: number[] = []
  /** Time left to ignore, in ms, while shaders and textures settle. */
  private skip = 600
  private elapsed = 0
  private calm = 0
  private bad = 0
  private misses = qualities.map(() => 0)
  /** The setting before a run of drops, and the frame time it had. */
  private origin?: { tier: number; median: number }
  private settled = false
  constructor(public tier: number) {}

  /** The cheapest setting that has failed twice, or -1. */
  get failed() {
    return this.misses.findLastIndex((n) => n > 1)
  }

  /** Call once per refresh. Returns a new tier when it should change. */
  tick(dt: number): number | undefined {
    // A hidden tab, a debugger or a file load says nothing about the GPU.
    if (!(dt > 0) || dt > 400) {
      this.window = []
      this.elapsed = 0
      this.skip = Math.max(this.skip, 200)
      return
    }
    if (this.skip > 0) {
      this.skip -= dt
      return
    }
    // About a second either way, so a very slow machine does not wait for
    // dozens of frames it can barely draw.
    this.window.push(dt)
    this.elapsed += dt
    if (this.window.length < 45 && (this.elapsed < 900 || this.window.length < 6)) return
    const sorted = this.window.sort((a, b) => a - b)
    const median = sorted[sorted.length >> 1]
    const late = sorted.filter((t) => t > 1.5 * budget).length / sorted.length
    const total = this.elapsed
    this.window = []
    this.elapsed = 0
    if (median > smooth || late > 0.22) {
      this.calm = 0
      // Act at once when it is hopeless. Otherwise wait for a second opinion.
      if (++this.bad > 1 || median > 4.2 * budget) return this.down(median)
      return
    }
    this.bad = 0
    this.calm += total
    const up = this.tier - 1
    if (up < 0 || this.settled || this.misses[up] > 1) return
    if (this.calm > patience[this.misses[up]]) return this.move(up)
  }

  private down(median: number) {
    if (this.settled) return
    this.origin ??= { tier: this.tier, median }
    this.misses[this.tier]++
    if (this.tier < bottom) {
      // Vsync rounds a frame up to whole refreshes. One missed refresh can be
      // a near miss, so take a single step for it.
      const step = median < 2.2 * budget ? 1 : median < 4.2 * budget ? 2 : bottom
      return this.move(Math.min(bottom, this.tier + step))
    }
    // Nothing helped, so pixels were never the problem: a 50 Hz display, a
    // power saver or a busy processor. Go back to the better picture and stay.
    if (median < 45 && median > 0.93 * this.origin.median) {
      this.settled = true
      return this.move(this.origin.tier)
    }
  }

  private move(tier: number) {
    this.tier = tier
    this.calm = this.bad = 0
    this.skip = 350
    return tier
  }
}

const key = 'armlab.quality'
const day = 24 * 3600 * 1000

/** The cheapest setting that failed twice here in the last day, or -1. Every
 * visit still times its first frame, so nothing else needs to be kept. */
export function ruledOut(now = Date.now()) {
  try {
    const { slow, at } = JSON.parse(localStorage.getItem(key) ?? '{}')
    return now - at < day ? qualities.findIndex((q) => q.name === slow) : -1
  } catch {
    return -1
  }
}
export function ruleOut(failed: number, now = Date.now()) {
  if (failed < 0) return
  try {
    localStorage.setItem(key, JSON.stringify({ slow: qualities[failed].name, at: now }))
  } catch {
    /* Private windows find out again next time. */
  }
}
