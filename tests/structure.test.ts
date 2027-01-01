import { expect, test } from 'bun:test'
import { materials } from '../shared/materials'
import {
  frcTubes,
  rectangle,
  roundSection,
  structuralMaterials,
  type Section,
} from '../shared/materials/structure'

// Absolute decimal-place checks can round both a good and a bad m⁴ result to zero.
function close(actual: number, expected: number, tolerance = 1e-11) {
  expect(Math.abs(actual / expected - 1), `${actual} vs ${expected}`).toBeLessThan(tolerance)
}

test('stock labels resolve to contact surfaces and strengths use Pa', () => {
  for (const stock of Object.values(structuralMaterials)) {
    expect(materials[stock.surface]).toBeDefined()
    expect(stock.source.length).toBeGreaterThan(0)
    for (const value of [
      stock.density,
      stock.shear,
      stock.young,
      stock.yieldStress,
      stock.ultimateStress,
    ]) {
      expect(Number.isFinite(value) && value > 0, stock.name).toBeTrue()
    }
    expect(stock.shear).toBeLessThan(stock.young)
    expect(stock.yieldStress).toBeLessThanOrEqual(stock.ultimateStress)
    expect(stock.ultimateStress).toBeLessThan(stock.young)
  }
  const { polycarbonate, aluminum5052, aluminum6061, aluminum7075, steel } = structuralMaterials
  expect(polycarbonate.density).toBe(1200)
  expect(polycarbonate.yieldStress).toBe(62.5e6)
  expect(polycarbonate.ultimateStress).toBe(65e6)
  expect(aluminum5052.yieldStress).toBe(195e6)
  expect(aluminum6061.yieldStress).toBe(276e6)
  expect(aluminum7075.yieldStress).toBe(503e6)
  expect(steel.density).toBe(7850)
})

test('10 N at the end of a 230 mm polycarbonate cantilever bends about the opposite axis', () => {
  // In mm and N, I_z = 10 × 20³ / 12, M_z = 2300, E = 2300 N/mm².
  const bar = rectangle(0.02, 0.01)
  const e = structuralMaterials.polycarbonate.young
  expect(bar.shape).toBe('rectangle')
  close(bar.area, 200e-6)
  close(bar.y, 0.01)
  close(bar.z, 0.005)
  close(bar.iz, (20000 / 3) * 1e-12)
  close(bar.iy, (5000 / 3) * 1e-12)
  close((10 * 0.23 ** 3) / (3 * e * bar.iz), 0.002645)
  close((10 * 0.23 * bar.y) / bar.iz, 3.45e6)
  close((10 * 0.23 ** 3) / (3 * e * bar.iy), 0.01058)
  close((10 * 0.23 * bar.z) / bar.iy, 6.9e6)
})

test('a 50 × 26 × 2 mm box uses net bending properties and closed-wall torsion', () => {
  // Subtract a 46 × 22 opening. The 48 × 24 midline encloses 1152 mm²
  // with perimeter 144 mm. J = (144 × 2³)/3 + 4 × 1152² × 2/144.
  const box = rectangle(0.05, 0.026, 0.002)
  close(box.area, 288e-6)
  close(box.iy, 32416e-12)
  close(box.iz, 92384e-12)
  close(box.torsion, 74112e-12)
  close(box.torsionModulus, (74112 / 18) * 1e-9)
  close(box.y, 0.025)
  close(box.z, 0.013)
})

test('closed-wall stiffness approaches independent warping solutions for thin and thick FRC tubes', () => {
  // Bilinear elements on one quadrant, zero warping on the symmetry axes.
  // See docs/kickoff/structure.md for mesh convergence and approximation limits.
  close(frcTubes['2x1x1/16'].torsion, 6.09664e-8, 0.02)
  close(frcTubes['1x1x1/8'].torsion, 3.75447e-8, 0.05)
})

test('solid rectangle twist and peak shear agree with USAF Stress Analysis Manual table 1-14', () => {
  // Allow one unit in the last tabulated digit. At 10:1 the handbook
  // gives 0.313 for both coefficients, the series gives 0.312325.
  for (const [aspect, alpha, beta] of [
    [1, 0.208, 0.141],
    [1.5, 0.231, 0.196],
    [1.75, 0.239, 0.214],
    [2, 0.246, 0.229],
    [2.5, 0.258, 0.249],
    [3, 0.267, 0.263],
    [4, 0.282, 0.281],
    [6, 0.299, 0.299],
    [8, 0.307, 0.307],
    [10, 0.313, 0.313],
  ]) {
    const short = 0.006
    const long = aspect * short
    const bar = rectangle(long, short)
    expect(Math.abs(bar.torsionModulus / (long * short ** 2) - alpha)).toBeLessThan(0.001)
    expect(Math.abs(bar.torsion / (long * short ** 3) - beta)).toBeLessThan(0.001)
    expect(bar.torsion).toBeLessThan(bar.iy + bar.iz)
  }
})

test('round shaft and tube obey the polar moment and outer radius stress law', () => {
  // I = π(10⁴ − 8⁴)/4 mm⁴ for the tube. A 1 N·m torque is 1000 N·mm.
  for (const [section, area, i] of [
    [roundSection(0.02), 100, 2500],
    [roundSection(0.02, 0.002), 36, 1476],
  ] as const) {
    expect(section.shape).toBe('round')
    close(section.y, 0.01)
    close(section.z, 0.01)
    close(section.area, Math.PI * area * 1e-6)
    close(section.iy, Math.PI * i * 1e-12)
    close(section.iz, section.iy)
    close(section.torsion, section.iy + section.iz)
    close(1 / section.torsionModulus, ((1000 * 10) / (2 * i * Math.PI)) * 1e6)
  }
})

test('plain 2 × 1 × 1/16 in tube under 100 N at 500 mm, strong and weak directions', () => {
  const tube = frcTubes['2x1x1/16']
  const stock = structuralMaterials.aluminum6061
  // Outer 2 × 1, clear 1⅞ × ⅞ in. I_z = [2³ − (7/8)(15/8)³]/12 in⁴.
  close(tube.area, (23 / 64) * 0.0254 ** 2)
  close(tube.iz, ((8 - (7 / 8) * (15 / 8) ** 3) / 12) * 0.0254 ** 4)
  close(stock.density * tube.area, 0.6260068125)
  close((100 * 0.5 ** 3) / (3 * stock.young * tube.iz), 0.000787926419, 1e-8)
  close((100 * 0.5 ** 3) / (3 * stock.young * tube.iy), 0.00236429644, 1e-8)
  close((100 * 0.5 * tube.y) / tube.iz, 16.402926e6, 1e-8)
  close((stock.yieldStress * tube.iz) / (0.5 * tube.y), 1682.62661, 1e-8)
  const roller = frcTubes['round1x1/16']
  close(roller.area, (Math.PI / 4) * (1 - (7 / 8) ** 2) * 0.0254 ** 2)
})

test('similar sections scale by length, area, section modulus and fourth powers', () => {
  const dimensions = { y: 1, z: 1, area: 2, torsionModulus: 3, iy: 4, iz: 4, torsion: 4 }
  for (const make of [
    (s: number) => rectangle(0.04 * s, 0.01 * s),
    (s: number) => rectangle(0.04 * s, 0.01 * s, 0.0005 * s),
    (s: number) => roundSection(0.02 * s),
    (s: number) => roundSection(0.02 * s, 0.002 * s),
  ]) {
    const base = make(1)
    for (const scale of [0.01, 0.3, 2, 10]) {
      const scaled = make(scale)
      for (const key of Object.keys(dimensions) as (keyof typeof dimensions)[]) {
        close(scaled[key], base[key] * scale ** dimensions[key])
      }
    }
  }
})

test('turning a box interchanges moments and extreme fibres, hollowing only removes stiffness', () => {
  for (const ratio of [1, 1.25, 2, 10, 100]) {
    const h = 0.02
    const w = h / ratio
    let previous: Section | undefined
    for (const fraction of [1e-9, 0.01, 0.05, 0.2, 0.49, undefined]) {
      const wall = fraction === undefined ? undefined : fraction * w
      const box = rectangle(h, w, wall)
      const turned = rectangle(w, h, wall)
      close(turned.iy, box.iz)
      close(turned.iz, box.iy)
      close(turned.y, box.z)
      close(turned.z, box.y)
      close(turned.torsionModulus, box.torsionModulus)
      for (const key of ['area', 'iy', 'iz', 'torsion'] as const) {
        expect(box[key]).toBeGreaterThan(0)
        if (previous) expect(box[key]).toBeGreaterThanOrEqual(previous[key])
      }
      close(turned.torsion, box.torsion)
      previous = box
    }
  }
})

test('dimensions must be finite, with either a real opening or an omitted wall', () => {
  for (const invalid of [0, -0.01, NaN, Infinity, -Infinity]) {
    expect(() => rectangle(invalid, 0.03)).toThrow(RangeError)
    expect(() => rectangle(0.03, invalid)).toThrow(RangeError)
    expect(() => roundSection(invalid)).toThrow(RangeError)
  }
  for (const wall of [0, -0.01, NaN, Infinity, 0.005, 0.008]) {
    expect(() => rectangle(0.01, 0.03, wall)).toThrow(RangeError)
    expect(() => rectangle(0.03, 0.01, wall)).toThrow(RangeError)
    expect(() => roundSection(0.01, wall)).toThrow(RangeError)
  }
  for (const size of [1e-100, 1e100]) {
    expect(() => rectangle(size, size)).toThrow(RangeError)
    expect(() => rectangle(size, size, size / 8)).toThrow(RangeError)
    expect(() => roundSection(size)).toThrow(RangeError)
  }
})
