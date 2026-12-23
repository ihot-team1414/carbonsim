import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { checkRobot, drivenJoints, solveLinks } from '../shared/robot'
import { decodeAssembly } from '../shared/view/assembly'
import { robots } from '../src/2023/robots'
import { lineup, shownTeams, standIns } from '../src/2023/robots/lineup'
import { lob, overlap, report, touch } from '../src/2023/robots/reach'
import type { Piece } from '../src/2023/kinematics'
import type { Task } from '../src/2023/team/alignment'
import { npcTeams } from '../src/2023/team/session'
import { zebraMatches } from '../src/2023/zebra'

const names = (id: string) => Object.values(robots[id].handles).flat()

for (const [id, spec] of Object.entries(robots))
  describe(`${id} ${spec.name}`, () => {
    test('is a complete description that credits its team', () => {
      expect(checkRobot(spec)).toEqual([])
      expect(String(spec.team)).toBe(id)
      expect(spec.poses.stow).toHaveLength(drivenJoints(spec).length)
      expect(names(id).length).toBeGreaterThan(3)
      expect(readFileSync('public/NOTICES.txt', 'utf8')).toContain(spec.credit.url)
    })

    test('reaches every target it claims, without passing through itself or the field', () => {
      for (const name of names(id)) {
        const [task, piece] = name.split(':') as [Task, Piece]
        const q = spec.poses[name]
        // Colliders are plain boxes, good to about a centimetre.
        expect(overlap(spec, q, task, piece), `${name} overlap`).toBeLessThan(0.01)
        const collects = ['ground', 'shelf', 'single'].includes(task)
        if (collects) expect(touch(spec, q, task, piece), `${name} wheels`).toBeLessThan(0.03)
        if (spec.shots?.[name]) expect(lob(spec, name), `${name} lands`).toBe(0)
        // A shooter draws a cube over its bumper, so only the wheels need to reach.
        else if (!(spec.shots && collects))
          expect(report(spec, q, task, piece).miss, `${name} miss`).toBeLessThan(0.006)
      }
    })

    test('has a light mesh cut at the same joints, standing on the carpet', () => {
      const file = `public/${spec.mesh}`
      expect(existsSync(file)).toBe(true)
      expect(statSync(file).size).toBeLessThan(1e6)
      const raw = gunzipSync(readFileSync(file))
      const parts = [...decodeAssembly(new Uint8Array(raw).buffer)]
      const links = new Set(['base', ...spec.joints.map((j) => j.id)])
      let triangles = 0
      let floor = Infinity
      let front = 0
      for (const { body, surface, geometry } of parts) {
        expect(links.has(body), body).toBe(true)
        expect(surface).toMatch(
          /^(metal|painted|plastic|carbon|rubber|clear|light|bumper)#[0-9a-f]{6}$/,
        )
        triangles += geometry.index!.count / 3
        geometry.computeBoundingBox()
        const { min, max } = geometry.boundingBox!
        if (body === 'base') floor = Math.min(floor, min.y)
        if (surface.startsWith('bumper')) front = Math.max(front, max.x, max.z, -min.x, -min.z)
      }
      expect(parts.filter((p) => p.surface.startsWith('bumper'))).toHaveLength(1)
      expect(triangles).toBeLessThanOrEqual(60000)
      expect(floor).toBeCloseTo(0, 2)
      // `half` is the length that stops at the grid. The width may differ.
      expect(Math.abs(front - spec.half)).toBeLessThan(0.04)
      expect(new Set(parts.map((p) => p.body))).toEqual(links)
    })
  })

test('a match casts the same six robots for everyone, and another match casts others', () => {
  const casts = Array.from({ length: 120 }, (_, i) => lineup(`match-${i}`).map((r) => r.team))
  for (const [i, cast] of casts.entries()) {
    expect(new Set(cast).size).toBe(6)
    expect(cast).toContain(2910)
    expect(lineup(`match-${i}`).map((r) => r.team)).toEqual(cast)
    // Neither alliance has to play with both robots that cannot do every job.
    const specialists = [3494, 1561].map((team) => cast.indexOf(team))
    if (specialists.every((seat) => seat >= 0))
      expect(new Set(specialists.map((seat) => seat < 3)).size).toBe(2)
  }
  expect(new Set(casts.map(String)).size).toBeGreaterThan(90)
  expect(new Set(casts.flat()).size).toBe(10)
})

test('recordings of version 1 show robots in the seats that were empty', () => {
  const recorded = npcTeams.map(({ team }) => team)
  const teams = recorded.map((team, i) => (i === 1 ? 1414 : team))
  const shown = shownTeams({ teams, matchId: 'match-7' }, npcTeams)
  expect(shown[1]).toBe(1414)
  const cast = lineup('match-7').map((r) => r.team)
  shown.forEach((team, i) => i !== 1 && expect(team).toBe(cast[i]))
})

test('a recorded team drives its own CAD and no robot appears twice', () => {
  for (const { teams } of zebraMatches) {
    const numbers = teams.map(({ team }) => team)
    const cast = standIns(numbers)
    numbers.forEach((team, i) => robots[team] && expect(cast[i].team).toBe(team))
    expect(new Set(cast).size).toBe(numbers.length)
  }
  expect(zebraMatches.some(({ teams }) => teams.some(({ team }) => team === 125))).toBe(true)
})

test('followers move with their drivers all the way through every pose', () => {
  for (const spec of Object.values(robots))
    for (const q of Object.values(spec.poses)) {
      const links = solveLinks(spec, q)
      for (const { position } of links.values())
        expect(position.toArray().every(Number.isFinite)).toBe(true)
    }
})
