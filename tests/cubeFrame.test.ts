import { expect, test } from 'bun:test'
import { Euler, Quaternion, Vector3 } from 'three'
import { throwFor } from '../src/2023/cubeThrow'
import { Match, endBase, idOf, redirect } from '../src/2023/match'
import { recoverPiece } from '../src/2023/recovery'
import { BUMPER, GRID, defaults, laneZ, minReach, plan, type Plan } from '../src/2023/motion'

const cube = {
  ...defaults,
  toss: true,
  col: 1,
  section: 1,
  piece: 'cube' as const,
  distance: minReach('cube'),
}
const start = { mode: 'cycle' as const, x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }
function printed(p: Plan, t: number) {
  const { cargoYaw, face, bank, roll } = p.sample(t)
  const body = new Quaternion().setFromEuler(new Euler(0, face - cargoYaw, 0))
  const pivot = new Quaternion().setFromEuler(new Euler(bank, -face, roll, 'ZXY'))
  return body.multiply(pivot).multiply(new Quaternion(...p.printFrame!))
}

test('the same world-space print follows a tumble regardless of which faces reach the rollers', () => {
  const panels = new Set<string>()
  for (let seed = 1; seed <= 32; seed++) {
    const flight = throwFor(seed),
      axis = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...flight.printFrame(0)))
    panels.add(
      axis
        .toArray()
        .map((x) => Math.abs(Math.round(x)))
        .join(''),
    )
    const p = plan({ ...cube, seed }, start)
    for (const age of [0, flight.impact / 2, flight.impact + 0.12, flight.duration]) {
      const expected = new Quaternion(...flight.at(age).quaternion).multiply(
        new Quaternion(...flight.printFrame(0)),
      )
      expect(Math.abs(printed(p, p.feedStart + age).dot(expected))).toBeCloseTo(1, 8)
    }
    expect(Math.abs(printed(p, p.grab - 0.00001).dot(printed(p, p.grab)))).toBeCloseTo(1, 6)
  }
  expect(panels).toEqual(new Set(['100', '010', '001']))
})
test('a missed cube keeps its face through recovery, a held redirect and a permanent score', () => {
  const off = plan({ ...cube, seed: 1414, feedError: 0.35 }, start)
  expect(off.missed).toBeTrue()
  const recovered = plan(recoverPiece(off), { mode: 'cycle', ...endBase(off) })
  expect(Math.abs(printed(off, off.total).dot(printed(recovered, 0)))).toBeCloseTo(1, 8)
  const t = recovered.phases.find((s) => s.name === 'Drive')!.start + 0.32
  const changed = redirect(recovered, t, { ...recovered.c, row: 1 }, 'cycle')!
  expect(changed.printFrame).toEqual(off.printFrame)
  expect(Math.abs(printed(changed, 0).dot(printed(recovered, t)))).toBeCloseTo(1, 7)
  const board = new Match()
  board.record(changed)
  expect(board.scores.get(idOf(changed.c))!.landing!.printFrame).toEqual(off.printFrame)
})
