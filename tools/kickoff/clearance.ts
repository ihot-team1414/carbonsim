// bun tools/kickoff/clearance.ts robot.json --poses stow,high --box rail,.9,.8,0,.04,.04,.1
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { compileFieldPackage, readFieldPackage } from '../../shared/game/fieldPackage'
import { stop } from '../../shared/physics'
import {
  emptyField,
  loadPhysics,
  Simulation,
  terrainFixtures,
  type Chassis,
  type Fixture,
} from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { checkClearance, type Clearance, type ClearanceSweep } from '../../shared/robot/clearance'
import { readRobotFile } from '../robots/config'

const usage = `bun tools/kickoff/clearance.ts <robot.json|robot.ts> [options]
  --poses stow,high,via   Start at the first pose. Try direct moves, then detours.
                          Default is stow and all other named poses.
  --field field.json      Test physical fixtures from a kickoff field package.
  --at X,Z,YAW            Chassis position in metres and heading in radians.
  --spot NAME             Use a named field spot. Defaults to the first with --field.
  --box ID,X,Y,Z,HX,HY,HZ Add a box by centre and half sizes in metres. Repeatable.
  --pair LINK,LINK        Add a link pair to spec.selfCollisions. Repeatable.
  --margin M              Required gap in metres (default 0.012).
  --spacing M             Target travel between samples in metres (default 0.005).
  --json                  Include joint values and the worst contact per link pair or fixture.
Exit 0 for clear, 1 for tight or colliding geometry, 2 for an incomplete check.`

function number(input: string, option: string) {
  if (!input.trim() || !Number.isFinite(Number(input)))
    throw new Error(`Expected a finite number in --${option}`)
  return Number(input)
}

const list = (value: string) => value.split(',').map((v) => v.trim())
const mm = (value: number) => (value * 1000).toFixed(2) + ' mm'
const describe = (hit: Clearance) =>
  `${mm(hit.distance)} ${hit.probeShift ? 'estimated ' : ''}gap (${mm(hit.margin)} margin) at ${hit.seconds.toFixed(4)} s  ` +
  `${hit.link} ${hit.part} / ${hit.kind} ${hit.obstacle} ${hit.otherPart}`

function format(report: Awaited<ReturnType<typeof checkClearance>>) {
  const { closest, poses, moves, colliding, disconnected, fixedAtStart } = report
  const { x, z, yaw, y = 0, pitch = 0, roll = 0 } = report.chassis
  const estimates = [...poses, ...moves].reduce((n, row) => n + row.estimates, 0)
  const where = 'pose' in closest ? closest.pose : `${closest.from} → ${closest.to}`
  const row = (label: string, result: ClearanceSweep) => [
    `${label}  ${result.status}  ${describe(result.closest)}`,
    ...result.issues.filter((hit) => hit !== result.closest).map((hit) => '    ' + describe(hit)),
  ]
  const lines = [
    `${report.ok ? 'CLEAR' : 'REVIEW'}  ${report.id} · fixtures ${report.fixtures.length} · link pairs ${report.pairs.length}`,
    `Chassis at X ${x} m, Z ${z} m, yaw ${yaw} rad.`,
    ...(y || pitch || roll
      ? [
          `Terrain height ${y.toFixed(4)} m, pitch ${pitch.toFixed(4)} rad, roll ${roll.toFixed(4)} rad.`,
        ]
      : []),
    `Sampled at ${report.rate} Hz with ${mm(report.spacing)} subdivisions. Required gap ${mm(report.margin)}.`,
    `Smallest margin on ${where}  ${describe(closest)}`,
    '',
    ...poses.flatMap((p) => row(p.name, p)),
    ...moves.flatMap((m) => row(`${m.from} → ${m.to}`, m)),
  ]
  if (colliding.length) lines.push('Colliding poses  ' + colliding.join(', '))
  if (disconnected.length)
    lines.push(
      `No clear route from ${poses[0].name} through selected poses  ` + disconnected.join(', '),
    )
  for (const p of poses)
    if (p.route.length > 2)
      lines.push('Stop at each pose on this clear route  ' + p.route.join(' → '))
  if (!report.ok) {
    const normal = closest.normal.map((v) => Number(v.toFixed(3))).join(', ')
    const separation =
      closest.margin < 0 ? mm(-closest.margin) + ' more separation' : 'a positive gap'
    lines.push(
      `At the worst sample, ${closest.link} needs ${separation} along field direction [${normal}].`,
      'Recheck the entire motion after any change. A local adjustment can create another contact.',
    )
  }
  if (fixedAtStart.length) lines.push('Held at their initial positions  ' + fixedAtStart.join(', '))
  if (report.emptyLinks.length)
    lines.push('Links without their own collision geometry  ' + report.emptyLinks.join(', '))
  if (estimates)
    lines.push(
      `Used nearby probes for ${estimates} inconclusive shape queries. Estimated gaps err toward less room.`,
    )
  lines.push('Discrete samples can miss thin obstacles. Only the listed geometry was checked.')
  return lines.join('\n')
}

/** How a parked robot leans on the ramps and decks under it. */
async function settled(
  spec: RobotSpec,
  chassis: Chassis,
  { package: pkg, walls }: ReturnType<typeof compileFieldPackage>,
) {
  await loadPhysics()
  const fixtures = [...emptyField.fixtures!, ...terrainFixtures(pkg.terrain!)]
  const sim = new Simulation({ fixtures, walls, pieces: {} })
  try {
    const robot = sim.addRobot(spec, chassis)
    for (let i = 0; i < sim.world.rate; i++) sim.step([stop])
    const { y, pitch, roll } = robot.chassis
    return { ...chassis, y, pitch, roll }
  } finally {
    sim.free()
  }
}

async function main() {
  const option = { type: 'string' } as const
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      json: { type: 'boolean' },
      poses: option,
      field: option,
      at: option,
      spot: option,
      margin: option,
      spacing: option,
      box: { ...option, multiple: true },
      pair: { ...option, multiple: true },
    },
  })
  if (values.help) return console.log(usage)
  if (positionals.length !== 1) throw new Error(usage)
  const { spec } = await readRobotFile(positionals[0])
  let chassis: Chassis | undefined
  const fixtures: Fixture[] = []
  if (values.at !== undefined) {
    const coords = list(values.at).map((v) => number(v, 'at'))
    if (coords.length !== 3) throw new Error('Expected --at X,Z,YAW')
    const [x, z, yaw] = coords
    chassis = { x, z, yaw }
  }
  if (values.field !== undefined) {
    const pkg = readFieldPackage(JSON.parse(await readFile(values.field, 'utf8')))
    const field = compileFieldPackage(pkg)
    fixtures.push(...field.physics.fixtures)
    if (values.spot !== undefined) {
      if (chassis) throw new Error('Choose either --spot or --at')
      if (!Object.hasOwn(field.spots, values.spot))
        throw new Error('Unknown field spot ' + values.spot)
      chassis = field.spots[values.spot]
    }
    chassis ??= Object.values(field.spots)[0]
    if (pkg.terrain?.length) chassis = await settled(spec, chassis, field)
  } else if (values.spot !== undefined) throw new Error('--spot requires --field')
  for (const box of values.box ?? []) {
    const [id, ...dimensions] = list(box)
    if (!id || dimensions.length !== 6) throw new Error('Expected --box ID,X,Y,Z,HX,HY,HZ')
    const [x, y, z, hx, hy, hz] = dimensions.map((v) => number(v, 'box'))
    fixtures.push({ id, at: [x, y, z], parts: [{ shape: { type: 'box', half: [hx, hy, hz] } }] })
  }
  const pairs = [...(spec.selfCollisions ?? [])]
  for (const pair of values.pair ?? []) {
    const links = list(pair)
    if (links.length !== 2 || links.some((v) => !v)) throw new Error('Expected --pair LINK,LINK')
    pairs.push([links[0], links[1]])
  }
  const report = await checkClearance(spec, {
    poses: values.poses === undefined ? undefined : list(values.poses),
    margin: values.margin === undefined ? undefined : number(values.margin, 'margin'),
    spacing: values.spacing === undefined ? undefined : number(values.spacing, 'spacing'),
    fixtures,
    pairs,
    chassis,
  })
  console.log(values.json ? JSON.stringify(report) : format(report))
  if (!report.ok) process.exitCode = 1
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: false, error: message }))
    else console.error(message)
    process.exitCode = 2
  }
}
