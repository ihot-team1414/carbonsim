// Print a robot's data and link poses for the bench and the Python CAD tools.
//
//   bun tools/robots/config.ts src/2023/robots/team2910.ts > robot.json
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkRobot, readRobotSpec, solveLinks, type RobotSpec } from '../../shared/robot'
import type { CadSource } from '../../shared/robot/cad'

type RobotFile = { spec: RobotSpec; cad?: CadSource }

/** Only a local TypeScript module is executable. An exported config is data
 * again when read from JSON, including anything it claims about meshes or CAD. */
export async function readRobotFile(path: string): Promise<RobotFile> {
  if (/^([a-z][\w+.-]*:|\/\/)/i.test(path))
    throw new Error('Use a local robot file. URLs are not supported.')
  const file = resolve(path)
  if (!(await stat(file)).isFile()) throw new Error('Expected a robot file')
  if (!/\.(?:[cm]?ts|tsx)$/i.test(file)) {
    const text = await readFile(file, 'utf8')
    let data: unknown
    try {
      data = JSON.parse(text.replace(/^\uFEFF/, ''))
    } catch (error) {
      throw new Error(`Invalid robot JSON. ${(error as Error).message}`)
    }
    const { spec, problems } = readRobotSpec(data)
    if (!spec) throw new Error(problems.join('\n'))
    return { spec }
  }

  // Allow unrelated exports and a default alias for the same design.
  const values = new Set<unknown>(Object.values(await import(pathToFileURL(file).href)))
  const objects = [...values].filter((v): v is object => !!v && typeof v === 'object')
  const candidates = objects
    .filter((v): v is RobotSpec => 'joints' in v || ('id' in v && 'poses' in v))
    .map((spec) => ({ spec, problems: checkRobot(spec) }))
  const robots = candidates.filter(({ problems }) => !problems.length)
  if (!robots.length && candidates.length === 1) throw new Error(candidates[0].problems.join('\n'))
  if (robots.length !== 1) throw new Error(`Export exactly one RobotSpec. Found ${robots.length}.`)
  const sources = objects.filter((v): v is CadSource => 'file' in v && 'treads' in v)
  if (sources.length > 1) throw new Error('Export at most one CadSource.')
  return { spec: robots[0].spec, cad: sources[0] }
}

export function robotConfig({ spec, cad }: RobotFile) {
  const pose = (q: readonly number[]) =>
    Object.fromEntries(
      [...solveLinks(spec, q)].map(([id, { position, rotation }]) => [
        id,
        { position: position.toArray(), rotation: rotation.toArray() },
      ]),
    )
  // Every joint at zero is the CAD pose. A follower's offset does not count.
  const zero: ReturnType<typeof pose> = {
    base: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
  }
  for (const { id, parent = 'base', origin } of spec.joints)
    zero[id] = {
      position: origin.map((v, k) => v + zero[parent].position[k]) as [number, number, number],
      rotation: [0, 0, 0, 1],
    }
  return {
    id: spec.id,
    spec,
    mesh: spec.mesh,
    cad,
    zero,
    poses: Object.fromEntries(Object.entries(spec.poses).map(([name, q]) => [name, pose(q)])),
    moved: cad?.moved && pose(cad.moved.pose),
  }
}

if (import.meta.main) {
  const [path, ...extra] = process.argv.slice(2)
  const usage = 'Usage: bun tools/robots/config.ts <robot.ts|robot.json>'
  if (path === '--help') console.log(usage)
  else if (!path || extra.length || path.startsWith('-')) {
    console.error(usage)
    process.exitCode = 1
  } else {
    try {
      console.log(JSON.stringify(robotConfig(await readRobotFile(path))))
    } catch (error) {
      console.error(path, error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
