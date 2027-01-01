// One motor can couple several shafts on a robot or in a field mechanism.
// Keep file parsing and the consistency checks identical in both places.
import type { Roller, RollerDrive } from './index'
import type { Reader } from './reader'

export function readRollerDrives(r: Reader, source: unknown, root = 'rollerDrives'): RollerDrive[] {
  return r.list(source, root, 64, (value, path) => {
    const d = r.object(value, path)
    for (const key of Object.keys(d))
      if (!['stall', 'limit', 'brake', 'inertia', 'freeSpeed', 'shafts'].includes(key))
        r.say(path + '.' + key + ' is not a supported drive property')
    const stall = r.number(d.stall, path + '.stall', 1e-6, 1e4)
    const limit = r.number(d.limit, path + '.limit', 1e-6, stall)
    const shafts = r.list(d.shafts, path + '.shafts', 64, (member, at) => {
      const s = r.object(member, at)
      for (const key of Object.keys(s))
        if (!['roller', 'ratio', 'inertia'].includes(key))
          r.say(at + '.' + key + ' is not a supported shaft property')
      const ratio = r.number(s.ratio, at + '.ratio')
      if (Math.abs(ratio) < 1e-6) r.say(at + '.ratio must be nonzero')
      return {
        roller: r.name(s.roller, at + '.roller'),
        ratio,
        inertia: r.number(s.inertia, at + '.inertia', 1e-12),
      }
    })
    if (!shafts.length) r.say(path + ' needs at least one shaft')
    return {
      inertia: r.number(d.inertia, path + '.inertia', 0),
      freeSpeed: r.number(d.freeSpeed, path + '.freeSpeed', 1e-6, 1e5),
      stall,
      limit,
      brake: r.number(d.brake, path + '.brake', 0, limit),
      shafts,
    }
  })
}

type Output = Pick<Roller, 'id' | 'radius' | 'speed' | 'pull' | 'strokes'> & {
  inward?: 1 | -1
  duty?: number
}

export function checkRollerDrives(
  r: Reader,
  rollers: readonly Output[],
  drives: readonly RollerDrive[],
) {
  const linked = new Set<string>()
  for (const drive of drives) {
    let first: Output | undefined
    let speed = 0
    for (const { roller, ratio } of drive.shafts) {
      const shaft = rollers.find((s) => s.id === roller)
      if (!shaft) {
        r.say('Unknown roller in rollerDrives: ' + roller)
        continue
      }
      if (linked.has(roller)) r.say('Repeated driven roller ' + roller)
      linked.add(roller)
      if (shaft.inward !== undefined && Math.sign(ratio) !== shaft.inward)
        r.say(roller + ' ratio must agree with inward')
      if (shaft.pull !== undefined) r.say(roller + ' uses drive torque, omit pull')
      const input = shaft.speed / (Math.abs(ratio) * shaft.radius)
      if (!first) {
        first = shaft
        speed = input
        continue
      }
      if (Math.abs(input - speed) > 1e-6 * speed)
        r.say(roller + ' and ' + first.id + ' need the same input speed')
      if ((first.duty ?? 1) !== (shaft.duty ?? 1))
        r.say(roller + ' and ' + first.id + ' need the same duty')
      const programs = new Set([
        ...Object.keys(first.strokes ?? {}),
        ...Object.keys(shaft.strokes ?? {}),
      ])
      for (const name of programs)
        if ((first.strokes?.[name] ?? 1) !== (shaft.strokes?.[name] ?? 1))
          r.say(roller + ' and ' + first.id + ' need the same output for ' + name)
    }
  }
}
