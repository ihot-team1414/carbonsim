// World metres. The CAD origin is the midpoint of the white centerline.
// Measure to the inside faces of the alliance walls and guardrail panels.
export const FIELD_CENTER_X = -5.3226
export const FIELD_CENTER_Z = 1.2602
export const FIELD_MIN_X = FIELD_CENTER_X - 8.270526
export const FIELD_MAX_X = FIELD_CENTER_X + 8.270526
export const FIELD_MIN_Z = FIELD_CENTER_Z - 4.008088
export const FIELD_MAX_Z = FIELD_CENTER_Z + 4.008088

// Origins of the assemblies in tools/pack.py. The double substation's
// fixed frame is 284 mm offset from the first extended shelf in the pack.
export const GRID = 1.57
export const HIGH_X = FIELD_CENTER_X - 7.914
export const HIGH_Z = FIELD_CENTER_Z + 1.9144
export const LOW_X = FIELD_CENTER_X - 5.9555
/** Where the chassis stands to that. Carbon's wrist drive sticks out 2 cm on one
 *  side, and the opening is hardly wider than the hand. Metres along X. */
export const chuteStance = -0.01
export const LOW_Z = FIELD_CENTER_Z + 4.09

// GE-23321 decks and GE-23347 guards in the 2023 field assembly.
export const stations = (['blue', 'red'] as const).map((alliance, i) => ({
  alliance,
  x: (i ? -4.384326 : 4.384326) + FIELD_CENTER_X,
  z: FIELD_CENTER_Z - 1.264507,
  halfLength: 0.9668,
  halfWidth: 1.235075,
  guardHalfLength: 0.6604,
}))
