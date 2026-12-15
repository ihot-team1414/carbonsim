import { draw } from '../../shared/sim'
import type { Strategy } from './strategy'

// Simulation assumptions for drive-team calls. Each stream has its own
// seeded schedule, so a retry cannot change camera, motor or shot noise.
export class Radio {
  sent = 0
  lost = 0
  received = 0
  delay = 0
  constructor(readonly seed: number) {}
  channel<T>(id: number) {
    return new Channel<T>(this, this.seed ^ Math.imul(id, 0x6b43a921))
  }
}

type Message<T> = { sent: number; due: number; value: T }
export class Channel<T> {
  private pending: Message<T>[] = []
  private latest?: Message<T>
  private slot = -1
  constructor(
    private radio?: Radio,
    private seed = 0,
  ) {}
  clear() {
    this.pending.length = 0
    this.latest = undefined
  }
  // Sample by value at most five times per simulated second. The writer
  // returns only the fields being called out, never a live player or Note.
  send(now: number, write: (position: (n: number) => number) => T) {
    if (!this.radio) {
      this.latest = { sent: now, due: now, value: write((n) => n) }
      return
    }
    const slot = Math.floor(now * 5 + 1e-8)
    if (slot <= this.slot) return
    this.slot = slot
    this.radio.sent++
    const noise = (axis: number) => draw(this.seed, slot * 32 + axis)
    if (noise(0) < 0.1) {
      this.radio.lost++
      return
    }
    let axis = 2
    const value = write((n) => n + (noise(axis++) - 0.5) * 0.3)
    this.pending.push({ sent: now, due: now + 0.18 + 0.3 * noise(1), value })
  }
  read(now: number) {
    for (let i = 0; i < this.pending.length;) {
      const packet = this.pending[i]
      if (packet.due > now) {
        i++
        continue
      }
      this.pending.splice(i, 1)
      if (this.latest && packet.sent <= this.latest.sent) continue
      this.latest = packet
      if (this.radio) {
        this.radio.received++
        this.radio.delay += packet.due - packet.sent
      }
    }
    if (this.latest && now >= this.latest.due && now - this.latest.sent < 0.9)
      return this.latest.value
  }
}

// Repeat a missed call only while the coach still wants this rotation.
// The receiving lineup must independently pass all live safety checks.
export class LineupCall {
  private plan?: Strategy
  private link?: Channel<Strategy>
  constructor(radio?: Radio) {
    this.link = radio?.channel(1)
  }
  ready(now: number, plan?: Strategy) {
    if (!this.link) return !!plan
    if (this.plan !== plan) {
      this.link.clear()
      this.plan = plan
    }
    if (!plan) return false
    this.link.send(now, () => plan)
    return this.link.read(now) === plan
  }
}
