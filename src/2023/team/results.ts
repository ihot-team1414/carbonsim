import { linkCount, values } from '../gridPoints'
import type { Frame } from './game'

// A hybrid node accepts either piece. Use the settled board, including
// placements made by a crew that left before the horn.
export function matchResults(frame: Frame) {
  const alliances = frame.coach.map(({ board }, side) => {
    function count(ids: number[]) {
      const cones = ids.filter((id) => board[id] === 'cone').length
      const cubes = ids.filter((id) => board[id] === 'cube').length
      return { cones, cubes, total: cones + cubes }
    }
    const filled = board.flatMap((piece, id) => (piece ? [id] : []))
    const links = linkCount(new Set(filled))
    const points = filled.reduce((sum, id) => sum + values[Math.floor(id / 9)], 0)
    const robots = frame.robots.slice(side * 3, side * 3 + 3).map((b) => count(b.placed))
    return {
      ...count(filled),
      robots,
      links,
      points,
      station: frame.scores[side] - points - 5 * links,
      rows: values.map((_, row) => filled.filter((id) => Math.floor(id / 9) === row).length),
    }
  })
  const cones = alliances[0].cones + alliances[1].cones
  const cubes = alliances[0].cubes + alliances[1].cubes
  return { alliances, total: cones + cubes, cones, cubes }
}
