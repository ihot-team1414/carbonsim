import { stations } from '../fieldLayout'
import { column, type Call } from './coach'
import { instruction } from './coachView'
import { dock, reflect, side, duration, type Robot, type Frame } from './game'
import { endgame, returnTime } from './balance'
import { describePickup } from './nextPiece'

export type Controls = 'xbox' | 'ps' | 'keys'
const { abs, hypot } = Math
type Target = Call | null | undefined
function returnToStation(left: number, held: Robot['held'], call: Target) {
  return left <= returnTime || (left <= endgame && !held && !call)
}

const nodeLine = (i: number, call: Call) =>
  'node' + (Math.floor(call.id / 9) * 9 + column(i, call.id))
function pickupLine(frame: Frame, i: number, call: Target) {
  if (!call?.pickup) return
  const b = frame.robots[i]
  // Queue up the next run as the arm goes out, before the current piece lands.
  if (b.held && dock - reflect(b.x, i) > 2.2 && b.task === 'stow') return
  return describePickup(call.pickup, i).voice
}

// Ordered alternatives evaluated against the latest snapshot. No backlog.
export function options(
  frame: Frame,
  i: number,
  call: Target,
  operator: boolean,
  device: Controls,
) {
  const b = frame.robots[i],
    left = duration - frame.time
  const fresh = (t?: number) => t !== undefined && frame.time - t < 1.5
  const words: string[] = []
  const deck = b.docking
  if (left <= 0) return words
  if (left <= 5 && left > 3)
    words.push(deck === 'Balanced' || deck === 'Balancing' ? 'late' : 'hurry')
  if (left <= 10 && left > 8) words.push('time')
  if (deck) {
    if (deck === 'Balanced') words.push('stable', 'keep')
    else if (deck === 'Climbing') words.push('climb')
    else if (deck === 'Balancing') words.push('balance')
    else words.push('approach')
    return words
  }
  if (returnToStation(left, b.held, call)) {
    if (left > returnTime - 3) words.push('return')
    words.push(device === 'keys' ? 'dockKeys' : device === 'ps' ? 'dockPS' : 'dock', 'final')
    return words
  }
  if (left <= endgame && left > endgame - 2) words.push('endgame')
  const source = pickupLine(frame, i, call)
  if (call?.pending) return source ? [...words, source] : words
  if (!b.held && fresh(b.scoredAt)) words.push(b.placed?.length % 2 ? 'good' : 'next')
  if (!b.held && b.status === 'Missed') words.push('miss')
  if (!call) return [...words, 'blocked']
  const kind = call.piece === 'cone' ? 'Cone' : 'Cube'
  const col = column(i, call.id),
    row = Math.floor(call.id / 9)
  const node = nodeLine(i, call)
  const align = device === 'keys' ? 'keys' : 'align'
  const speed = hypot(b.vx, b.vz)
  if (b.held && fresh(b.collectedAt)) words.push('got' + kind)
  if (speed > 0.45) {
    // Call traffic only when the relative motion predicts a close pass.
    const conflict = frame.robots.some((p, j) => {
      if (j === i) return false
      const dx = p.x - b.x,
        dz = p.z - b.z,
        vx = p.vx - b.vx,
        vz = p.vz - b.vz
      const t = -(dx * vx + dz * vz) / Math.max(0.01, vx * vx + vz * vz)
      return (
        t > 0 && t < 1.15 && dx * b.vx + dz * b.vz > 0 && hypot(dx + t * vx, dz + t * vz) < 1.12
      )
    })
    if (conflict) words.push('pass')
    const near = stations.find((s) => abs(b.x - s.x) < 1.7 && (s.x - b.x) * b.vx > 0)
    if (near && abs(b.z - near.z) < near.halfWidth) words.push('easy')
    if (near && b.z < near.z - near.halfWidth) words.push('bump')
  }
  if (!b.held) {
    if (b.task === 'ground' || b.task === 'single' || b.task === 'shelf') {
      words.push(b.task === 'single' ? 'single' : 'pickup' + kind, b.alignment ? 'intake' : align)
    } else if (call.pickup && source) {
      words.push(source)
      const dx = call.pickup.x - b.x,
        dz = call.pickup.z - b.z
      if (hypot(dx, dz) < 3.2) {
        if (dx * Math.cos(b.yaw) + dz * Math.sin(b.yaw) < 0) words.push('behind')
        else if (abs(dz) > 0.55) words.push(dz * side(i) > 0 ? 'pickupLeft' : 'pickupRight')
        else if (abs(dz * Math.cos(b.yaw) - dx * Math.sin(b.yaw)) < 0.35) words.push('ahead')
      }
      if (call.pickup.source === 'double') words.push('double' + kind)
    } else if (!call.pickup) words.push('double' + kind)
    if (fresh(b.scoredAt)) words.push('clear')
    if (operator && b.mode !== call.piece && b.task === 'stow') words.push('switch' + kind)
    words.push(node)
    if (left < 42 && left > endgame) words.push('coming')
  } else {
    const { voice } = instruction(b, i, call, operator)
    if (frame.time < 1) words.push('go')
    if (voice && voice !== 'home') words.push(voice === 'align' ? align : voice)
    if (source) words.push(source)
    if (left < endgame - 3) words.push('finish')
    words.push(node)
    if (call.link) words.push('link')
    if (voice === 'home') words.push('home')
    words.push(col <= 3 ? 'left' : col <= 6 ? 'center' : 'right')
    if (row === 2) words.push('low')
  }
  return words
}

export class Commentary {
  private said = new Map<string, number>()
  private restingSince = 0
  private previous = ''
  private next = 0
  private loaded = false
  private lastSource = ''
  private lastNode = ''
  private announced = ''
  private changedAt = 0
  private delivering = false
  private redirect = ''
  // Called on each rendered snapshot, even during speech. Return a replacement
  // only for a time-sensitive change. An empty string cancels obsolete advice.
  choose(frame: Frame, i: number, call: Target, operator: boolean, device: Controls, busy = false) {
    const { time } = frame
    const b = frame.robots[i]
    const climbing = returnToStation(duration - time, b.held, call) || b.docking
    const source = climbing ? '' : (pickupLine(frame, i, call) ?? '')
    const node = call && !call.pending ? nodeLine(i, call) : ''
    const collected = !!b.held && !this.loaded && time - (b.collectedAt ?? -100) < 0.4
    const released = !b.held && this.loaded
    const placing = !!(
      operator &&
      call &&
      b.held &&
      instruction(b, i, call, operator).voice === 'place'
    )
    const ready = placing && !this.delivering
    this.delivering = placing
    this.loaded = !!b.held
    if (collected) {
      this.lastSource = ''
      this.redirect = ''
      this.announced = ''
      this.said.delete('miss')
    }
    if (source !== this.lastSource) {
      this.changedAt = time
      // A replacement may have been called recently. Announce it again once
      // stable so a driver never has to follow an obsolete pickup call.
      this.redirect = this.lastSource ? source : ''
    }
    const stale =
      (this.announced === this.lastNode && !!this.lastNode && this.lastNode !== node) ||
      (this.announced === this.lastSource && !!this.lastSource && this.lastSource !== source)
    const newNode = !!b.held && !!node && this.lastNode !== node && !!this.lastNode
    this.lastNode = node
    this.lastSource = source

    const say = (id: string) => {
      if (id === this.redirect) this.redirect = ''
      this.announced = id
      this.said.set(id, time)
      this.next = time + 0.12
      return id
    }
    if (!climbing) {
      if (ready) return say('place')
      if (collected && node) return say(node)
      if (newNode) {
        this.said.delete(node)
        if (stale) return say(node)
      }
      if (released && source && time - (this.said.get(source) ?? -100) > 3) return say(source)
      if (busy && (stale || (released && this.announced !== source))) {
        this.announced = ''
        this.next = time + 0.06
        return ''
      }
    }
    if (busy || time < this.next) return
    if (
      !climbing &&
      time >= duration - endgame &&
      time < duration - endgame + 2 &&
      !this.said.has('endgame')
    )
      return say('endgame')
    if (this.redirect && time - this.changedAt < 0.12) return
    if (this.redirect) return say(this.redirect)
    const situation = [call?.id, call?.piece, b.task, b.docking, source].join()
    if (situation !== this.previous || hypot(b.vx, b.vz) > 0.25 || abs(b.omega) > 0.25) {
      this.restingSince = time
      this.previous = situation
    }
    const resting = !climbing && time - this.restingSince > 7
    if (!climbing && source && time - (this.said.get(source) ?? -100) > (resting ? 26 : 7))
      return say(source)
    const list = options(frame, i, call, operator, device)
    const id = list.find((id) => {
      if (id === 'miss' && this.said.has(id)) return false
      const cooldown = resting ? 28 : id.startsWith('node') ? 5 : id === source ? 7 : 9
      return time - (this.said.get(id) ?? -100) > cooldown
    })
    if (id) return say(id)
    this.next = time + 0.12
  }
}
