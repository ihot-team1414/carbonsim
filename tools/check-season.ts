// bun run check:season 2026 --seed 37 --repeat
// A trusted local season module can run before it has an entry page or assets.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs, isDeepStrictEqual } from 'node:util'
import { MatchSession, neutral, type Season } from '../shared/game'
import { loadPhysics, type Vec3 } from '../shared/physics/rigid'

function peak() {
  return { value: 0, time: 0, id: -1 }
}
function observe(record: ReturnType<typeof peak>, squared: number, time: number, id: number) {
  if (squared > record.value * record.value) {
    record.value = Math.sqrt(squared)
    record.time = time
    record.id = id
  }
}

/** Observe every physics tick, including those between replay frames. No
 * state from this observer is passed back to either the referee or a pilot. */
export async function inspectSeason(season: Season, seed: number, seconds = season.duration) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0x7fffffff)
    throw new Error('Expected a seed from 0 to 2147483647')
  if (!(Number.isFinite(seconds) && seconds > 0 && seconds <= season.duration))
    throw new Error('Duration outside match')
  await loadPhysics()
  const session = new MatchSession(season, { seed, auto: true })
  try {
    const { world } = session.match.simulation
    const ticks = Math.round(seconds / session.dt)
    if (!ticks || Math.abs(ticks * session.dt - seconds) > 1e-8)
      throw new Error('Choose a whole number of physics ticks')
    const driverSpeed = peak(),
      pieceSpeed = peak(),
      pieceStep = peak()
    const last = new Map<number, Vec3>()
    const samples: {
      time: number
      phase: string
      blue: number
      red: number
      pieces: number
      world: string
    }[] = []
    const stride =
      Math.max(1, Math.round(5 / session.dt / session.recordEvery)) * session.recordEvery
    const observeTick = (tick: number) => {
      const time = world.time
      const bodies = session.match.simulation.bodies
      for (const { id, chassis, joints } of world.robots) {
        const { x, z, yaw, y = 0, pitch = 0, roll = 0 } = chassis
        const { vx, vz, omega, mass } = bodies[id]
        if (
          !Number.isFinite(x + z + yaw + y + pitch + roll + vx + vz + omega + mass) ||
          !joints.every(Number.isFinite)
        )
          throw new Error('Nonfinite robot ' + id + ' at tick ' + tick)
        observe(driverSpeed, vx * vx + vz * vz, time, id)
      }
      const pieces = world.pieces
      for (const { id, kind, position, velocity, spin, rotation, bend } of pieces) {
        const [x, y, z] = position,
          [vx, vy, vz] = velocity
        if (
          !Number.isFinite(
            x +
              y +
              z +
              vx +
              vy +
              vz +
              spin[0] +
              spin[1] +
              spin[2] +
              rotation[0] +
              rotation[1] +
              rotation[2] +
              rotation[3],
          ) ||
          (bend && !bend.every(Number.isFinite))
        )
          throw new Error('Nonfinite ' + kind + ' ' + id + ' at tick ' + tick)
        observe(pieceSpeed, vx * vx + vy * vy + vz * vz, time, id)
        const prev = last.get(id)
        if (prev)
          observe(pieceStep, (x - prev[0]) ** 2 + (y - prev[1]) ** 2 + (z - prev[2]) ** 2, time, id)
        last.set(id, position)
      }
      if (tick % stride === 0 || tick === ticks) {
        const { phase, blue, red } = session.match.score()
        if (!Number.isFinite(blue + red)) throw new Error('Nonfinite score at tick ' + tick)
        samples.push({ time, phase, blue, red, pieces: pieces.length, world: world.hash() })
      }
    }
    observeTick(0)
    for (let i = 1; i <= ticks; i++) {
      session.advance(1, neutral)
      observeTick(i)
    }
    const final = samples.at(-1)!
    // Visit actual recording times in reverse. Points are discrete.
    for (const sample of [...samples].reverse()) {
      const frame = session.frame(sample.time)
      if (
        frame.score.blue !== sample.blue ||
        frame.score.red !== sample.red ||
        frame.score.phase !== sample.phase ||
        frame.pieces.length !== sample.pieces
      )
        throw new Error('Replay disagrees with live play at ' + sample.time + 's')
    }
    if (final.world !== world.hash()) throw new Error('Replay mutated the live world')
    return {
      year: season.year,
      seed,
      ticks,
      rate: world.rate,
      complete: session.done,
      final,
      driverSpeed,
      pieceSpeed,
      pieceStep,
      samples,
    }
  } finally {
    session.dispose()
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      seed: { type: 'string' },
      seconds: { type: 'string' },
      repeat: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  })
  if (positionals.length !== 1)
    throw new Error(
      'Usage: bun run check:season <year or local game.ts> [--seed N] [--seconds N] [--repeat] [--json]',
    )
  const [input] = positionals
  const file = /^\d{4}$/.test(input) ? 'src/' + input + '/game.ts' : input
  if (!/\.[mc]?ts$/.test(file) || /^([a-z][\w+.-]*:|\/\/)/i.test(file))
    throw new Error('Expected a local TypeScript season module')
  const { season } = await import(pathToFileURL(resolve(file)).href)
  if (!season?.create)
    throw new Error(
      'Export a season with a create function. Carbon and Encore have their own match tools.',
    )
  const run = () =>
    inspectSeason(
      season,
      Number(values.seed ?? season.year),
      Number(values.seconds ?? season.duration),
    )
  const outcome = await run()
  if (values.repeat && !isDeepStrictEqual(await run(), outcome))
    throw new Error('Seeded match failed to repeat')
  if (values.json) return console.log(JSON.stringify(outcome, null, 2))
  const { seed, rate, ticks, final } = outcome
  console.log(season.year, season.name, '· seed', seed, '·', ticks, 'ticks at', rate, 'Hz')
  console.log(
    final.time + 's ·',
    final.phase,
    '· Blue',
    final.blue,
    'Red',
    final.red,
    '·',
    final.pieces,
    'pieces ·',
    final.world,
  )
  for (const [name, { value, time, id }, unit] of [
    ['Peak drive', outcome.driverSpeed, 'm/s'],
    ['Peak piece speed', outcome.pieceSpeed, 'm/s'],
    ['Longest piece step', outcome.pieceStep, 'm'],
  ] as const)
    if (id >= 0) console.log(name, value.toFixed(4), unit, '· id', id, 'at', time.toFixed(4) + 's')
  if (values.repeat) console.log('Both runs agree, including the five-second checkpoints.')
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
