import { zebraData } from './zebraData'

/** Owner of each physical column (node ID % 9), across all three rows. */
export type GridAgreement = readonly number[]

// 2023 Einstein Zebra scouting by semifinal, then team. Count one sustained
// own-grid stop per return trip, in physical columns [0–2, 3–5, 6–8].
// Tags cannot confirm a score. See tests/agreement.test.ts for extraction
// from the full public tracks, including partial lineups.
type Visits = readonly [number, number, number]
// prettier-ignore
const scouting: Readonly<Record<number, Readonly<Record<number, Visits>>>> = {
  2: { 4096: [1, 3, 0], 461: [2, 3, 1], 1678: [2, 4, 3] },
  4: {
    2075: [0, 3, 7], 973: [2, 6, 0], 9312: [7, 0, 0],
    870: [6, 2, 0], 125: [2, 4, 3], 5460: [1, 3, 5],
  },
  5: {
    1678: [0, 2, 6], 461: [3, 3, 1], 59: [6, 1, 0],
    8085: [5, 1, 0], 6328: [0, 5, 4], 972: [0, 0, 1],
  },
  6: {
    2075: [0, 2, 8], 973: [5, 5, 0], 4607: [6, 0, 0],
    5419: [3, 4, 0], 3655: [1, 4, 1], 6672: [1, 3, 5],
  },
  7: { 4096: [1, 0, 0], 1746: [4, 2, 0], 3184: [1, 2, 4] },
  8: {
    5460: [0, 2, 6], 125: [2, 4, 3], 870: [5, 2, 0],
    818: [6, 0, 0], 148: [1, 7, 0], 6329: [0, 2, 7],
  },
  9: {
    2075: [0, 3, 6], 973: [3, 3, 1], 4607: [5, 1, 0],
    4329: [3, 1, 0], 1746: [2, 4, 0], 3184: [0, 2, 7],
  },
  10: {
    1678: [2, 4, 4], 461: [1, 4, 4], 3476: [4, 1, 0],
    870: [5, 2, 0], 125: [2, 5, 2], 5460: [1, 6, 2],
  },
  11: { 6329: [0, 0, 8], 148: [1, 8, 0], 818: [7, 0, 0] },
  12: {
    2075: [0, 3, 7], 973: [1, 5, 1], 4607: [6, 0, 0],
    870: [6, 1, 0], 125: [1, 5, 3], 5460: [0, 3, 5],
  },
}

export function priorGridVisits(recording: string, team: number): Visits {
  // Playback order starts with SF6. The numeric semifinal determines what
  // the drive teams could have seen before this match.
  const before = Number(/^2023cmptx_sf(\d{1,2})m1$/.exec(recording)?.[1] ?? 0)
  const counts: [number, number, number] = [0, 0, 0]
  for (let round = 1; round < before; round++) {
    const visits = scouting[round]?.[team]
    if (!visits) continue
    for (let i = 0; i < 3; i++) counts[i] += visits[i]
  }
  return Object.freeze(counts)
}

// A contiguous section gives each team two cone columns, one cube column,
// and the shortest possible span. Only two boundaries are shared. List
// roster order first, then single swaps, then rotations for a stable fallback.
const orders = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [2, 1, 0],
  [1, 2, 0],
  [2, 0, 1],
]

export function gridAgreement(recording: string, replace: number): GridAgreement {
  const roster = zebraData.find((m) => m.match === recording)?.teams
  if (!roster) throw Error('Unknown recording.')
  const slot = roster.find((t) => t.team === replace)
  if (!slot) throw Error('Team is not in the selected match.')
  // Mirroring a red substitution reflects X alone. Z and column order stay fixed.
  const teams = roster.filter((t) => t.alliance === slot.alliance).map((t) => t.team)
  const us = teams.indexOf(replace)
  const history = teams.map((team) => priorGridVisits(recording, team))
  const choices = orders.map((order) => {
    const [a, b] = order.flatMap((i, section) => (i === us ? [] : [history[i][section]]))
    return {
      order,
      covered: a + b,
      smaller: Math.min(a, b),
      inherited: history[us][order.indexOf(us)],
    }
  })
  // Keep the most partner visits. On ties protect the less-served partner,
  // then let 1414 take the outgoing team's familiar section.
  choices.sort(
    (a, b) => b.covered - a.covered || b.smaller - a.smaller || b.inherited - a.inherited,
  )
  return Object.freeze(
    choices[0].order.flatMap((i) => {
      const owner = i === us ? 1414 : teams[i]
      return [owner, owner, owner]
    }),
  )
}
