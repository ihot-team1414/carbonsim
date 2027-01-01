import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  frameCsv,
  frameDefaults,
  frameStocks,
  frameSummary,
  frameTrial,
  type FrameSetup,
} from '../../shared/trial/frame'

const usage = `bun tools/kickoff/frame.ts [case.json|-] [--mode impact|turn] [--rate Hz]
  Omit the file for the bench defaults. Use - to read the full setup from stdin.
  --example   Print an editable setup in SI units.
  --json      Print settings, selected results and a comparison varying A.
  --trace     Include all samples of the selected pair in JSON.
  --csv       Print the selected pair as a CSV time series.
  Invalid input exits 2. See docs/kickoff/frame-trial.md for units and limits.`

function main() {
  const flag = { type: 'boolean' } as const
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: flag,
      example: flag,
      json: flag,
      trace: flag,
      csv: flag,
      mode: { type: 'string' },
      rate: { type: 'string' },
    },
  })
  if (values.help) return console.log(usage)
  const [file] = positionals
  if (
    positionals.length > 1 ||
    (values.example && file) ||
    (values.csv && (values.json || values.trace))
  )
    throw new Error(usage)
  const setup: FrameSetup =
    file === undefined
      ? { ...frameDefaults }
      : JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'))
  if (values.mode !== undefined) {
    if (values.mode !== 'impact' && values.mode !== 'turn') throw new Error(usage)
    setup.mode = values.mode
  }
  if (values.example) return console.log(JSON.stringify(setup, null, 2))
  const rate = values.rate === undefined ? undefined : Number(values.rate)
  const trace = frameTrial(setup, rate)
  if (values.csv) return console.log(frameCsv(trace))

  const result = frameSummary(trace)
  const comparison = frameStocks.map((a) =>
    a === setup.a ? result : frameSummary(frameTrial({ ...setup, a }, rate)),
  )
  if (values.json || values.trace)
    return console.log(
      JSON.stringify({
        setup,
        result,
        comparison,
        ...(values.trace && { samples: trace.samples }),
      }),
    )

  const impact = setup.mode === 'impact'
  const mm = (metres: number) => +(1000 * metres).toFixed(3)
  console.log(
    impact
      ? `Intake clash at ${setup.closingSpeed} m/s closing speed on two ${setup.cartMass} kg carts, ${setup.skin} N/m skin`
      : `Panel turn at ${setup.driveSpeed} m/s, reaching ${setup.yawRate} rad/s in ${setup.riseTime} s`,
  )
  console.log(
    `${mm(setup.length - setup.clamp)} mm free × ${mm(setup.height)} mm high × ${mm(setup.thickness)} mm thick, ${mm(setup.clamp)} mm backed, ${setup.tipMass} kg at each tip`,
  )
  console.log(`Absolute peaks at ${result.rate} Hz with B = ${setup.b}. * marks the selected A.`)
  console.log(
    '  A material      A flex mm   B flex mm   A clamp N   B clamp N' +
      (impact ? '   Contact N   Impulse N s' : ''),
  )
  const cell = (v: number) => v.toFixed(3).padStart(12)
  for (const row of comparison) {
    const status = row.stopped
      ? `   Partial at ${row.durationS.toFixed(4)} s (${row.stopped} limit)`
      : row.inContact
        ? '   Still in contact'
        : ''
    console.log(
      (row === result ? '* ' : '  ') +
        row.a.stock.padEnd(13) +
        [
          mm(row.a.flexM),
          mm(row.b.flexM),
          row.a.clampN,
          row.b.clampN,
          ...(impact ? [row.contactN, row.impulseNs] : []),
        ]
          .map(cell)
          .join('') +
        status,
    )
  }
  console.log(
    'Ideal clamps and small rotations. Check convergence and measured loads before sizing parts.',
  )
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  }
}
