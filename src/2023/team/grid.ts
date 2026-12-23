// The scoring grid as multiplayer needs it: which node holds what, and what the
// next piece would be worth. Rows run high, mid, hybrid. Columns run across.
import type { Piece } from '../kinematics'
import { STEP } from '../kinematics'
import { linkCount, values } from '../gridPoints'

export function nodeInfo(id: number) {
  return { row: Math.floor(id / 9), col: id % 3, section: Math.floor((id % 9) / 3) - 1 }
}
/** Middle column of each trio takes cubes, and the bottom row takes either. */
export const matches = (piece: Piece, row: number, col: number) =>
  row === 2 || (col === 1) === (piece === 'cube')
export const nodeZ = (id: number) => ((id % 9) - 4) * STEP

/** Top of a post or a shelf, and how far it is behind the grid's front edge. */
export function nodeTop(id: number) {
  const { row, col } = nodeInfo(id)
  const cube = col === 1
  return {
    depth: row === 2 ? 0.2 : (cube ? [0.973, 0.582] : [1.009, 0.577])[row],
    y: row === 2 ? 0.004 : (cube ? [0.827, 0.523] : [1.17, 0.866])[row],
    z: nodeZ(id),
  }
}

export class Grid {
  scores = new Map<number, Piece>()
  get full() {
    return this.scores.size === 27
  }
  get links() {
    return linkCount(new Set(this.scores.keys()))
  }
  get points() {
    let points = 5 * this.links
    for (const id of this.scores.keys()) points += values[nodeInfo(id).row]
    return points
  }
  /** Points a piece would add at a node, with any link it completes. */
  gain(id: number) {
    if (this.scores.has(id)) return { place: 0, bonus: 0, total: 0 }
    const place = values[nodeInfo(id).row]
    const bonus = 5 * (linkCount(new Set([...this.scores.keys(), id])) - this.links)
    return { place, bonus, total: place + bonus }
  }
  copy() {
    const copy = new Grid()
    copy.scores = new Map(this.scores)
    return copy
  }
}
