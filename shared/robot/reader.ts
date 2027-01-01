// Read only the fields we understand into fresh data. Never pass an untrusted
// object through to the simulation just because its required fields look right.
import type { Quat, Vec3 } from './index'

type Read<T> = (value: unknown, path: string) => T
type Json = Record<string, unknown>

export class Reader {
  readonly problems: string[] = []
  // A file or link also has size limits. Typed fixtures can be as small as
  // one shaft in a press, or cover a whole field.
  constructor(readonly importing = false) {}

  say(text: string) {
    if (this.problems.length < 12) this.problems.push(text)
  }

  object(value: unknown, path: string): Json {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const proto = Object.getPrototypeOf(value)
      if (proto === Object.prototype || proto === null) return value as Json
    }
    this.say(`${path} should be an object`)
    return {}
  }

  list<T>(value: unknown, path: string, limit: number, read: Read<T>): T[] {
    if (!Array.isArray(value)) this.say(`${path} should be a list`)
    else if (this.importing && value.length > limit)
      this.say(`${path} has ${value.length} entries, more than ${limit}`)
    else {
      const items: T[] = []
      for (let i = 0; i < value.length && this.problems.length < 12; i++)
        items.push(read(value[i], `${path}[${i}]`))
      return items
    }
    return []
  }

  // These dictionaries are indexed by commands, pose names and game pieces
  // from outside the file. Unknown names must always resolve to undefined.
  record<T>(value: unknown, path: string, read: Read<T>, extraKey?: string): Record<string, T> {
    const data = this.object(value, path)
    const result: Record<string, T> = Object.create(null)
    const keys = Object.keys(data)
    const count = keys.length - (extraKey && Object.hasOwn(data, extraKey) ? 1 : 0)
    if (this.importing && count > 200) this.say(`${path} has more than 200 entries`)
    else
      for (const key of keys) {
        if (this.problems.length >= 12) break
        this.name(key, `${path} key`)
        result[key] = read(data[key], `${path}.${key}`)
      }
    return result
  }

  text(value: unknown, path: string, allowEmpty = false) {
    if (typeof value === 'string' && (allowEmpty || value.trim())) return value
    this.say(`${path} should be text`)
    return ''
  }

  name(value: unknown, path: string) {
    const name = this.text(value, path)
    if (Object.hasOwn(Object.prototype, name) || name === 'prototype')
      this.say(`${path} uses the reserved name ${name}`)
    return name
  }

  number(value: unknown, path: string, low = -1000, high = 1000) {
    if (typeof value !== 'number' || !Number.isFinite(value)) this.say(`${path} should be a number`)
    else if (value < low || value > high)
      this.say(`${path} is ${value}. It should be between ${low} and ${high}`)
    else return value
    return 0
  }

  vector(value: unknown, path: string, low = -1000, high = 1000): Vec3 {
    if (!Array.isArray(value) || value.length !== 3) {
      this.say(`${path} should be 3 numbers`)
      return [0, 0, 0]
    }
    return [
      this.number(value[0], `${path}[0]`, low, high),
      this.number(value[1], `${path}[1]`, low, high),
      this.number(value[2], `${path}[2]`, low, high),
    ]
  }

  rotation(value: unknown, path: string): Quat {
    if (!Array.isArray(value) || value.length !== 4) {
      this.say(`${path} should be 4 numbers`)
      return [0, 0, 0, 1]
    }
    const q: Quat = [
      this.number(value[0], `${path}[0]`),
      this.number(value[1], `${path}[1]`),
      this.number(value[2], `${path}[2]`),
      this.number(value[3], `${path}[3]`),
    ]
    // Measured pocket rotations are sometimes rounded to four decimals.
    if (Math.abs(Math.hypot(...q) - 1) > 1e-4) this.say(`${path} needs a unit quaternion`)
    return q
  }
}
