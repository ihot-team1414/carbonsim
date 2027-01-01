// bun tools/kickoff/robot.ts --piece fuel --gap 0.13 -o robot.json
import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { materialIds, materials } from '../../shared/materials'
import {
  makePrototype,
  prototypeDefaults,
  prototypeRanges,
  type PrototypeOptions,
} from '../../shared/robot/prototype'

const flags = new Map(
  (Object.keys(prototypeDefaults) as (keyof PrototypeOptions)[]).map((key) => [
    key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()),
    key,
  ]),
)

function usage() {
  console.log('bun tools/kickoff/robot.ts [options] [-o ROBOT.json]')
  console.log('Writes a new Bench robot file, or JSON on stdout without -o.')
  console.log('Use metres, kg, m/s, N per shaft and degrees. Frame size excludes pads.')
  console.log(
    'Gap is the clear distance between treads. With a new diameter, thickness defaults to diameter and gap to 13/15 of it.',
  )
  console.log(
    'Wheel materials include ' +
      materialIds.filter((id) => 'wheel' in materials[id]).join(', ') +
      '.',
  )
  for (const [flag, key] of flags) {
    const range = Object.hasOwn(prototypeRanges, key)
      ? prototypeRanges[key as keyof typeof prototypeRanges].join(' to ')
      : ''
    console.log('  --' + flag.padEnd(18), String(prototypeDefaults[key]).padEnd(19), range)
  }
}

async function main() {
  const { tokens } = parseArgs({
    args: process.argv.slice(2),
    tokens: true,
    options: {
      ...Object.fromEntries(Array.from(flags.keys(), (name) => [name, { type: 'string' }])),
      output: { type: 'string', short: 'o' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const options: Partial<PrototypeOptions> = {}
  let output: string | undefined
  const seen = new Set<string>()
  for (const token of tokens) {
    if (token.kind !== 'option') continue
    const { name, value } = token
    if (name === 'help') return usage()
    if (seen.has(name)) throw new Error(`--${name} was specified twice`)
    seen.add(name)
    if (!value?.trim()) throw new Error(`--${name} needs a value`)
    if (name === 'output') {
      output = value
      continue
    }
    const key = flags.get(name)!
    const numeric = typeof prototypeDefaults[key] === 'number'
    if (numeric && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value))
      throw new Error(`--${name} needs a decimal number`)
    Object.assign(options, { [key]: numeric ? Number(value) : value })
  }
  const json = JSON.stringify(makePrototype(options), null, 2) + '\n'
  if (output) await writeFile(output, json, { flag: 'wx' })
  else process.stdout.write(json)
}

if (import.meta.main)
  main().catch((error: Error) => {
    console.error(error.message)
    process.exitCode = 1
  })
