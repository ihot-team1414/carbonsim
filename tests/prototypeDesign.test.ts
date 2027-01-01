import { expect, test } from 'bun:test'
import { makePrototype, prototypeDefaults } from '../shared/robot/prototype'
import { prototypeTrial } from '../shared/trial/prototype'
import { invent, seasonPieces, startingDraft } from '../src/bench/pieces'
import { loadFiles } from '../src/bench/renderer/loadRobot'
import { checkDesign, fitsIntake, forPiece, robotFile } from '../src/bench/ui/prototypeDesign'
import { cadPlan } from '../tools/kickoff/export-cad'

const fuel = seasonPieces.find((p) => p.id === 'fuel')!

test('Bench pickup choices start on the carpet with the selected piece and default Fuel geometry', () => {
  expect(forPiece(fuel)).toEqual(prototypeDefaults)
  const choices = seasonPieces.filter(fitsIntake)
  expect(choices.map((p) => p.id)).toContain('note')
  expect(choices.map((p) => p.id)).not.toContain('cone')
  expect(choices.map((p) => p.id)).not.toContain('hatch')
  for (const piece of choices) {
    const { spec, error } = checkDesign(forPiece(piece))
    expect(error, piece.name).toBeUndefined()
    const start = prototypeTrial(spec!).start.pieces[0]
    expect(start.kind).toBe(piece.id)
    expect(start.position[1]).toBeCloseTo(piece.stand, 9)
  }
})

test('switching to a custom box resizes the gap across Z and the backstop along X', () => {
  const box = invent('mine-1', startingDraft('box', 'Practice'))
  const design = forPiece(box, { ...prototypeDefaults, mass: 43, reach: 0.61, team: 1414 })
  expect(fitsIntake(box)).toBeTrue()
  expect(design).toMatchObject({
    piece: box.id,
    diameter: 0.2,
    thickness: 0.15,
    gap: 0.2427,
    mass: 43,
    reach: 0.61,
    team: 1414,
  })
  const small = startingDraft('ball', 'Small')
  small.size = { width: 40, height: 40, depth: 40 }
  expect(fitsIntake(invent('mine-2', small))).toBeFalse()
})

test('an invalid edit has no runnable design while a deliberate gap wider than the piece is valid', () => {
  for (const [field, value] of Object.entries({
    name: ' ',
    gap: NaN,
    team: 5.6,
    mass: 101,
    angle: -1,
  })) {
    const result = checkDesign({ ...prototypeDefaults, [field]: value })
    expect(result.field).toBe(field)
    expect(result.spec).toBeUndefined()
    expect(result.error).toBeTruthy()
  }
  expect(checkDesign({ ...prototypeDefaults, gap: 0.02 }).error).toContain('25 and 640 mm')
  const short = checkDesign({ ...prototypeDefaults, diameter: 0.4, reach: 0.32 })
  expect(short.error).toContain('bumper')
  expect(short.field).toBe('reach')
  expect(checkDesign({ ...prototypeDefaults, gap: 0.16 }).spec).toEqual(
    makePrototype({ gap: 0.16 }),
  )
})

test('downloaded JSON reopens on the Bench and supplies the STEP plan in millimetres', async () => {
  const { spec } = checkDesign({
    ...prototypeDefaults,
    name: ' Practice ',
    rollerDiameter: 0.065,
    gap: 0.14,
  })
  const file = robotFile(spec!)
  expect(file.type.split(';')[0]).toBe('application/json')
  expect(file.name).toBe('kickoff-1.json')
  const loaded = await loadFiles([file])
  expect(loaded.problems).toEqual([])
  expect(loaded.robot?.look).toBe('competition')
  expect(loaded.notes).toEqual([])
  expect(loaded.robot?.spec).toEqual(spec!)
  const cad = cadPlan(JSON.parse(await file.text()), ['floor'])
  expect(cad.name).toBe('Practice')
  const shafts = cad.links
    .find((link) => link.id === 'arm')!
    .parts.filter((p) => p.role === 'roller')
  expect(Math.abs(shafts[0].at![1] - shafts[1].at![1])).toBeCloseTo(205, 6)
})
