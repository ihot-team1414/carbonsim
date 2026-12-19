import { cubeContact } from './cubeContact'
import { coneContact } from './coneContact'
import {
  clamp,
  CONE_HEIGHT,
  CUBE_GAP,
  feedLength,
  objectRoll,
  ROLLER_RADIUS,
  smooth,
  type Piece,
} from './kinematics'
import { draw } from './variation'

export { cubePickup } from './rollerDraw'
const { sin, cos, min } = Math

type Goal = { x: number; y: number; rest: number }

// Part of the distance out of the pocket comes from pushing the piece
// toward the grid. The wrist only needs to clear the remaining distance.
export const outfeed = (piece: Piece) => (piece === 'cone' ? 0.166 : 0.068)
export const nominalExit = (piece: Piece) => (piece === 'cube' ? 1.18 : 1.08)

// Integrate the smooth ramp to roller exit speed. The difference between
// roller travel and piece travel comes from the wrist withdrawing.
export function releaseStroke(piece: Piece, speed: number, elapsed: number, seconds: number) {
  const push = outfeed(piece)
  const u = clamp(elapsed / seconds, 0, 1)
  const ramp = speed > 0 ? min(seconds, (2 * push) / speed) : seconds
  const v = clamp((elapsed - seconds + ramp) / ramp, 0, 1)
  const shift = (push - (speed * ramp) / 2) * smooth(u) + speed * ramp * v ** 3 * (1 - v / 2)
  return { u, shift, travel: (feedLength(piece) - push) * smooth(u) + shift }
}

function rollerRelease(
  piece: Piece,
  row: number,
  roll: number,
  requested: number | undefined,
  seed: number,
) {
  const nominal = nominalExit(piece)
  if (!seed || requested !== undefined)
    return { speed: requested ?? nominal, omega: 0, travelRatio: 1 }

  // For the shallow high post approach, tighten the feed as the projected
  // opening narrows. Reserve a wall thickness beyond the post (coneContact).
  const highPost = piece === 'cone' && row === 0
  const margin = highPost ? clamp((0.073 * cos(roll) - 0.022 - 0.004) / 0.012, 0, 1) : 1
  // Estimate slip independently at the two patches. Compensate the tread
  // speed for the average loss across deliveries.
  const loss = margin * (piece === 'cube' ? 0.22 : highPost ? 0.12 : 0.18) // m/s per patch
  const a = draw(seed, 300),
    b = draw(seed, 301)
  const tread = nominal + loss / 2
  const speed = tread - (loss * (a + b)) / 2
  // Differential feed turns the cube across the width of the pocket.
  // The compliant cone tip transmits less spin, especially on the high post.
  const spin = piece === 'cube' ? loss / CUBE_GAP : margin * (highPost ? 0.1 : 0.7)
  return { speed, omega: (a - b) * spin, travelRatio: tread / speed }
}

export function releaseMotion(
  piece: Piece,
  row: number,
  goal: Goal,
  grip: { x: number; y: number; pitch: number },
  exitSpeed?: number,
  seed = 0,
) {
  const roll = objectRoll(piece, grip.pitch)
  const { speed, omega, travelRatio } = rollerRelease(piece, row, roll, exitSpeed, seed)
  const dx = sin(roll),
    dy = -cos(roll),
    push = outfeed(piece)
  const input = {
    row,
    gridX: goal.x - [1.009, 0.577, 0.205][row],
    x: grip.x + dx * push,
    y: grip.y + dy * push,
    roll,
    vx: dx * speed,
    vy: dy * speed,
    omega,
    goalX: goal.x,
    goalY: goal.y,
    rest: goal.rest,
  }
  // The cube center follows the pocket, the cone tip follows the shaft.
  // coneContact tracks the open base, so include its velocity about the tip.
  const pivot = piece === 'cone' ? CONE_HEIGHT : 0
  if (pivot && omega) {
    input.vx -= pivot * dy * omega
    input.vy += pivot * dx * omega
  }
  const contact = (piece === 'cube' ? cubeContact : coneContact)(input)
  const length = feedLength(piece)
  function eject(elapsed: number, seconds: number) {
    const { u, shift, travel } = releaseStroke(piece, speed, elapsed, seconds)
    const insertion = clamp(1 - travel / length, 0, 1)
    // Include tread slip in wheel travel only. Coast down over 80 ms.
    const coast = 0.08,
      a = clamp((elapsed - seconds) / coast, 0, 1)
    const runout = coast * speed * (a - a ** 3 + 0.5 * a ** 4)
    const angle = ((travel + runout) * travelRatio) / ROLLER_RADIUS
    if (elapsed >= seconds) {
      const t = elapsed - seconds
      return {
        ...contact.at(t >= contact.duration - 1e-9 ? contact.duration : t),
        insertion,
        angle,
      }
    }
    const x = grip.x + dx * shift,
      y = grip.y + dy * shift
    if (!omega) return { x, y, roll, insertion, angle }
    const tilt = roll - omega * seconds * u ** 3 * (1 - u) * (4 - 3 * u)
    return {
      x: x + pivot * (sin(tilt) - dx),
      y: y - pivot * (cos(tilt) + dy),
      roll: tilt,
      insertion,
      angle,
    }
  }
  return { ...contact, eject, exitSpeed: speed }
}
