import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { loadPhysics } from '../../shared/physics/rigid'
import {
  calibrate,
  calibrationTests,
  type CalibrationReport,
  type CalibrationSetup,
  type Measurement,
} from '../../shared/trial/calibrate'

const columns = ['height_m', 'rebound_m', 'time_s', 'speed_m_s', 'distance_m', 'depth_m', 'force_N']
const header = ['source', 'id', 'split', 'test', 'surface', ...columns].join(',')
const usage = `bun tools/kickoff/calibrate.ts FILE.csv [--mass kg --radius m] [--inertia-ratio I/(mr²)]
    [--drag kg/m] [--material foamBall] [--wheel compliantWheel] [--json]

CSV header
${header}

Use source measured or synthetic and split fit or holdout. Fill exactly two numeric cells per row.
${Object.entries(calibrationTests)
  .map(([name, fields]) => '  ' + name + '  ' + fields.join(', '))
  .join('\n')}
Only drop and slide take a catalog surface. Use fixed --drag for drops without flight trials.
Every test needs two fit runs (three for skin) and one holdout.

Try the synthetic example
bun tools/kickoff/calibrate.ts tools/kickoff/examples/calibration.csv --mass 0.215 --radius 0.075
See docs/kickoff/calibration.md for rigs, example data and interpretation.`

function decimal(label: string, text: string) {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(Number(text)))
    throw new Error(label + ' needs a decimal number in SI units')
  return Number(text)
}

/** A fixed numeric spreadsheet. No embedded delimiters or multiline fields. */
export function parseCalibrationCsv(csv: string) {
  const lines = csv.trim().split(/\r?\n/)
  const cells = (line: string) => line.split(',').map((s) => s.trim().replace(/^"([^"]*)"$/, '$1'))
  if (cells(lines[0]).join(',') !== header) throw new Error('Expected CSV header ' + header)
  const rows: Measurement[] = []
  let source: CalibrationSetup['source'] | undefined
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const label = 'CSV line ' + (i + 1)
    const [kind, id, split, test, surface, ...fields] = cells(lines[i])
    if (fields.length !== columns.length)
      throw new Error(label + ' has the wrong number of columns')
    if (kind !== 'synthetic' && kind !== 'measured')
      throw new Error(label + ' needs synthetic or measured')
    if (source && source !== kind) throw new Error(label + ' mixes synthetic and measured data')
    source = kind
    if (!/^[A-Za-z0-9_.-]+$/.test(id)) throw new Error(label + ' needs a trial ID')
    if (split !== 'fit' && split !== 'holdout') throw new Error(label + ' needs fit or holdout')
    if (!Object.hasOwn(calibrationTests, test)) throw new Error(label + ' has an unknown test')
    const name = test as Measurement['test']
    const [input, observed] = calibrationTests[name]
    columns.forEach((column, j) => {
      if (column !== input && column !== observed && fields[j])
        throw new Error(label + ' unexpected ' + column + ' for ' + test)
    })
    rows.push({
      id,
      split,
      test: name,
      surface: (surface || undefined) as Measurement['surface'],
      input: decimal(label + ' ' + input, fields[columns.indexOf(input)]),
      observed: decimal(label + ' ' + observed, fields[columns.indexOf(observed)]),
    })
  }
  if (!source) throw new Error('No calibration measurements')
  return { source, rows }
}

function describe({ source, setup, piece, wheel, fitted, tests }: CalibrationReport) {
  const n = (value: number) => Number(value.toPrecision(6))
  console.log(
    source === 'synthetic' ? 'SYNTHETIC example data' : 'MEASURED input (as labeled in CSV)',
  )
  const property = (
    field: string,
    value: number,
    unit: string,
    fallback: string = setup.material,
  ) =>
    console.log(
      field.padEnd(22),
      n(value),
      unit,
      fitted.includes(field) ? '(fit)' : '(' + fallback + ')',
    )
  property('material.restitution', piece.material.restitution, '')
  property('material.friction', piece.material.friction, '')
  property('skin.stiffness', piece.skin.stiffness, 'N/m')
  property('skin.firm', piece.skin.firm, 'm')
  property('skin.relaxation', piece.skin.relaxation, 's')
  if (piece.drag !== undefined) property('drag', piece.drag, 'kg/m', 'fixed input')
  property('wheel.stiffness', wheel.stiffness, 'N/m', setup.wheel)
  property('wheel.friction', wheel.friction, '', setup.wheel)
  for (const { test, columns, fit, holdout, rows } of tests) {
    console.log('\n' + test, '·', columns[1], '· RMSE')
    console.log(
      'fit',
      n(fit.rmse),
      '(n=' + fit.count + ')',
      '· holdout',
      n(holdout.rmse),
      '(n=' + holdout.count + ')',
    )
    const table = [
      ['id', 'split', 'surface', columns[0], 'observed', 'predicted', 'residual'],
      ...rows.map((r) => [
        r.id,
        r.split,
        r.surface ?? '-',
        String(r.input),
        String(n(r.observed)),
        String(n(r.predicted)),
        String(n(r.residual)),
      ]),
    ]
    const widths = table[0].map((_, i) =>
      table.reduce((max, row) => Math.max(max, row[i].length), 0),
    )
    for (const line of table)
      console.log(
        line
          .map((cell, i) => (i < 3 ? cell.padEnd(widths[i]) : cell.padStart(widths[i])))
          .join('  '),
      )
  }
}

export async function runCalibration(args: string[]) {
  const { positionals, values, tokens } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      mass: { type: 'string' },
      radius: { type: 'string' },
      drag: { type: 'string' },
      'inertia-ratio': { type: 'string' },
      material: { type: 'string' },
      wheel: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(usage)
  if (positionals.length !== 1) throw new Error(usage)
  const seen = new Set<string>()
  for (const token of tokens) {
    if (token.kind !== 'option') continue
    if (seen.has(token.name)) throw new Error('--' + token.name + ' was specified twice')
    seen.add(token.name)
  }
  const { source, rows } = parseCalibrationCsv(await readFile(positionals[0], 'utf8'))
  const numeric = (key: 'mass' | 'radius' | 'drag' | 'inertia-ratio') =>
    values[key] === undefined ? undefined : decimal('--' + key, values[key])
  if (rows.some((row) => row.test === 'drop')) await loadPhysics()
  const report = calibrate(
    {
      source,
      material: values.material as CalibrationSetup['material'],
      wheel: values.wheel as CalibrationSetup['wheel'],
      mass: numeric('mass'),
      radius: numeric('radius'),
      inertiaRatio: numeric('inertia-ratio'),
      drag: numeric('drag'),
    },
    rows,
  )
  if (values.json) console.log(JSON.stringify(report, null, 2))
  else describe(report)
}

if (import.meta.main)
  runCalibration(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
