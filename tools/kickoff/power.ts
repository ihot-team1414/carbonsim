import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  availableTorque,
  defaultBattery,
  powertrain,
  type Battery,
  type MotorLoad,
} from '../../shared/physics/powertrain'

type Request = { loads: MotorLoad[]; battery?: Battery }

// Illustrative simultaneous arm and roller loads. Replace these with measured settings.
const example: Request = {
  battery: { ...defaultBattery, otherWatts: 560 },
  loads: [
    {
      motor: 'krakenX60',
      count: 2,
      ratio: 60,
      efficiency: 0.85,
      currentLimit: 60,
      supplyLimit: 40,
      speed: 3,
      torque: 78,
    },
    {
      motor: 'neo550',
      ratio: 3,
      efficiency: 0.85,
      currentLimit: 27,
      supplyLimit: 22,
      speed: 200,
      torque: 0.35,
    },
  ],
}

const help = `bun tools/kickoff/power.ts [--json] [file.json|-]
  Omit the file to run the example. Use - to read JSON on stdin.
  --example   Print the editable input JSON and exit.
  --json      Print machine-readable results.
  Exit 0 for a feasible request, 1 for exceeded limits, 2 for bad input.
  See docs/kickoff/power.md for units, defaults and assumptions.`

function readRequest(path: string): Request {
  const data = JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'))
  if (!data || typeof data !== 'object' || !Array.isArray(data.loads))
    throw new Error('Expected an object with a loads array and optional battery')
  for (const key of Object.keys(data))
    if (key !== 'loads' && key !== 'battery') throw new Error(`Unknown setting ${key}`)
  // The CLI tries each axis against the others to find its maximum torque.
  if (data.loads.length > 128) throw new Error('Expected at most 128 motor groups')
  return data
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { help: { type: 'boolean' }, example: { type: 'boolean' }, json: { type: 'boolean' } },
  })
  if (values.help) return console.log(help)
  if (positionals.length > 1 || (values.example && positionals.length)) throw new Error(help)
  if (values.example) return console.log(JSON.stringify(example, null, 2))
  const { loads, battery } = positionals.length ? readRequest(positionals[0]) : example
  const result = powertrain(loads, battery)
  if (!result.feasible) process.exitCode = 1
  const report = result.loads.map((point, i) => ({
    ...point,
    motor: loads[i].motor,
    availableTorque: availableTorque(
      loads[i],
      point.speed,
      battery,
      loads.filter((_, j) => i !== j),
    ),
  }))
  if (values.json) return console.log(JSON.stringify({ ...result, loads: report }, null, 2))

  const { busVolts, watts, supplyAmps, overloaded, brownout } = result
  const status = result.feasible ? 'FEASIBLE' : 'LIMIT EXCEEDED'
  const source = overloaded
    ? 'no steady bus voltage'
    : `${busVolts.toFixed(1)} V, ${supplyAmps.toFixed(0)} A${brownout ? ', brownout risk' : ''}`
  console.log(`${status}  ${watts.toFixed(0)} W requested, ${source}`)
  for (const [i, m] of report.entries()) {
    const name = typeof m.motor === 'string' ? m.motor : 'custom'
    const limit =
      m.availableTorque === null ? 'unavailable' : `${m.availableTorque.toPrecision(3)} N·m`
    console.log(
      `  [${i}] ${m.count} × ${name}  ${m.torque} N·m at ${m.speed} rad/s, motoring capacity ${limit}`,
    )
    const supply = overloaded ? 'supply unavailable' : `${m.supplyAmps.toFixed(1)} A supply`
    console.log(
      `      Each motor requests ${m.volts.toFixed(1)} V, ${m.current.toFixed(1)} A stator, ` +
        `${supply}, ~${m.copperWatts.toFixed(0)} W resistive loss`,
    )
    if (loads[i].currentLimit === undefined || loads[i].supplyLimit === undefined)
      console.log('      Only specified current limits are checked')
    if (m.exceeded.length) console.log('      Exceeded ' + m.exceeded.join(', '))
  }
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  }
}
