/**
 * Lower triangle of the symmetric effective mass matrix, in a band. A chain
 * ordered from root to tip only needs twelve entries per row. Factor once per
 * timestep size and set of intact members, then solve in place each tick.
 */
export class FrameMatrix {
  private readonly entries: Float64Array

  constructor(
    private readonly size: number,
    private readonly width: number,
  ) {
    this.entries = new Float64Array(size * width)
  }

  /** Caller supplies each lower triangular entry once, including the diagonal. */
  add(i: number, j: number, value: number) {
    this.entries[i * this.width + i - j] += value
  }

  factor() {
    const { size, width, entries: l } = this
    for (let i = 0; i < size; i++) {
      const first = Math.max(0, i - width + 1)
      const row = i * width
      for (let j = first; j <= i; j++) {
        const other = j * width
        let value = l[row + i - j]
        for (let k = first; k < j; k++) value -= l[row + i - k] * l[other + j - k]
        if (i === j) {
          if (!(value > 0) || !Number.isFinite(value))
            throw new RangeError('Frame mass or stiffness is singular or out of range')
          l[row] = Math.sqrt(value)
        } else l[row + i - j] = value / l[other]
      }
    }
  }

  solve(rhs: Float64Array) {
    const { size, width, entries: l } = this
    for (let i = 0; i < size; i++) {
      const row = i * width
      let value = rhs[i]
      for (let j = Math.max(0, i - width + 1); j < i; j++) value -= l[row + i - j] * rhs[j]
      rhs[i] = value / l[row]
    }
    for (let i = size - 1; i >= 0; i--) {
      const row = i * width
      const value = (rhs[i] /= l[row])
      for (let j = Math.max(0, i - width + 1); j < i; j++) rhs[j] -= l[row + i - j] * value
    }
  }
}
