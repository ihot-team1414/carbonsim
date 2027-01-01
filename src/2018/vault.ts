import type { Alliance } from '../../shared/game'
import { type Pose, type RigidWorld, type Vec3 } from '../../shared/physics/rigid'
import { blend, clamp, identity, mix } from '../../shared/physics/rigid/math'
import { autonomous, duration, cubeHeight, exchangeZ, forward, fromWall, inch } from './dimensions'
import { beltHeight, columns, vaultBottom, vaultDepth, vaultZ, type Power } from './stations'

type Transfer = { id: number; start: number; from: Pose; column?: Power }
const bankOrder: Power[] = ['levitate', 'boost', 'force']

/** One exchange attendant per wall. Carry the same body through the tunnel,
 * behind the wall and into a column. It must fall free and settle there. */
export class Vault {
  readonly count = { force: 0, levitate: 0, boost: 0 }
  readonly played = { force: false, levitate: false, boost: false }
  readonly credited = new Set<number>()
  private pending = new Map<number, Power>()
  private transfer?: Transfer
  preferred?: Power
  constructor(readonly side: Alliance) {}
  get cubes() {
    return this.credited.size
  }
  get busy() {
    return !!this.transfer || this.pending.size > 0
  }
  private column() {
    if (this.preferred && this.count[this.preferred] < 3) return this.preferred
    return bankOrder.find((p) => this.count[p] < 3)
  }
  private accept(world: RigidWorld) {
    const id = world.settled(this.side + 'Belt')[0]
    if (id === undefined) return
    const piece = world.get(id)
    if (!piece || this.credited.has(id)) return
    const supported = world
      .contacts(id)
      .some(
        ({ other, normal }) =>
          other.type === 'fixture' && other.id === this.side + 'Exchange' && normal[1] < -0.5,
      )
    if (!supported || !world.take(this.side + 'Hand', id)) return
    const { position, rotation } = piece
    this.transfer = { id, start: world.time, from: { position, rotation }, column: this.column() }
    this.preferred = undefined
  }
  private carry(world: RigidWorld, { id, start, from, column }: Transfer) {
    const hand = this.side + 'Hand'
    const elapsed = world.time - start
    const z = exchangeZ(this.side)
    const point = (d: number, y: number, offset = z): Vec3 => [fromWall(this.side, -d), y, offset]
    const belt = point(0.865, beltHeight + cubeHeight / 2 + 0.005)
    const lifted = point(1.125, 0.784)
    const level = column
      ? vaultBottom + (this.count[column] + 0.5) * cubeHeight + 0.018
      : 20 * inch + cubeHeight / 2 + 0.006
    const ready = column
      ? point(vaultDepth - 0.45, level, vaultZ(this.side, column))
      : point(0.725, level)
    const placed = column
      ? point(vaultDepth, level, vaultZ(this.side, column))
      : point(0.215, level)
    if (elapsed > 2.1) {
      if (column) {
        world.open(hand)
        this.pending.set(id, column)
      } else {
        world.open(hand, { velocity: [1.6 * forward(this.side), 0, 0] })
      }
      this.transfer = undefined
      return
    }
    const position =
      elapsed < 0.49
        ? mix(from.position, belt, elapsed / 0.49)
        : elapsed < 0.9
          ? mix(belt, lifted, (elapsed - 0.49) / 0.41)
          : elapsed < 1.7
            ? mix(lifted, ready, (elapsed - 0.9) / 0.8)
            : mix(ready, placed, (elapsed - 1.7) / 0.4)
    world.present(hand, {
      position,
      rotation: blend(from.rotation, identity, clamp((elapsed - 0.46) / 0.4, 0, 1)),
    })
  }
  step(world: RigidWorld) {
    if (world.time < autonomous) return
    for (const [id, column] of this.pending) {
      const piece = world.get(id)
      if (
        !piece ||
        fromWall(this.side, piece.position[0]) > -vaultDepth + 0.23 ||
        piece.position[1] < vaultBottom
      ) {
        this.pending.delete(id)
        continue
      }
      if (!world.settled(this.side + column).includes(id)) continue
      const supported = world
        .contacts(id)
        .some(
          ({ normal, other }) =>
            normal[1] < -0.5 &&
            ((other.type === 'fixture' && other.id === this.side + 'Vault') ||
              (other.type === 'piece' && this.credited.has(other.id))),
        )
      if (!supported) continue
      this.pending.delete(id)
      this.credited.add(id)
      this.count[column]++
    }
    if (this.transfer) this.carry(world, this.transfer)
    else if (!this.pending.size) this.accept(world)
  }
}

export type Effect = { side: Alliance; power: 'force' | 'boost'; level: number; until: number }
export class PowerUps {
  readonly blue = new Vault('blue')
  readonly red = new Vault('red')
  active?: Effect
  queued?: Effect
  advance(now: number) {
    while (this.active && now + 1e-8 >= this.active.until) {
      this.active = this.queued
      this.queued = undefined
    }
  }
  press(side: Alliance, power: Power, time: number) {
    const { count, played } = this[side]
    const level = count[power]
    if (time < autonomous || time >= duration || played[power] || !level) return false
    if (power === 'levitate') {
      if (level < 3) return false
    } else {
      if (this.active?.side === side || this.queued) return false
      const effect = { side, power, level, until: (this.active?.until ?? time) + 10 }
      if (this.active) this.queued = effect
      else this.active = effect
    }
    played[power] = true
    return true
  }
  affects(side: Alliance, power: Effect['power'], goal: 'scale' | 'switch') {
    const e = this.active
    return (
      e?.side === side &&
      e.power === power &&
      (e.level === 3 || e.level === (goal === 'scale' ? 2 : 1))
    )
  }
  lights(side: Alliance, lights: Record<string, number>, color: number, time: number) {
    const { played, count } = this[side]
    for (const column of columns) {
      const waiting = this.queued?.side === side && this.queued.power === column
      for (let i = 0; i < 5; i++) {
        lights[side + column + i] = played[column]
          ? waiting && Math.floor(time * 4) % 2
            ? 0x382f26
            : color
          : i < count[column]
            ? 0xffcf2e
            : 0x362f27
      }
    }
  }
}
