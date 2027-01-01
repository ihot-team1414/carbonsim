import { beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { loadPhysics, turn, type Vec3 } from '../shared/physics/rigid'
import { checkRobot } from '../shared/robot'
import { explain, measure, openings } from '../src/bench/explain'
import { places } from '../src/bench/fields'
import { checkMesh, loadFiles } from '../src/bench/renderer/loadRobot'
import { checkLayout, readSpec } from '../src/bench/spec'
import {
  bases,
  buildPiece,
  invent,
  limits,
  parseDraft,
  seasonPieces,
  startingDraft,
  type BaseId,
} from '../src/bench/pieces'
import { inHand, layOf, lays, startAt, type Lay } from '../src/bench/placing'
import { restHeight } from '../shared/physics/rigid'
import { floorPose, programs, reachOf, restPose, robots } from '../src/bench/robots'
import { describe as pack, fromFragment, restore, toFragment, type Setup } from '../src/bench/setup'
import { rate, Trial as Sim, type Command, type Start } from '../shared/trial'

beforeAll(loadPhysics)

const ids = Object.keys(bases) as BaseId[]
const mine = ids.map((base) => invent(`mine-${base}`, startingDraft(base, base)))
const pieces = Object.fromEntries([...seasonPieces, ...mine].map((p) => [p.id, p.spec]))
const pieceOf = (id: string) => [...seasonPieces, ...mine].find((p) => p.id === id)!
const spec = (id: string) => robots.get(id)!.spec

function setup(robot: string, piece: string, pose: string, change: Partial<Start> = {}) {
  const place = places.empty
  const joints = spec(robot).poses[pose]
  const [spot] = Object.values(place.spots)
  const start = { ...startAt(place, spot, spec(robot), joints, pieceOf(piece)), ...change }
  const sim = new Sim({ place, robot: spec(robot), pieces }, start)
  const command = (more: Partial<Command> = {}): Command => ({
    vx: 0,
    vz: 0,
    omega: 0,
    joints,
    wheels: 'in',
    output: 1,
    ...more,
  })
  const run = (seconds: number, more?: Partial<Command>) => {
    for (let i = 0; i < seconds * rate; i++) sim.advance(command(more))
  }
  const say = () => {
    const { time } = sim
    const { pieces: now, robot: state } = sim.sample(time)
    const reading = sim.reading(time)
    const at = now.find((p) => p.id === reading.piece)!
    const facts = measure(
      pieceOf(at.kind).spec,
      at,
      spec(robot),
      state.links,
      reading,
      () => 'piece',
    )
    const named = { piece: pieceOf(piece).name, kind: piece, robot: spec(robot) }
    return { facts, ...explain(facts, reading, named, time, sim.events, sim.past(time)) }
  }
  return { sim, run, say, command }
}

describe('pieces', () => {
  test('a season’s piece rebuilt from its sizes is the same piece', () => {
    for (const { id, spec, draft } of seasonPieces) {
      const copy = buildPiece(draft)
      expect(copy.body.length, id).toBe(spec.body.length)
      expect(copy.mass).toBeCloseTo(spec.mass, 6)
      copy.inertia.forEach((v, i) => expect(v / spec.inertia[i], `${id} inertia`).toBeCloseTo(1, 2))
      expect(copy.material).toEqual(spec.material)
      expect(copy.skin.stiffness / spec.skin.stiffness, id).toBeCloseTo(1, 2)
      expect(copy.skin.firm).toBeCloseTo(spec.skin.firm!, 6)
      expect(copy.bends?.length, id).toBe(spec.bends?.length)
      copy.bends?.forEach((b, i) => expect(b.bend).toBeCloseTo(spec.bends![i].bend, 6))
    }
  })

  test('foam at either end of the sliders falls, folds and stays whole', () => {
    const sizes = [
      [20, 20],
      [60, 600],
      [600, 60],
      [700, 700],
      [120, 20],
    ]
    const odd = (['note', 'noodle'] as const).flatMap((base) =>
      sizes.flatMap(([width, height]) =>
        [limits.young.min, limits.young.max].flatMap((young) =>
          [limits.mass.min, limits.mass.max].map((mass) => {
            const draft = { ...startingDraft(base, base), young, mass }
            const size = { width, height, depth: width }
            return invent('mine-odd', { ...draft, size })
          }),
        ),
      ),
    )
    for (const piece of odd) {
      const { base, size, young, mass } = piece.draft
      const label = `${base} ${size.width} by ${size.height} mm, ${young} MPa, ${mass} g`
      const sim = new Sim(
        { place: places.empty, robot: spec('carbon'), pieces: { 'mine-odd': piece.spec } },
        {
          robot: { x: 0, z: 0, yaw: 0 },
          joints: spec('carbon').poses['floor cube'],
          pieces: [{ kind: 'mine-odd', position: [1.6, 0.5, 0], rotation: turn([1, 0, 0], 0.5) }],
        },
      )
      for (let i = 0; i < 240; i++) {
        sim.advance({
          vx: i > 60 && i < 180 ? 1.5 : 0,
          vz: 0,
          omega: 0,
          joints: spec('carbon').poses['floor cube'],
          wheels: 'in',
          output: 1,
        })
        const [{ position, velocity, bend }] = sim.pieces
        expect([...position, ...bend!].every(Number.isFinite), label).toBeTrue()
        // Nothing here moves faster than a tread.
        expect(Math.hypot(...velocity), `${label} at ${i}`).toBeLessThan(12)
      }
      sim.free()
    }
  }, 120_000)

  test('every shape rests on the carpet whichever way it is put down', () => {
    for (const piece of [...seasonPieces, ...mine])
      for (const lay of Object.keys(lays) as Lay[]) {
        const rotation = layOf(lay)
        const height = restHeight(piece.spec, rotation)
        const { sim, run } = setup('encore', piece.id, 'stow', {
          robot: { x: -6, z: 0, yaw: 0 },
          pieces: [{ kind: piece.id, position: [0, height + 0.0005, 0], rotation }],
        })
        run(0.05, { wheels: 'stop' })
        // Neither pushed out of the floor nor falling to it. Foam on edge sags.
        const [state] = sim.pieces
        const most = piece.spec.bends ? 0.008 : 0.004
        expect(Math.abs(state.position[1] - height), `${piece.id} ${lay}`).toBeLessThan(most)
        sim.free()
      }
  })

  test('sizes, mass and feel all reach the physics', () => {
    const draft = startingDraft('ball', 'Ball')
    const big = buildPiece({ ...draft, size: { ...draft.size, width: 400 }, mass: 1000, bounce: 0 })
    expect(big.body[0].shape).toEqual({ type: 'ball', radius: 0.2 })
    expect(big.inertia[0]).toBeCloseTo(0.4 * 0.04, 6)
    expect(big.material.restitution).toBe(0)
  })

  test('values from outside are brought back into range', () => {
    expect(parseDraft(null)).toBeUndefined()
    expect(parseDraft({ base: 'constructor' })).toBeUndefined()
    const odd = parseDraft({
      base: 'ring' in bases ? 'ring' : 'note',
      name: 'x'.repeat(99),
      mass: 1e9,
      friction: 'slippery',
      color: 'url(//evil)',
      size: { width: -5, height: NaN },
    })!
    expect(odd.name).toHaveLength(24)
    expect(odd.mass).toBe(5000)
    expect(odd.friction).toBe(bases.note.draft.friction)
    expect(odd.color).toBe(bases.note.draft.color)
    expect(odd.size.width).toBe(20)
    expect(() => buildPiece(odd)).not.toThrow()
  })
})

describe('robots', () => {
  test('every robot of both seasons is here with something to do', () => {
    expect(robots.size).toBeGreaterThanOrEqual(12)
    for (const { id, spec } of robots.values()) {
      expect(checkRobot(spec), id).toEqual([])
      expect(spec.poses[restPose(spec)], id).toBeDefined()
      expect(floorPose(spec, 'a piece nobody planned for'), id).toBeDefined()
      expect(Number.isFinite(reachOf(spec, floorPose(spec, 'cube'), 'cube')), id).toBeTrue()
    }
  })
  test('a program that is not named after a piece throws', () => {
    const kinds = ['note', 'cone', 'cube']
    expect(programs(spec('encore'), kinds)).toEqual({ feed: ['note'], throws: ['shoot'] })
    expect(programs(spec('carbon'), kinds)).toEqual({ feed: ['cone', 'cube'], throws: [] })
  })
  test('openings are measured between treads that pull together', () => {
    const { sim } = setup('carbon', 'cone', 'stow')
    const { links } = sim.sample(0).robot
    const [rear, front] = openings(spec('carbon'), links)
    expect(rear.between).toEqual(['rear upper', 'rear lower'])
    expect(rear.gap).toBeCloseTo(0.019, 2)
    expect(front.gap).toBeCloseTo(2 * (0.0413 - 0.0227), 3)
    sim.free()
  })
})

describe('a run', () => {
  test('repeats exactly, and a rewind lands on the same state', () => {
    for (const place of Object.values(places)) {
      const [spot] = Object.values(place.spots)
      const joints = spec('encore').poses.intake
      const start = startAt(place, spot, spec('encore'), joints, pieceOf('note'))
      const sim = new Sim({ place, robot: spec('encore'), pieces }, start)
      const hashes: string[] = []
      for (let i = 0; i < 500; i++) {
        if (i === 260)
          sim.add({ kind: 'cone', position: [spot.x, 1.2, spot.z + 0.9], rotation: [0, 0, 0, 1] })
        sim.advance({
          vx: i < 160 ? 1.1 * Math.cos(spot.yaw) : 0,
          vz: i < 160 ? 1.1 * Math.sin(spot.yaw) : 0,
          omega: i > 300 ? 0.7 : 0,
          joints,
          wheels: i > 420 ? 'out' : 'in',
          output: 1,
        })
        hashes.push(sim.hash())
      }
      for (const step of [499, 250, 400, 7]) {
        sim.rewind(step / rate)
        expect(sim.step).toBe(step)
        expect(sim.hash(), `${place.id} at ${step}`).toBe(hashes[step - 1])
      }
      sim.reset()
      while (sim.repeat());
      expect(sim.hash()).toBe(hashes.at(-1)!)
      // Taking over part way through drops what came after.
      sim.rewind(1)
      sim.advance({ vx: 0, vz: 0, omega: 0, joints, wheels: 'stop', output: 1 })
      expect(sim.length).toBe(rate + 1)
      expect(sim.changes).toEqual([])
      sim.free()
    }
  })

  test('keeps a bounded history without losing the run', () => {
    const { sim, run } = setup('encore', 'note', 'stow')
    run(170, { wheels: 'stop' })
    expect(sim.since).toBeGreaterThan(0)
    expect(sim.time - sim.since).toBeGreaterThan(70)
    expect(sim.reading(sim.time).piece).toBeDefined()
    expect(sim.sample(sim.since).pieces).toHaveLength(1)
    const end = sim.hash()
    sim.reset()
    while (sim.repeat());
    expect(sim.hash()).toBe(end)
    sim.free()
  }, 120_000)
})

describe('explanations', () => {
  test('a Note goes under Carbon, and the page says by how much', () => {
    const { sim, run, say } = setup('carbon', 'note', 'floor cube')
    run(1.35, { vx: 1 })
    const { title, reason, facts } = say()
    expect(title).toBe('Under the robot')
    // Carbon's bumpers are 62 mm up and a Note is 51 mm thick.
    // Its tyres give a millimetre of that.
    expect(facts.under).toBeCloseTo(0.0102, 3)
    expect(reason).toContain('10 mm')
    expect(reason).toMatch(/nearest wheel, front lower, passed \d+ mm above it/)
    sim.free()
  })

  test('Encore holds the same Note, with the numbers to show it', () => {
    const { sim, run, say } = setup('encore', 'note', 'intake')
    expect(say().title).toBe('Not touching')
    run(1.2, { vx: 1 })
    run(0.6)
    const { title, facts } = say()
    expect(title).toBe('Held')
    expect(facts.weight).toBeCloseTo(0.235 * 9.80665, 3)
    expect(facts.hold!).toBeGreaterThan(10 * facts.weight)
    // Folded up into the shooter.
    expect(facts.wheels.map((w) => w.id)).toContain('shooter lower')
    expect(Math.max(...sim.pieces[0].bend!.map(Math.abs))).toBeGreaterThan(0.1)
    for (const { force, depth } of facts.wheels) {
      expect(force).toBeGreaterThan(0)
      expect(depth).toBeLessThan(0.0254)
    }
    expect(sim.events[0].type).toBe('gripped')
    run(0.4, { wheels: 'out' })
    expect(sim.events.some((e) => e.type === 'released')).toBeTrue()
    sim.free()
  })

  test('a push from one side is told apart from a grip', () => {
    const { sim, run, say } = setup('carbon', 'cube', 'floor cube')
    const heard = new Set<string>()
    for (let i = 0; i < 90; i++) {
      run(2 / rate, { vx: 0.9 })
      heard.add(say().title)
    }
    expect(heard).toContain('Pushed, not gripped')
    expect(heard).not.toContain('Held')
    sim.free()
  })

  test('a piece without a wheel program gets a suggestion, and it helps', () => {
    const ball = invent('mine-ball', {
      ...startingDraft('ball', 'Ball'),
      size: { width: 260, height: 260, depth: 260 },
    })
    const lift = (program?: string) => {
      const { poses } = spec('carbon')
      const sim = new Sim(
        { place: places.empty, robot: spec('carbon'), pieces: { [ball.id]: ball.spec } },
        {
          robot: { x: 0, z: 0, yaw: 0 },
          joints: poses.stow,
          pieces: [{ kind: ball.id, position: [0.83, ball.stand, 0], rotation: [0, 0, 0, 1] }],
        },
      )
      const hints = new Set<string>()
      for (let i = 0; i < 400; i++) {
        const joints = poses[i < 280 ? 'floor cube' : 'high cube']
        sim.advance({ vx: 0, vz: 0, omega: 0, joints, wheels: 'in', output: 1, program })
        const { pieces: now, robot } = sim.sample(sim.time)
        const reading = sim.reading(sim.time)
        const facts = measure(ball.spec, now[0], spec('carbon'), robot.links, reading, () => '')
        const names = { piece: 'piece', kind: ball.id, robot: spec('carbon') }
        const { hint } = explain(facts, reading, names, sim.time, sim.events, sim.past(sim.time))
        if (hint) hints.add(hint)
      }
      const held = sim.robot.held.length === 1
      sim.free()
      return { held, hints: [...hints] }
    }
    const alone = lift()
    expect(alone.held).toBeFalse()
    expect(alone.hints[0]).toContain('differently for a cone and a cube')
    expect(lift('cube')).toEqual({ held: true, hints: [] })
  })

  test('a knock that beats the grip is named', () => {
    const { sim, say } = setup('encore', 'note', 'intake')
    const facts = { ...say().facts, wheels: [], touches: [] }
    const reading = { ...sim.reading(0), piece: 1 }
    const by = { type: 'fixture', id: 'guardrail' } as const
    const event = { step: 0, type: 'struck', piece: 1, by, force: 95, limit: 60 } as const
    const { title, reason } = explain(
      facts,
      reading,
      { piece: 'Note', kind: 'note', robot: spec('encore') },
      0.1,
      [event],
    )
    expect(title).toBe('Knocked loose')
    expect(reason).toBe('The guardrail hit it with 95 N. The grip could stand 60 N.')
    sim.free()
  })

  test('a piece put in the hand is held or dropped by its shape alone', () => {
    const joints = spec('carbon').poses.stow
    const base = { x: 0, z: 0, yaw: 0 }
    const held = (piece: string) => {
      const placed = inHand(spec('carbon'), base, joints, pieceOf(piece))!
      const { sim, run } = setup('carbon', piece, 'stow', { robot: base, pieces: [placed] })
      run(1.2)
      const result = sim.robot.held.length === 1
      sim.free()
      return result
    }
    expect(held('cone')).toBeTrue()
    expect(held('cube')).toBeTrue()
  })
})

describe('sharing', () => {
  const start: Start = {
    robot: { x: 1.23456, z: -2, yaw: 0.5 },
    joints: [...spec('carbon').poses['floor cone']],
    pieces: [
      {
        kind: 'mine-ball',
        position: [1, 0.2, 0],
        rotation: [0, 0, 0, 1],
        velocity: [1, 2, 3] as Vec3,
      },
      { kind: 'note', position: [2, 0.0254, 0], rotation: [0, 0, 0, 1] },
    ],
  }
  const example = (): Setup => ({
    robot: robots.get('carbon')!,
    piece: 'mine-ball',
    place: '2024',
    invented: mine,
    start,
    pose: 'floor cone',
    run: {
      length: 240,
      log: [
        {
          step: 0,
          command: { vx: 1, vz: 0, omega: 0, joints: start.joints, wheels: 'in', output: 1 },
        },
        {
          step: 120,
          command: {
            vx: 0,
            vz: 0,
            omega: 1,
            joints: start.joints,
            wheels: 'out',
            output: 0.5,
            program: 'cube',
          },
        },
      ],
      changes: [
        { step: 60, add: start.pieces[1] },
        { step: 90, remove: 2 },
      ],
    },
  })

  test('a link brings back the same setup and run', async () => {
    const before = example()
    const fragment = await toFragment(pack(before))
    expect(fragment.length).toBeLessThan(1500)
    expect(fragment).toMatch(/^s=[\w-]+$/)
    const after = restore(await fromFragment('#' + fragment)) as Setup
    expect(typeof after).toBe('object')
    expect(after.robot).toBe(before.robot)
    expect(after.place).toBe('2024')
    // Only the invented piece that was used comes along.
    expect(after.invented.map((p) => p.id)).toEqual(['mine-ball'])
    expect(after.invented[0].spec).toEqual(pieceOf('mine-ball').spec)
    expect(after.start.robot.x).toBe(before.start.robot.x)
    expect(after.start.pieces).toEqual(start.pieces as typeof after.start.pieces)
    expect(after.pose).toBe('floor cone')
    expect(after.run!.length).toBe(240)
    expect(after.run!.log[1].command).toEqual(before.run!.log[1].command)
    expect(after.run!.changes).toEqual(before.run!.changes)
  })

  test('a piece that is bent stays bent in a link', async () => {
    const { sim, run } = setup('encore', 'note', 'intake')
    run(1.2, { vx: 1 })
    run(0.6)
    const now = sim.now()
    const [bent] = now.pieces
    expect(Math.max(...bent.bend!.map(Math.abs))).toBeGreaterThan(0.1)
    const robot = robots.get('encore')!
    const before = { ...example(), robot, start: now, piece: 'note', run: undefined }
    const after = restore(await fromFragment(await toFragment(pack(before)))) as Setup
    after.start.pieces[0].bend!.forEach((v, i) => expect(v).toBeCloseTo(bent.bend![i], 4))
    // It starts in the shooter just as it was, and the wheels take hold again.
    const again = new Sim({ place: places.empty, robot: spec('encore'), pieces }, after.start)
    for (let i = 0; i < 60; i++)
      again.advance({ vx: 0, vz: 0, omega: 0, joints: now.joints, wheels: 'in', output: 1 })
    expect(again.robot.held).toHaveLength(1)
    const moved = again.pieces[0].position.map((v, i) => v - bent.position[i])
    expect(Math.hypot(...moved)).toBeLessThan(0.03)
    again.free()
    sim.free()
    // A bend made up by someone else is brought back into range or left out.
    const odd = (bend: unknown) =>
      (
        restore({
          v: 1,
          robot: 'carbon',
          place: 'empty',
          pieces: [['note', [1, 1, 1], [0, 0, 0, 1], 0, 0, bend]],
        }) as Setup
      ).start.pieces[0].bend
    expect(odd([1, 2, 3])).toBeUndefined()
    expect(odd('flat')).toBeUndefined()
    const wild = odd(Array(bent.bend!.length).fill(1e9))!
    expect(Math.hypot(wild[0], wild[1], wild[2])).toBeCloseTo(1, 6)
  })

  test('a robot loaded from files travels as its description', async () => {
    const robot = { ...robots.get('2910')!, id: 'local-2910', loaded: true, look: 'mesh' as const }
    const setup = { ...example(), robot, start: { ...start, joints: [0, 0, 0] }, run: undefined }
    const after = restore(await fromFragment(await toFragment(pack(setup)))) as Setup
    expect(after.robot.look).toBe('shapes')
    expect(after.robot.spec.mesh).toBeUndefined()
    expect(after.robot.spec.joints).toEqual(robot.spec.joints)
    expect(checkRobot(after.robot.spec)).toEqual([])
  })

  test('nonsense is refused in words, never thrown', () => {
    for (const bad of [
      null,
      7,
      {},
      { v: 9 },
      { v: 1, robot: 'nobody', place: 'empty' },
      { v: 1, robot: {}, place: 'empty' },
      { v: 1, robot: 'carbon', place: '__proto__' },
    ])
      expect(typeof restore(bad), JSON.stringify(bad)).toBe('string')
    const odd = restore({
      v: 1,
      robot: 'carbon',
      place: 'empty',
      piece: 'constructor',
      at: ['x', Infinity],
      joints: 'none',
      pieces: [['note', [1e9, 0, 0]], ['nothing', [0, 0, 0]], 5],
      run: { length: 1e9, log: [[5, 1, 1, 1, 1, 1, 0]] },
    }) as Setup
    expect(odd.piece).toBe('note')
    expect(odd.start.pieces).toHaveLength(1)
    expect(odd.start.pieces[0].position[0]).toBe(40)
    expect(odd.start.joints).toEqual([...spec('carbon').poses.stow])
    expect(odd.run).toBeUndefined()
  })

  test('a link that unpacks without end is stopped', async () => {
    const bomb = new Blob([new Uint8Array(40_000_000)]).stream()
    const packed = await new Response(
      bomb.pipeThrough(new CompressionStream('deflate-raw')),
    ).bytes()
    const text = Buffer.from(packed).toString('base64url')
    expect(fromFragment('s=' + text)).rejects.toThrow('too large')
  })
})

describe('robots from files', () => {
  const json = (value: unknown, name = 'robot.json') => new File([JSON.stringify(value)], name)
  const phantom = spec('2910')
  const mesh = () => new File([readFileSync('public/robots/2910.bin')], '2910.bin')

  test('the output of the robot tools loads with its mesh', async () => {
    const { robot, problems } = await loadFiles([
      json({ id: '2910', spec: phantom, zero: {} }),
      mesh(),
    ])
    expect(problems).toEqual([])
    expect(robot!.id).toBe('local-2910')
    expect(robot!.look).toBe('mesh')
    expect(robot!.spec.mesh).toStartWith('blob:')
    expect(robot!.spec.poses).toEqual(phantom.poses)
  })
  test('without a mesh it is drawn as its shapes', async () => {
    const { robot, notes } = await loadFiles([json(phantom)])
    expect(robot!.look).toBe('shapes')
    expect(notes[0]).toContain('collision shapes')
  })
  test('checkRobot speaks for itself', async () => {
    const wrong = {
      ...phantom,
      joints: phantom.joints.map((j, i) => (i ? j : { ...j, axis: [0, 0, 2] })),
      poses: { stow: [0] },
    }
    const { robot, problems } = await loadFiles([json(wrong)])
    expect(robot).toBeUndefined()
    expect(problems).toEqual(checkRobot(wrong as unknown as typeof phantom))
    expect(problems).toContain('arm needs a unit axis')
  })
  test('a broken layout is described before checkRobot could trip on it', () => {
    expect(checkLayout(3)).toEqual(['The description should be an object'])
    const problems = checkLayout({
      ...phantom,
      half: 'wide',
      rollers: [{ id: 'a' }],
      joints: undefined,
    })
    expect(problems).toContain('half should be a number')
    expect(problems).toContain('joints should be a list')
    expect(problems).toContain('rollers[0].at should be 3 numbers')
    expect(readSpec({ zero: {}, poses: {} }).problems[0]).toContain('config.ts')
  })
  test('the wrong files say what to do instead', async () => {
    const first = async (...files: File[]) => (await loadFiles(files)).problems[0]
    expect(await first(new File(['x'], 'team2910.ts'))).toContain('bun tools/robots/config.ts')
    expect(await first(new File(['x'], 'robot.step'))).toContain('new-robot.md')
    expect(await first(mesh())).toContain('together with 2910.bin')
    expect(await first(new File(['{'], 'robot.json'))).toContain('not valid JSON')
    expect(await first(json(phantom), new File(['hello'], 'x.bin'))).toContain('pack.py')
  })
  test('a mesh for another robot is refused by the name of the part', async () => {
    const bytes = readFileSync('public/robots/2910.bin')
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.length,
    ) as ArrayBuffer
    expect(await checkMesh(buffer, phantom)).toEqual([])
    const [problem] = await checkMesh(buffer, spec('carbon'))
    expect(problem).toMatch(/has a part called .+, but the robot has no such joint/)
  })
})
