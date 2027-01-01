import type { LinkDeflection } from '../physics/rigid/flex'
import type { Vec3 } from '../physics/rigid'

// Store signed components in the frame of the unloaded joint. The numbers
// describe collective motion of a link, not stress in individual fasteners.
const axes = ['displacement', 'rotation', 'force', 'moment'] as const
export type MountQuantity = (typeof axes)[number]
const units = { displacement: 'm', rotation: 'rad', force: 'N', moment: 'Nm' }

/** Copy solved values before the next tick can change the spring state.
 * Retain only the four vectors needed by the inspector. */
export function mountReading(links: readonly LinkDeflection[]) {
  const row = new Float32Array(links.length * axes.length * 3)
  let offset = 0
  for (const link of links) {
    for (const axis of axes) {
      row.set(link[axis], offset)
      offset += 3
    }
  }
  return row
}

export type MountTrace = {
  rate: number
  firstStep: number
  length: number
  links: readonly string[]
  /** A signed vector at a zero-based sample, in SI units. */
  vector: (sample: number, link: number, quantity: MountQuantity) => Vec3
}

export function mountsFrom(
  rows: readonly Float32Array[],
  links: string[],
  firstStep: number,
  rate: number,
): MountTrace {
  // A snapshot may outlive a rewind. The packed rows never change.
  const samples = rows.slice()
  return {
    rate,
    firstStep,
    length: samples.length,
    links: Object.freeze(links),
    vector(sample, link, quantity) {
      const row = samples[sample]
      const axis = axes.indexOf(quantity)
      if (!row || !Number.isInteger(link) || link < 0 || link >= links.length || axis < 0)
        throw new RangeError('Unknown mount, measurement or sample')
      const offset = (link * axes.length + axis) * 3
      return [row[offset], row[offset + 1], row[offset + 2]]
    },
  }
}

export function mountCsv(trace: MountTrace) {
  const header = ['time_s']
  trace.links.forEach((link, i) => {
    const id = link.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')
    const prefix = 'mount_' + (i + 1) + (id ? '_' + id : '')
    for (const axis of axes)
      for (const component of ['x', 'y', 'z'])
        header.push([prefix, axis, component, units[axis]].join('_'))
  })
  const rows = [header.join(',')]
  for (let i = 0; i < trace.length; i++) {
    const row = [(trace.firstStep + i) / trace.rate]
    for (let j = 0; j < trace.links.length; j++)
      for (const axis of axes) row.push(...trace.vector(i, j, axis))
    rows.push(row.join(','))
  }
  return rows.join('\n')
}
