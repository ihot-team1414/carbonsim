// Exercise a single design without a browser, a season, or a packed mesh.
//   bun tools/robots/check.ts [--json] src/2025/robots/atoll.ts
import { isDeepStrictEqual } from 'node:util'
import { driveProfile, stop, type Twist } from '../../shared/physics'
import {
  emptyField,
  loadPhysics,
  mechanismOf,
  Simulation,
  type RigidRobot,
  type SimulationSpec,
} from '../../shared/physics/rigid'
import { transmissions } from '../../shared/physics/rigid/rollerDrive'
import { relative, turnBetween } from '../../shared/physics/rigid/math'
import {
  drivenJoints,
  mounted,
  programsOf,
  readRobotSpec,
  solveLinks,
  type RobotSpec,
} from '../../shared/robot'
import { readRobotFile } from './config'

const field: SimulationSpec = {
  ...emptyField,
  pieces: {},
  walls: { bounds: [-40, 40, -40, 40] },
}
const origin = { x: 0, z: 0, yaw: 0 }
const unchecked = [
  'STEP and mesh fit, wiring, calibration and loads on real hardware',
  'Piece pickup, grip, release, scoring and field or opponent clearance',
  'Unlisted self-collision pairs and paths between arbitrary poses',
]
type Fault = (message: string) => void

// Compare the simulated links (including chained followers) with the independent
// transforms used for drawing and CAD export. Measure in the chassis frame.
function measure(robot: RigidRobot, label: string, fault: Fault) {
  const { spec } = robot
  const links = solveLinks(spec, robot.joints, robot.deflections)
  const base = robot.link('base')
  for (const [id, { position, rotation }] of links) {
    const actual = relative(base, robot.link(id))
    const distance = Math.hypot(...position.toArray().map((v, i) => v - actual.position[i]))
    const angle = Math.hypot(...turnBetween(rotation.toArray(), actual.rotation))
    if (!(distance < 1e-5 && angle < 1e-5))
      fault(`${label} — ${id} disagrees with solveLinks. Check its parent, axis and gearing.`)
  }
  const markers = spec.pockets.length
    ? spec.pockets.map((p) => ({ ...p, id: p.piece }))
    : spec.rollers.length
      ? spec.rollers
      : spec.joints.map(({ id }) => ({ id, link: id, at: [0, 0, 0] as const }))
  return markers.map(({ id, link, at }) => ({
    id,
    link,
    position: mounted(links, { link, at }).position.toArray(),
  }))
}

function sweep(
  sim: Simulation,
  robot: RigidRobot,
  label: string,
  goal: readonly number[],
  fault: Fault,
  stopAtContact = false,
) {
  const { world } = sim
  const driven = drivenJoints(robot.spec)
  const straightClear = robot.canSwing(goal)
  robot.aim(goal, true)
  const contacts = new Set<string>()
  let steps = 0,
    stalled = 0,
    lastContact = -Infinity
  // A deliberate stop must not poison the next test or count as a broken motor.
  do {
    const before = robot.joints
    sim.step([stop])
    steps++
    const q = robot.joints
    driven.forEach(({ id, type, min, max }, i) => {
      // The bumper at the end of a joint gives a little.
      const give = type === 'prismatic' ? 0.008 : 0.05
      if (!(q[i] >= min - give && q[i] <= max + give))
        fault(`${label} — ${id} left its travel [${min}, ${max}] at step ${steps}.`)
    })
    if (robot.clashes.length) lastContact = steps
    for (const { link, other } of robot.clashes) {
      if (other.type === 'robot') contacts.add([link, other.link].sort().join(' / '))
      else contacts.add(`${link} / ${other.id}`)
    }
    if (stopAtContact && contacts.size) break
    const still = q.every((v, i) => Math.abs(v - before[i]) < 1e-5)
    stalled = still && robot.clashes.length ? stalled + 1 : 0
  } while (!robot.arrived && steps < 10 * world.rate && stalled < 0.1 * world.rate)
  // Contact can be intermittent as the motor pushes back against a stop.
  const status = robot.arrived
    ? 'reached'
    : steps - lastContact < 0.5 * world.rate
      ? 'blocked'
      : 'timeout'
  if (status === 'timeout' && !stopAtContact)
    fault(`${label} — unfinished after 10 s. Check joint rates and acceleration.`)
  return {
    status,
    seconds: steps * world.dt,
    straightClear,
    contacts: [...contacts],
    goal,
    actual: robot.joints,
    reach: measure(robot, label, fault),
  }
}

function rollers(sim: Simulation, spec: RobotSpec, fault: Fault) {
  const { world } = sim
  let robot = world.swapRobot(0, spec, 'stow', origin)
  const shafts = spec.rollers.map(({ id, link, wheels }) => ({ id, link, wheels: wheels.length }))
  const programs: { name: string; treads: number[]; seconds: number }[] = []
  const trains = transmissions(spec) ?? []
  const drives = trains.map(({ gears }) => gears.map(({ index }) => shafts[index].id))
  if (shafts.length) {
    const connected = new Map(
      trains.flatMap(({ gears, spec: drive }, i) =>
        gears.map(
          ({ index, lever }) =>
            [
              index,
              { ids: drives[i], free: Math.abs(lever) * drive.freeSpeed, coast: !drive.brake },
            ] as const,
        ),
      ),
    )
    const run = (name: string, shares: number[], record = true) => {
      // A coasting motor keeps its previous speed at zero duty. Under
      // power the unloaded target cannot exceed free speed after gearing.
      const before = robot.treads
      const target = spec.rollers.map(({ speed }, i) => {
        const drive = connected.get(i)
        const request = speed * shares[i]
        if (!drive) return request
        if (!request && drive.coast) return before[i]
        return Math.sign(request) * Math.min(Math.abs(request), drive.free)
      })
      const settled = (actual: number, i: number) => Math.abs(actual - target[i]) < 1e-7
      let treads = before,
        steps = 0
      // Large flywheels accelerate through a current-limited region
      // before the asymptotic approach to free speed.
      do {
        sim.step([stop])
        steps++
        treads = robot.treads
      } while (steps < 10 * world.rate && !treads.every(settled))
      treads.forEach((actual, i) => {
        if (!settled(actual, i))
          fault(
            `${name} — ${shafts[i].id} ran at ${actual} m/s. Expected ${target[i]} m/s unloaded after 10 s.`,
          )
      })
      if (record) programs.push({ name, treads, seconds: steps * world.dt })
    }
    for (const [i, { id }] of shafts.entries()) {
      const group = connected.get(i)?.ids ?? [id]
      if (group[0] !== id) continue
      robot.runRollers(Object.fromEntries(group.map((key) => [key, 1])))
      run(
        group.join(' + '),
        shafts.map((s) => Number(group.includes(s.id))),
        false,
      )
    }
    // The group probes leave at least one motor spinning. Start the
    // reported intake from rest, then run the remaining strokes in order.
    robot = world.swapRobot(0, spec, 'stow', origin)
    robot.intake()
    run(
      'intake',
      shafts.map(() => 1),
    )
    robot.eject()
    run(
      'eject',
      shafts.map(() => -1),
    )
    const names = new Set(spec.rollers.flatMap((r) => Object.keys(r.strokes ?? {})))
    const intakePrograms = new Set(programsOf(spec.rollers))
    for (const name of names) {
      // An explicit release stroke is run backwards by the bench.
      const out = !intakePrograms.has(name)
      if (out) robot.eject(1, name)
      else robot.intake(name)
      run(name, mechanismOf(spec).rollerCommands(name, out ? -1 : 1))
    }
    robot.stop()
    run(
      'brake',
      shafts.map(() => 0),
    )
  }
  return { shafts, programs, ...(drives.length ? { drives } : {}) }
}

function drive(sim: Simulation, spec: RobotSpec, fault: Fault) {
  const { world } = sim
  const { limits } = driveProfile(spec.drivetrain)
  function run(request: Twist) {
    world.swapRobot(0, spec, 'stow', origin)
    for (let i = 0; i < world.rate; i++) sim.step([request])
    const { vx, vz, omega } = sim.bodies[0]
    return request.vx ? vx : request.vz ? vz : omega
  }
  const forward = run({ ...stop, vx: 10 })
  const strafe = run({ ...stop, vz: 10 })
  const turn = run({ ...stop, omega: 20 })
  const canDrive = limits.maxSpeed * limits.acceleration * limits.maxForce > 0
  const canTurn = limits.maxOmega * limits.angularAcceleration > 0
  function check(name: string, value: number, max: number, enabled: boolean) {
    // Tyres slip and the speed loop can overshoot by a few percent.
    if (!(value >= -0.01 && value <= 1.04 * max + 0.01 && (!enabled || value > 0.01)))
      fault(`${name} measured ${value} with limit ${max}. Check drivetrain hardware and limits.`)
  }
  check('Forward speed', forward, limits.maxSpeed, canDrive)
  check('Strafe speed', strafe, limits.maxSpeed, canDrive)
  check('Turn rate', turn, limits.maxOmega, canTurn)
  return { custom: !!spec.drivetrain, limits, forward, strafe, turn }
}

// Save in motion, before the rollers reach full speed. The world hash includes
// joint positions, velocities and motor outputs. Drive state lives separately.
function replay(sim: Simulation, spec: RobotSpec, fault: Fault) {
  const { world } = sim
  const robot = world.swapRobot(0, spec, 'stow', origin)
  const goal = Object.values(spec.poses).find((q) => q.some((v, i) => v !== spec.poses.stow[i]))
  if (goal) robot.aim(goal, true)
  robot.intake()
  const command = { vx: 1, vz: -0.5, omega: 1 }
  for (let i = 0; i < 3; i++) sim.step([command])
  const copy = new Simulation(field, structuredClone(sim.save()))
  try {
    const steps = world.rate / 2
    for (let i = 0; i < steps; i++) {
      const requests = [i < steps / 2 ? command : stop]
      sim.step(requests)
      copy.step(requests)
      if (world.hash() !== copy.world.hash() || !isDeepStrictEqual(sim.bodies, copy.bodies)) {
        fault(`Save/restore diverged after ${i + 1} steps. Check saved motor and drive state.`)
        return { matched: false, steps: i + 1 }
      }
    }
    return { matched: true, steps }
  } finally {
    copy.free()
  }
}

export async function checkRobotFile(path: string) {
  const input = await readRobotFile(path)
  // Typed rigs may be legal in a private world yet exceed bench import limits.
  // Test the same design the bench receives, including its default stow.
  const { spec, problems } = readRobotSpec(input.spec)
  if (!spec) throw new Error(problems.join('\n'))
  await loadPhysics()
  const sim = new Simulation(field)
  try {
    sim.addRobot(spec, origin)
    const faults = new Set<string>()
    const fault = (message: string) => faults.add(message)
    const home = spec.poses.stow
    const reset = () => sim.world.swapRobot(0, spec, home, origin)
    const poses = Object.entries(spec.poses).map(([name, q]) => ({
      name,
      ...sweep(sim, reset(), name, q, fault),
    }))
    const driven = drivenJoints(spec)
    const atLimit = (i: number, end: 'min' | 'max') => {
      const goal = [...home]
      goal[i] = driven[i][end]
      return { name: `${driven[i].id} ${end}`, goal }
    }
    const limits = driven.flatMap((_, i) => [atLimit(i, 'min'), atLimit(i, 'max')])

    // A guard may require another posture. Try the nearest clear named pose
    // first, then moving one other joint to a limit. Replay both legs from stow
    // and only suggest a route that actually completed without contact.
    function routeToLimit(i: number, target: ReturnType<typeof atLimit>) {
      const value = target.goal[i]
      const nearest = poses
        .filter(
          (p) =>
            p.status === 'reached' &&
            p.straightClear &&
            !p.contacts.length &&
            p.goal.some((v, j) => i !== j && v !== home[j]),
        )
        .sort((a, b) => Math.abs(a.goal[i] - value) - Math.abs(b.goal[i] - value))[0]
      const candidates = limits.filter(({ goal }) => goal.some((v, j) => j !== i && v !== home[j]))
      if (nearest) candidates.unshift({ name: nearest.name, goal: [...nearest.goal] })
      for (const via of candidates) {
        const robot = reset()
        if (!robot.canSwing(via.goal)) continue
        const first = sweep(sim, robot, via.name, via.goal, fault, true)
        if (first.status !== 'reached' || first.contacts.length) continue
        const adjusted = [...via.goal]
        adjusted[i] = value
        if (!robot.canSwing(adjusted)) continue
        const last = sweep(sim, robot, `${target.name} from ${via.name}`, adjusted, fault, true)
        if (last.status === 'reached' && !last.contacts.length) return via
      }
    }
    const travel = driven.map(({ id, type }, i) => {
      const test = (end: 'min' | 'max') => {
        const target = atLimit(i, end)
        const { reach, ...result } = sweep(sim, reset(), target.name, target.goal, fault)
        const via = result.status === 'blocked' ? routeToLimit(i, target) : undefined
        return { ...result, via }
      }
      return { id, unit: type === 'prismatic' ? 'm' : 'rad', min: test('min'), max: test('max') }
    })
    const followers = spec.joints.flatMap(({ id, follows }) =>
      follows ? [{ id, ...follows }] : [],
    )
    const selfCollisions = spec.selfCollisions ?? []
    const moves = [...poses, ...travel.flatMap(({ min, max }) => [min, max])]
    const stops = moves.filter((m) => m.status === 'blocked').length
    const notes: string[] = []
    if (stops)
      notes.push(
        'A blocked move may need a waypoint. Check the named contacts and try the sequence on the bench.',
      )
    if (moves.some((m) => m.status === 'reached' && m.contacts.length))
      notes.push(
        'Some moves reached the target after contact. Check the listed links before repeating them under load.',
      )
    if (moves.some((m) => !m.straightClear))
      notes.push(
        'Some straight sweeps lack the requested clearance. A motor-driven move can follow a different path.',
      )
    const solids = new Set([
      'base',
      ...[...spec.colliders, ...(spec.shell ?? []), ...spec.rollers].map((p) => p.link),
    ])
    for (const [a, b] of selfCollisions)
      if (!solids.has(a) || !solids.has(b))
        notes.push(
          `Self-collision ${a} / ${b} has a link without collision geometry. Add a collider, shell or roller.`,
        )
    const motors = rollers(sim, spec, fault)
    const chassis = drive(sim, spec, fault)
    const restore = replay(sim, spec, fault)
    return {
      id: spec.id,
      name: spec.name,
      team: spec.team,
      rate: sim.world.rate,
      ok: !faults.size,
      status: faults.size ? 'fail' : notes.length ? 'review' : 'pass',
      reachType: spec.pockets.length ? 'pocket' : spec.rollers.length ? 'shaft' : 'joint',
      poses,
      travel,
      followers,
      selfCollisions,
      stops,
      rollers: motors,
      drive: chassis,
      replay: restore,
      faults: [...faults],
      notes,
      unchecked,
    }
  } finally {
    sim.free()
  }
}

type Report = Awaited<ReturnType<typeof checkRobotFile>>
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
const number = (value: number) => value.toFixed(3)
const vector = (values: readonly number[]) => `[${values.map(number).join(', ')}]`

function format(report: Report) {
  const { name, id, team, rate, travel, poses, rollers, drive, replay } = report
  const lines = [
    `${name} (${id}) · Team ${team} · ${rate} Hz`,
    `${count(travel.length, 'driven joint')}, ${count(report.followers.length, 'follower')}, ${count(report.selfCollisions.length, 'self-collision pair')}`,
    '',
    `Poses from stow — ${report.reachType} reach [X, Y, Z] in metres`,
  ]
  function move(label: string, result: Report['poses'][number] | Report['travel'][number]['min']) {
    const note = [
      ...result.contacts,
      ...(!result.straightClear ? ['limited straight clearance'] : []),
    ]
    lines.push(
      `  ${label}  ${result.status} in ${result.seconds.toFixed(2)} s${note.length ? '  ' + note.join(', ') : ''}`,
    )
    if (result.status !== 'reached')
      lines.push(`    actual ${vector(result.actual)}  requested ${vector(result.goal)}`)
    if ('via' in result && result.via)
      lines.push(
        `    Reached this limit without contact by moving to ${result.via.name} first and holding the other joints there.`,
      )
  }
  for (const p of poses) {
    move(p.name, p)
    if (p.reach.length)
      lines.push(
        '    ' +
          p.reach
            .map((m) => `${m.id}${m.link === m.id ? '' : ' on ' + m.link} ${vector(m.position)}`)
            .join('  '),
      )
  }
  if (travel.length) lines.push('', 'Joint travel from stow')
  travel.forEach(({ id, unit, min, max }, i) => {
    move(`${id} min ${number(min.goal[i])} ${unit}`, min)
    move(`${id} max ${number(max.goal[i])} ${unit}`, max)
  })
  for (const { id, joint, ratio, offset } of report.followers)
    lines.push(`  ${id} follows ${joint} × ${ratio} + ${offset ?? 0}`)
  for (const [a, b] of report.selfCollisions) lines.push(`  Self-collision pair  ${a} / ${b}`)

  lines.push('', `Rollers — ${count(rollers.shafts.length, 'shaft')} tested by drive`)
  for (const ids of rollers.drives ?? []) lines.push('  Motor → ' + ids.join(', '))
  if (rollers.shafts.length) {
    lines.push('  Tread speeds in m/s, in this order')
    lines.push('  ' + rollers.shafts.map((s) => `${s.id} (${count(s.wheels, 'wheel')})`).join(', '))
    for (const { name, treads, seconds } of rollers.programs)
      lines.push(`  ${name}  ${vector(treads)} after ${number(seconds)} s`)
  }
  lines.push(
    '',
    `Drive after 1 s (${drive.custom ? 'configured' : 'default'})`,
    `  Forward ${number(drive.forward)}, strafe ${number(drive.strafe)} m/s (limit ${drive.limits.maxSpeed})`,
    `  Turn ${number(drive.turn)} rad/s (limit ${drive.limits.maxOmega})`,
    `Save/restore ${replay.matched ? 'matched' : 'diverged'} after ${replay.steps} steps`,
    '',
    `${report.status.toUpperCase()}  ${count(report.faults.length, 'fault')}, ${count(report.stops, 'blocked move')}`,
    ...report.faults.map((line) => '  Fault — ' + line),
    ...report.notes.map((line) => '  ' + line),
    'Unchecked',
    ...report.unchecked.map((line) => '  ' + line),
  )
  return lines.join('\n')
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const [path, ...extra] = args.filter((arg) => arg !== '--json')
  const usage = 'Usage: bun tools/robots/check.ts [--json] <robot.ts|robot.json>'
  if (path === '--help') console.log(usage)
  else {
    try {
      if (!path || extra.length || path.startsWith('-')) throw new Error(usage)
      const report = await checkRobotFile(path)
      console.log(json ? JSON.stringify(report) : format(report))
      if (!report.ok) process.exitCode = 1
    } catch (error) {
      const faults = (error instanceof Error ? error.message : String(error)).split('\n')
      if (json) console.log(JSON.stringify({ ok: false, status: 'fail', file: path, faults }))
      else console.error([path && `Cannot check ${path}`, ...faults].filter(Boolean).join('\n'))
      process.exitCode = 1
    }
  }
}
