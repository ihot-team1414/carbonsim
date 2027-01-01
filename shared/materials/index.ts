// Dry contact presets. No scene, solver initialization or season registry is needed.
// See docs/architecture/materials.md for the measurements and the limits of the fit.
import type { Elastic, Material, Skin } from '../physics/rigid'
import type { Roller } from '../robot'

type Wheel = Pick<Roller, 'stiffness' | 'friction'>

export type MaterialProfile = {
  name: string
  /** Base colour as 0xRRGGBB in sRGB. The two finish parameters run from 0 to 1. */
  color: number
  metalness: number
  roughness: number
  /** Sliding friction and normal rebound speed ratio against reference carpet. */
  material: Material
  /** Dimensionless multipliers when this is a fixture or a robot link. */
  surface: Material
  /** Local wheel contact. N/m per wheel, m to double resistance, s of relaxation. */
  skin: Required<Skin>
  /** Radial stiffness per wheel in N/m and direct tread friction against a piece. */
  wheel?: Wheel
  /** Bending of solid round stock. Moduli in Pa and recovery time in seconds. */
  elastic?: Elastic
  /** Basis for the preset. Unmeasured contact and finish values are estimates. */
  source: string
}

type Pair = [friction: number, restitution: number]

// Piece coefficients are relative to carpet. Fixture multipliers compare the
// same piece on two surfaces. A smooth guide can reduce grip and increase bounce.
function profile(
  name: string,
  [color, metalness, roughness]: [color: number, metalness: number, roughness: number],
  [friction, restitution]: Pair,
  [slide, bounce]: Pair,
  [stiffness, firm, relaxation]: [newtonsPerMetre: number, firmMm: number, relaxationMs: number],
  source = 'Dry contact estimate',
): MaterialProfile {
  return {
    name,
    color,
    metalness,
    roughness,
    material: { friction, restitution },
    surface: { friction: slide, restitution: bounce },
    skin: { stiffness, firm: firm / 1000, relaxation: relaxation / 1000 },
    source,
  }
}

const field = 'FIRST field construction, estimated contact'
const carbon = 'Carbon contact model, estimated'
const encore = 'Encore contact model, estimated'
const noteFoam = { young: 0.5e6, relaxation: 0.003 }

export const materials = {
  // Field and robot stock. Carpet is exactly neutral, as in emptyField.
  carpet: profile(
    'Low-pile field carpet',
    [0x56585a, 0, 0.98],
    [0.75, 0.12],
    [1, 1],
    [9000, 8, 12],
    'FIRST Neyland II 20, reference floor',
  ),
  gaffer: profile(
    'Cloth field tape',
    [0xe4e2d7, 0, 0.84],
    [0.62, 0.15],
    [0.84, 0.98],
    [14000, 8, 9],
    field,
  ),
  aluminum: profile(
    'Brushed aluminum',
    [0xdce0e3, 0.94, 0.32],
    [0.4, 0.24],
    [0.55, 1.05],
    [60000, 10, 3],
    field,
  ),
  steel: profile('Steel', [0xd2d3d3, 0.96, 0.34], [0.44, 0.22], [0.6, 1.08], [60000, 9, 2], field),
  polycarbonate: profile(
    'Clear polycarbonate',
    [0xd8ebf5, 0, 0.16],
    [0.46, 0.31],
    [0.55, 1.04],
    [35000, 12, 5],
    field,
  ),
  thinPolycarbonate: profile(
    'Polycarbonate · thin panel (3 mm)',
    [0xd8ebf5, 0, 0.16],
    [0.46, 0.31],
    [0.55, 1.04],
    [35000, 12, 5],
    'FIRST GE-26329. Effective rebound with Fuel measured on installed sheets, other contacts estimated.',
  ),
  acrylic: profile('Clear acrylic', [0xe4f5f6, 0, 0.09], [0.41, 0.34], [0.5, 1.06], [45000, 10, 4]),
  hdpe: profile('HDPE sheet', [0xe7e5dd, 0, 0.53], [0.4, 0.26], [0.46, 0.98], [24000, 14, 7]),
  thinHdpe: profile(
    'HDPE · thin panel (¼ inch)',
    [0xe7e5dd, 0, 0.53],
    [0.4, 0.26],
    [0.46, 0.98],
    [24000, 14, 7],
    'FIRST GE-26333. Estimated Fuel rebound on a mounted deck, other contacts estimated.',
  ),
  texturedHdpe: profile(
    'HDPE · orange-peel finish',
    [0xe7e5dd, 0, 0.66],
    [0.4, 0.26],
    [0.46, 0.98],
    [24000, 14, 7],
    'FIRST 2026 §5.5, textured board. Estimated dry contact before piece calibration.',
  ),
  uhmw: profile('UHMW slide strip', [0xf2efe5, 0, 0.49], [0.29, 0.2], [0.3, 0.93], [28000, 12, 7]),
  acetal: profile(
    'Acetal (Delrin)',
    [0xebe9e3, 0, 0.39],
    [0.32, 0.22],
    [0.35, 0.96],
    [34000, 11, 5],
    'Dry acetal sleeve, estimated contact',
  ),
  pvc: profile('Rigid PVC', [0xe9ebee, 0, 0.38], [0.45, 0.3], [0.58, 1.02], [32000, 12, 5]),
  plywood: profile(
    'Bare plywood',
    [0xc99b63, 0, 0.78],
    [0.56, 0.21],
    [0.82, 0.94],
    [30000, 12, 7],
    field,
  ),
  abs: profile('Molded ABS', [0x393c42, 0, 0.43], [0.47, 0.29], [0.58, 1], [28000, 12, 6]),
  printed: profile(
    'Printed plastic',
    [0x15161a, 0, 0.62],
    [0.52, 0.24],
    [0.7, 0.96],
    [18000, 14, 8],
  ),
  pin: profile(
    'Smooth scoring pin',
    [0xcaced1, 0.85, 0.29],
    [0.4, 0.2],
    [0.25, 0.6],
    [60000, 9, 3],
    carbon,
  ),
  chute: profile(
    'Low-friction chute',
    [0xb8c1ca, 0.75, 0.35],
    [0.35, 0.2],
    [0.28, 0.8],
    [40000, 10, 5],
    carbon,
  ),
  granite: profile(
    'Polished granite',
    [0xa8a6a1, 0, 0.25],
    [0.5, 0.22],
    [0.53, 1.08],
    [60000, 9, 2],
    'ITF ball rebound test surface, estimated multiplier',
  ),

  // The wheel assembly sets its spring rate. Shaft radius, width, spacing,
  // speed, gearing and motor pull stay on the robot.
  rubber: profile(
    'Solid rubber',
    [0x111113, 0, 0.82],
    [0.95, 0.52],
    [1.22, 0.86],
    [20000, 12, 10],
    carbon,
  ),
  tread: {
    ...profile(
      'Rubber roller tread',
      [0x202126, 0, 0.8],
      [1, 0.46],
      [1.35, 0.78],
      [8000, 14, 9],
      carbon,
    ),
    wheel: { stiffness: 3000, friction: 0.9 },
  },
  compliantWheel: {
    ...profile(
      'Compliant intake wheel',
      [0x398852, 0, 0.74],
      [1.04, 0.4],
      [1.4, 0.72],
      [1800, 24, 11],
      'Estimate from practice robot intakes',
    ),
    wheel: { stiffness: 1800, friction: 1.2 },
  },
  hardWheel: {
    ...profile(
      'Hard urethane wheel',
      [0x4763a4, 0, 0.58],
      [0.86, 0.58],
      [1.18, 0.92],
      [18000, 12, 6],
    ),
    wheel: { stiffness: 18000, friction: 0.82 },
  },
  sleeve: {
    ...profile(
      'Grippy sleeve on tube',
      [0x26272a, 0, 0.79],
      [0.96, 0.3],
      [1.32, 0.86],
      [60000, 9, 5],
      encore,
    ),
    wheel: { stiffness: 60000, friction: 1.1 },
  },
  flywheel: {
    ...profile(
      'Soft shooter wheel',
      [0xd5a240, 0, 0.72],
      [1, 0.36],
      [1.36, 0.7],
      [600, 18, 10],
      encore,
    ),
    wheel: { stiffness: 600, friction: 1.1 },
  },
  bumper: profile(
    'Fabric over bumper foam',
    [0xad242e, 0, 0.96],
    [0.64, 0.16],
    [0.9, 0.47],
    [4800, 26, 16],
    field,
  ),
  vinyl: profile(
    'Flexible vinyl',
    [0x5276b8, 0, 0.36],
    [0.59, 0.32],
    [0.7, 1],
    [4500, 22, 11],
    encore,
  ),
  nylon: profile('Woven nylon', [0xb6bcc2, 0, 0.86], [0.5, 0.13], [0.73, 0.72], [9000, 14, 9]),
  cloth: profile('Canvas', [0xcebb9c, 0, 0.95], [0.63, 0.1], [0.9, 0.58], [5500, 16, 13]),
  net: profile(
    'Tensioned net',
    [0xe4e1d6, 0, 0.92],
    [0.64, 0.08],
    [0.94, 0.21],
    [420, 80, 26],
    'Estimated backstop loss, rigid contact envelope',
  ),
  felt: profile('Tennis felt', [0xcadd45, 0, 0.98], [0.69, 0.16], [0.97, 0.68], [7000, 10, 12]),
  foam: {
    ...profile(
      'Soft polyurethane foam',
      [0xd6c19a, 0, 0.94],
      [0.66, 0.16],
      [1.05, 0.34],
      [2500, 30, 18],
    ),
    elastic: { young: 0.08e6, relaxation: 0.008 },
  },
  polyethylene: {
    ...profile(
      'Polyethylene foam noodle',
      [0x2f7df6, 0, 0.9],
      [0.6, 0.2],
      [0.96, 0.53],
      [12000, 22, 10],
      'Bench foam rod estimate',
    ),
    elastic: { young: 0.4e6, relaxation: 0.003 },
  },
  foamBall: profile(
    'Soft foam ball',
    [0xd8e34b, 0, 0.86],
    [0.7, 0.5],
    [1.05, 0.6],
    [1500, 30, 10],
    'Bench foam ball estimate',
  ),
  tennis: profile(
    'Type 2 tennis ball',
    [0xd7ee3b, 0, 0.96],
    [0.68, 0.72],
    [0.97, 0.78],
    [23000, 12, 4],
    'ITF Type 2 rebound on granite, estimated felt grip and local spring',
  ),

  // Finished pieces combine the cover and its backing. These entries do not
  // supply a shape, mass, moment of inertia, air drag or scoring behaviour.
  powerCube: profile(
    'Power Cube · nylon over crate',
    [0xffcf17, 0, 0.89],
    [0.52, 0.16],
    [0.76, 0.65],
    [16000, 15, 10],
    'FIRST 2018 §3.8, HDPE and 600D nylon, estimated contact',
  ),
  hatch: profile(
    'Hatch Panel · loop tape rim',
    [0xf2c638, 0, 0.41],
    [0.62, 0.18],
    [0.89, 0.68],
    [22000, 10, 8],
    'FIRST 2019 fig. 4-31, polycarbonate and SJ3571 tape, estimated contact',
  ),
  cargo2019: profile(
    'Cargo · rubber playground ball',
    [0xed6422, 0, 0.78],
    [0.82, 0.67],
    [1.18, 0.82],
    [3000, 52, 9],
    'FIRST 2019 fig. 4-30, textured rubber, estimated contact',
  ),
  powerCell: profile(
    'Power Cell · coated foam',
    [0xf5d934, 0, 0.68],
    [0.72, 0.54],
    [1.08, 0.65],
    [2000, 34, 11],
    'FIRST 2020 §3.6, medium bounce Dino-Skin, estimated contact',
  ),
  cargo: profile(
    'Cargo · oversized tennis ball',
    [0x295eb8, 0, 0.97],
    [0.68, 0.91],
    [0.98, 0.89],
    [4800, 45, 5],
    'FIRST 2022 §5.7, carpet rebound fit at nominal inflation, estimated grip and squeeze',
  ),
  cone: profile(
    'Cone · hollow rubber wall',
    [0xffc20b, 0, 0.6],
    [0.65, 0.25],
    [1.08, 0.72],
    [1500, 60, 10],
    carbon,
  ),
  cube: profile(
    'Cube · fabric over air',
    [0x6a3bc9, 0, 0.85],
    [0.52, 0.45],
    [0.81, 0.65],
    [200, 50, 8],
    carbon,
  ),
  note: {
    ...profile(
      'Note · flexible foam ring',
      [0xf54e02, 0, 0.87],
      [0.55, 0.2],
      [0.94, 0.56],
      [(Math.PI / 4) * noteFoam.young * 0.05, 18, 12],
      encore,
    ),
    elastic: noteFoam,
  },
  coral: profile(
    'Coral · foam-core PVC pipe',
    [0xf1f0e8, 0, 0.39],
    [0.45, 0.3],
    [0.58, 0.97],
    [14000, 10, 10],
    'FIRST 2025 §5.7.1, cellular PVC, bench pipe estimate',
  ),
  algae: profile(
    'Algae · rubber playground ball',
    [0x20a891, 0, 0.76],
    [0.84, 0.63],
    [1.18, 0.8],
    [2600, 64, 10],
    'FIRST 2025 §5.7.2, textured rubber, estimated contact',
  ),
  fuel: profile(
    'Fuel · high-density foam',
    [0xf6dc29, 0, 0.88],
    [0.7, 0.48],
    [1.04, 0.58],
    [5500, 29, 10],
    'FIRST 2026 §5.10.1 and AndyMark am-5801, estimated contact',
  ),
} satisfies Record<string, MaterialProfile>

export type MaterialId = keyof typeof materials
export const materialIds = Object.freeze(Object.keys(materials) as MaterialId[])

/** WorldSpec.surfaces. A robot can use a single entry as WorldSpec.robot. */
export const surfaces = Object.fromEntries(
  materialIds.map((id) => [id, materials[id].surface]),
) as Record<MaterialId, Material>

/** Independent copies so tuning one piece never changes the next. */
export function pieceMaterial(id: MaterialId) {
  const { material, skin } = materials[id]
  return { material: { ...material }, skin: { ...skin } }
}

/** Effective piece/fixture pair for inspecting a setup. RigidWorld already
 *  multiplies the two factors, so do not pass this result back to the world. */
export function contactMaterial(piece: MaterialId, surface: MaterialId): Material {
  const a = materials[piece].material
  const b = surfaces[surface]
  return { friction: a.friction * b.friction, restitution: a.restitution * b.restitution }
}

export type WheelMaterialId = {
  [Id in MaterialId]: (typeof materials)[Id] extends { wheel: Wheel } ? Id : never
}[MaterialId]

/** Spread into one Roller. Its friction is already the tread/piece coefficient. */
export function wheelMaterial(id: WheelMaterialId): Wheel {
  return { ...materials[id].wheel }
}
