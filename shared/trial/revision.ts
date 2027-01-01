import { drivenJoints, programsOf, wayOut, type RobotSpec } from '../robot'
import type { Run, Start } from './index'

/** Check the recorded inputs before replacing a mechanism. Changing a rate,
 *  mass, mount or wheel is allowed. Retargeting an axis or dropping a command
 *  would make this a different experiment. */
export function checkRevision(original: RobotSpec, next: RobotSpec, start: Start, run: Run) {
  const source = drivenJoints(original)
  const axes = drivenJoints(next)
  if (
    source.length !== axes.length ||
    source.some(({ id, type }, i) => id !== axes[i].id || type !== axes[i].type)
  ) {
    throw new Error('Robot revisions must keep the same driven joint names, order and joint types')
  }
  const limits = (joints: readonly number[]) => {
    if (joints.length !== axes.length) throw new Error('Wrong number of driven joints in recording')
    axes.forEach(({ min, max, id }, i) => {
      if (!Number.isFinite(joints[i]) || joints[i] < min - 1e-9 || joints[i] > max + 1e-9)
        throw new Error('Recorded motion exceeds travel of ' + id)
    })
  }
  limits(start.joints)
  const programs = new Set(programsOf(next.rollers))
  for (const {
    command: { joints, program, wheels },
  } of run.log) {
    limits(joints)
    if (program && !programs.has(program)) throw new Error('Missing roller program ' + program)
    if (wheels === 'run' && (!program || !next.manualStrokes?.includes(program)))
      throw new Error('Missing manual roller program ' + (program ?? 'in recording'))
    if (wheels === 'out' && wayOut(original, program) !== wayOut(next, program))
      throw new Error('Changed roller program for release of ' + program)
  }
}
