// Print a robot's data file as JSON for the Python tools, with its link poses
// worked out by the same code the game uses. The bench loads the same output.
//
//   bun tools/robots/config.ts src/2023/robots/team2910.ts > robot.json
import { resolve } from 'node:path'
import { checkRobot, solveLinks, type RobotSpec } from '../../shared/robot'
import type { CadSource } from '../../shared/robot/cad'

const file = resolve(process.argv[2])
const exported = Object.values(await import(file)) as (RobotSpec | CadSource)[]
const spec = exported.find((v): v is RobotSpec => 'joints' in v)
const cad = exported.find((v): v is CadSource => 'treads' in v)
if (!spec || !cad) throw new Error(`${file} needs a RobotSpec and a CadSource`)
const problems = checkRobot(spec)
if (problems.length) console.error(problems.join('\n'))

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
console.log(
  JSON.stringify({
    id: spec.id,
    spec,
    mesh: spec.mesh,
    cad,
    zero,
    poses: Object.fromEntries(Object.entries(spec.poses).map(([name, q]) => [name, pose(q)])),
    moved: cad.moved && pose(cad.moved.pose),
  }),
)
