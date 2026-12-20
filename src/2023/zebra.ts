import { zebraData, zebraHz } from './zebraData'

// The six tracks share a clock. Open the default replay on the 54.6 s crossing.
// Mirror the control sequence at both ends so even the reversals are C².
const phase = 1.8
export const zebraMatches = zebraData.map(({ match, start, end, teams, controls }) => {
  const period = (2 * (controls[0].length / 3 - 1)) / zebraHz
  return {
    match,
    url: `https://www.thebluealliance.com/match/${match}`,
    start,
    end,
    teams,
    period,
    pose: (index: number, seconds: number) => sample(controls[index], seconds, period),
  }
})

// Blue 2075 is first in the default lineup. Keep the original five-track API.
const { match, url, start, end, teams, period, pose } = zebraMatches[0]
export const zebraSource = { match, url, start, end }
export const zebraPeriod = period
export const zebraTeams = teams.slice(1)
export const zebraPose = (index: number, seconds: number) => pose(index + 1, seconds)

function sample(track: number[], seconds: number, period: number) {
  const last = track.length / 3 - 1
  const tick = ((((seconds + phase) % period) + period) % period) * zebraHz
  const forward = tick <= last
  const t = forward ? tick : 2 * last - tick
  const i = Math.min(last - 1, Math.floor(t))
  const u = t - i,
    v = 1 - u
  const b = i * 3,
    c = b + 3
  const a = i === 0 ? c : b - 3,
    d = i === last - 1 ? b : c + 3

  // Uniform cubic B-spline and its analytic time derivative. At the two
  // turnarounds the neighboring controls coincide, so velocity goes to zero.
  const h0 = v ** 3,
    h1 = 4 - 6 * u * u + 3 * u ** 3
  const h2 = 4 - 6 * v * v + 3 * v ** 3,
    h3 = u ** 3
  const rate = (forward ? zebraHz : -zebraHz) / 2000
  function position(k: number) {
    return (h0 * track[a + k] + h1 * track[b + k] + h2 * track[c + k] + h3 * track[d + k]) / 6000
  }
  function velocity(k: number) {
    return (
      rate *
      (v * v * (track[b + k] - track[a + k]) +
        (1 + 2 * u * v) * (track[c + k] - track[b + k]) +
        u * u * (track[d + k] - track[c + k]))
    )
  }
  return { x: position(0), z: position(1), yaw: position(2), vx: velocity(0), vz: velocity(1) }
}
