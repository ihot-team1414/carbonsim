import { stallTime, treadStalled } from '../physics/rigid/wheels'

/** Follow a particular piece and shaft through consecutive loaded ticks. */
export type SlowRoller = { piece: number; index: number; step: number; sustained: boolean }
export function slowRollers(
  step: number,
  rate: number,
  previous: readonly SlowRoller[] | undefined,
  shafts: readonly { speed: number }[],
  pressed: readonly { piece: number; rollers: readonly number[] }[],
  requested: readonly number[],
  measured: readonly number[],
) {
  let slow: SlowRoller[] | undefined
  for (const { piece, rollers } of pressed) {
    for (let index = 0; index < rollers.length; index++) {
      if (!treadStalled(rollers[index], requested[index], measured[index], shafts[index].speed))
        continue
      const start = previous?.find((s) => s.piece === piece && s.index === index)?.step ?? step
      slow ??= []
      slow.push({ piece, index, step: start, sustained: step - start + 1 >= stallTime * rate })
    }
  }
  return slow
}

/** A snapshot in robot shaft order. Row i was measured at (firstStep + i) / rate seconds. */
export type RollerTrace = {
  rate: number
  firstStep: number
  names: readonly string[]
  /** Total normal force on each shaft across all pressed pieces, N. */
  loads: readonly (readonly number[])[]
  /** Measured tread speed, m/s. Positive is inward. */
  speeds: readonly (readonly number[])[]
}

/** time_s, then roller_1_<id>_force_N, roller_1_<id>_speed_m_s, etc.
 *  The one-based prefix keeps headers unique and safe for spreadsheets even
 *  when edited shaft IDs contain formulas, delimiters or line breaks. */
export function rollerCsv({ rate, firstStep, names, loads, speeds }: RollerTrace): string {
  const headers = ['time_s']
  names.forEach((name, i) => {
    const id = name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')
    const shaft = `roller_${i + 1}${id ? '_' + id : ''}`
    headers.push(shaft + '_force_N', shaft + '_speed_m_s')
  })
  const rows = [headers.join(',')]
  for (let i = 0; i < loads.length; i++) {
    const row = [(firstStep + i) / rate]
    for (let j = 0; j < names.length; j++) row.push(loads[i][j], speeds[i][j])
    rows.push(row.join(','))
  }
  return rows.join('\n')
}
