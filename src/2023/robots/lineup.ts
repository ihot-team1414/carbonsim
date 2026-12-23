// Which real robots play. Everything is worked out from the match itself, so
// the server, every player and a replay agree without sending anything extra.
import type { RobotSpec } from '../../../shared/robot'
import { robots } from './index'

/** Robots that can collect and score both pieces at every level. */
const allRounders = [2910, 2930, 971, 2614, 6036, 1727, 695, 125]
/** 3494 cannot reach a high cone, and 1561 only takes cubes from the carpet. */
const specialists = [3494, 1561]

function shuffle<T>(list: readonly T[], seed: string) {
  let state = 2166136261
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619)
  const random = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const next = [...list]
  for (let i = next.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next
}

/** Six different robots for the seats that nobody takes, blue first. 2910 is
 * always one of them, and no alliance gets both specialists. */
export function lineup(matchId = ''): RobotSpec[] {
  const [star, ...others] = allRounders
  const five = shuffle([...others, ...specialists], matchId).slice(0, 5)
  const seats = shuffle([star, ...five], matchId + ' seats')
  const [a, b] = specialists.map((team) => seats.indexOf(team))
  if (a >= 0 && b >= 0 && a < 3 === b < 3) {
    const other = (b + 3) % 6
    ;[seats[b], seats[other]] = [seats[other], seats[b]]
  }
  return seats.map((team) => robots[team])
}

/** Team numbers to show for a recording of version 1, whose empty seats carry
 * the numbers of a recorded match. Newer ones name their own cast. */
export function shownTeams(
  { teams, matchId }: { teams: readonly number[]; matchId?: string },
  recorded: readonly { team: number }[],
) {
  const cast = lineup(matchId)
  return teams.map((team, i) => (team === recorded[i].team ? cast[i].team : team))
}

/** A robot for each recorded team. A team whose CAD is here drives its own. */
export function standIns(teams: readonly number[]): RobotSpec[] {
  const own = new Set(teams.filter((team) => robots[team]))
  const spare = shuffle([...allRounders, ...specialists], teams.join()).filter((t) => !own.has(t))
  return teams.map((team) => robots[team] ?? robots[spare.shift()!])
}
