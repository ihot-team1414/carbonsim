// The numbers in drills.ts came from practice on one version of the engine and
// of each robot. When either changes, this says which robot forgot what. Run
// tools/robots/practice.ts for it again.
import { expect, test } from 'bun:test'
import { carbon } from '../../src/2023/pieces'
import { drills } from '../../src/2023/pieces/drills'
import { isRow, technique, type Job } from '../../src/2023/pieces/technique'
import type { Kind } from '../../src/2023/pieces/play'
import { robots } from '../../src/2023/robots'
import { pickup, rate, score } from './robotTrials'

const runs = 6
for (const [id, jobs] of Object.entries(drills))
  test(`${id === 'carbon' ? 'Carbon' : id} still collects and places what it practised`, () => {
    const spec = id === 'carbon' ? carbon : robots[id]
    const forgotten: string[] = []
    for (const [name, drill] of Object.entries(jobs)) {
      const [job, kind] = name.split(':') as [Job, Kind]
      if ((drill.rate ?? 0) < 0.9 || !technique(spec, job, kind)) continue
      const found = rate(
        (seed) => (isRow(job) ? score(spec, job, kind, seed) : pickup(spec, job, kind, seed)),
        runs,
        301,
      )
      if (found.tries > 3 && found.rate < 0.6)
        forgotten.push(`${name} ${found.rate} ${JSON.stringify(found.why)}`)
    }
    expect(forgotten).toEqual([])
  }, 60000)
