import { FIELD_CENTER_X, FIELD_CENTER_Z } from './fieldLayout.js'

// FIRST 2023 manual §6.4.1 and Table 6-2. This continuous cycling drill
// uses TELEOP values. A run of six scores two links, four still scores one.
export const values = [5, 3, 2]
export function linkCount(occupied: ReadonlySet<number>) {
  let links = 0
  for (let row = 0; row < 3; row++) {
    let run = 0
    for (let i = 0; i < 9; i++) {
      run = occupied.has(9 * row + i) ? run + 1 : 0
      if (run === 3) {
        links++
        run = 0
      }
    }
  }
  return links
}

// Where the middle of a scored piece has to be, by node. These repeat the
// regions of pieces/field.ts for the archive function, which cannot load the
// engine. tests/teamRecording.test.ts compares the two.
const pitch = 0.5588
const center = { cone: 0.1034, cube: 0 }
export function nodeSpace(side: number, id: number) {
  const row = Math.floor(id / 9),
    cube = id % 3 === 1
  const z = FIELD_CENTER_Z - 1.2602 + ((id % 9) - 4) * pitch
  const [depth, y, half] =
    row === 2
      ? [0.205, 0.2, [0.205, 0.2, pitch / 2]]
      : cube
        ? [
            [1.0202, 0.9473, [0.2234, 0.121, 0.2318]] as const,
            [0.57695, 0.6433, [0.21985, 0.121, 0.2318]] as const,
          ][row]
        : [
            [1.009, 0.9629, [0.06, 0.06, 0.06]] as const,
            [0.5769, 0.6581, [0.06, 0.06, 0.06]] as const,
          ][row]
  return { at: [FIELD_CENTER_X + (side ? -1 : 1) * (6.8926 + depth), y, z], half }
}
/** Whether a piece at this pose is still in the node, give or take a wobble. */
export function inNode(
  side: number,
  id: number,
  piece: 'cone' | 'cube',
  at: readonly number[],
  [x, y, z, w]: readonly number[],
  slack = 0.03,
) {
  const up = center[piece]
  const middle = [
    at[0] + 2 * (x * y - w * z) * up,
    at[1] + (1 - 2 * (x * x + z * z)) * up,
    at[2] + 2 * (y * z + w * x) * up,
  ]
  const space = nodeSpace(side, id)
  return middle.every((v, i) => Math.abs(v - space.at[i]) < space.half[i] + slack)
}
