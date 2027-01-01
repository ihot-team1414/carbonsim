import type { Stance } from '../physics/rigid'

/** Swerve module order from drive.ts, X forward, Z right. */
export const corners = ['Rear left', 'Rear right', 'Front left', 'Front right'] as const

/** Wheel clearance is relative to the surface below. Pitch and roll are the
 * whole lean of the chassis, ramps included. */
export type SupportReading = Readonly<{
  phase: Stance['phase']
  drive: number
  bodyNormal: number
  pitch: number
  roll: number
  loads: readonly number[]
  gaps: readonly number[]
}>
export type SupportTrace = {
  rate: number
  firstStep: number
  samples: readonly SupportReading[]
}

export function supportReading(state: Stance): SupportReading {
  const { phase, drive, bodyNormal, pitch, roll, wheels } = state
  return Object.freeze({
    phase,
    drive,
    bodyNormal,
    pitch,
    roll,
    loads: Object.freeze(wheels.map((w) => w.normal)),
    gaps: Object.freeze(wheels.map((w) => w.gap)),
  })
}

export function supportCsv({ rate, firstStep, samples }: SupportTrace) {
  const header = ['time_s', 'phase', 'drive_fraction', 'frame_N', 'pitch_rad', 'roll_rad']
  for (const corner of corners) {
    const name = corner.toLowerCase().replace(' ', '_')
    header.push(name + '_N', name + '_gap_m')
  }
  const rows = [header.join(',')]
  for (const [i, sample] of samples.entries()) {
    const { phase, drive, bodyNormal, pitch, roll, loads, gaps } = sample
    const row = [(firstStep + i) / rate, phase, drive, bodyNormal, pitch, roll]
    for (let k = 0; k < corners.length; k++) row.push(loads[k], gaps[k])
    rows.push(row.join(','))
  }
  return rows.join('\n')
}
