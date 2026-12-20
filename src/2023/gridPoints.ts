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
