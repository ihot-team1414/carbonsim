import { expect, test } from 'bun:test'
import { combineContacts } from '../../shared/physics/rigid/contacts'
import type { Contact } from '../../shared/physics/rigid/types'

test('compound contacts add normal force without moving loads or combining separate surfaces', () => {
  const face: Contact = {
    other: { type: 'robot', id: 0, link: 'guard' },
    at: [1, 2, 3],
    normal: [0, -1, 0],
    depth: 0.003,
    force: 40,
  }
  const forces: Contact[] = [
    face,
    { ...face, at: [1, 2, 3.000001] },
    { ...face, normal: [1, 0, 0] },
    { ...face, other: { type: 'robot', id: 0, link: 'arm' } },
    { ...face, other: { type: 'robot', id: 1, link: 'guard' } },
    { ...face, other: { type: 'fixture', id: 'guard' } },
    { ...face, force: 20, depth: 0.001, other: { ...face.other } },
    { ...face, force: 10, depth: 0.004, plate: true },
  ]
  const original = structuredClone(forces)
  const report = combineContacts(forces.slice())
  expect(report).toEqual([{ ...face, force: 70, depth: 0.004, plate: true }, ...forces.slice(1, 6)])
  expect(combineContacts(forces.slice())).toEqual(report)
  expect(forces).toEqual(original)
})
