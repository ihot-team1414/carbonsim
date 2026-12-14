// Matched release errors across several stationary and moving looks.
// Each trial integrates a free ring. Reset the body between releases.
import { STEP_SECONDS } from '../../shared/sim'
import { SPEAKERS } from '../../src/2024/field'
import { floorNote, loose, release, sampleExit, shotMargin, solveShot } from '../../src/2024/notes'
import { robot2024 } from '../../src/2024/calibration'

const trials = 400
for (const [x, z, vx, vz, omega, impulse] of [
  [2.1, 2.66, 0, 0, 0, 0],
  [2.1, 2.66, 0, 0, 1.5, 40],
  [2.1, 2.66, 2, 1.5, 0.5, 0],
  [3, 1.2, 0, 0, 0, 0],
  [4, 1.5, 0, 0, 0, 0],
  [7, 1, 0, 0, 0, 0],
  [10, 1, 0, 0, 0, 0],
  [15.3, 1.2, 0, 0, 0, 0],
]) {
  const b = { x, z, vx, vz, yaw: 0, omega, half: robot2024.halfWidth, mass: 52 }
  const sol = solveShot(b, 'blue')
  if (!sol.reachable) throw new Error('Expected a clear nominal flight')
  b.yaw = sol.yaw
  let goals = 0
  for (let seed = 0; seed < trials; seed++) {
    const n = floorNote(0, b)
    release(n, b, sol.pitch, sol.speed, sampleExit(seed, 100000, b, 'speaker', impulse))
    for (let tick = 0; tick < 180; tick++) {
      if (loose(n, 'blue', [], STEP_SECONDS) === 'speaker') {
        goals++
        break
      }
      if (n.vy < 0 && n.y < SPEAKERS.blue.y - 0.2) break
    }
  }
  console.log(
    JSON.stringify({
      x,
      z,
      vx,
      vz,
      omega,
      impulse,
      margin: shotMargin(b, 'blue', sol, impulse),
      goals,
      trials,
    }),
  )
}
