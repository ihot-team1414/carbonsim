import { stations } from '../fieldLayout'
import { column, type Call } from './coach'
import { instruction } from './coachView'
import { duration, type Frame } from './game'
import { endgame, returnTime } from './balance'

export type Controls = 'xbox' | 'ps' | 'keys'
const { abs, hypot } = Math

// Ordered alternatives, evaluated against the latest host snapshot. No
// backlog of spoken directions from a previous pickup or grid reservation.
export function options(
  frame: Frame,
  i: number,
  call: Call | null | undefined,
  operator: boolean,
  device: Controls,
) {
  const b = frame.robots[i],
    left = duration - frame.time
  const fresh = (t?: number) => t !== undefined && frame.time - t < 2.4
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
  if (left <= returnTime) {
    if (left > returnTime - 3) words.push('return')
    words.push(device === 'keys' ? 'dockKeys' : device === 'ps' ? 'dockPS' : 'dock', 'final')
    return words
  }
  if (left <= endgame && left > endgame - 3) words.push('endgame')
  if (call?.pending) return words
  if (!b.held && fresh(b.scoredAt))
    words.push(frame.coach[+(i >= 3)].board.filter(Boolean).length % 2 ? 'good' : 'next')
  if (!b.held && b.status === 'Missed') words.push('miss')
  if (!call) return [...words, 'blocked']
  const kind = call.piece === 'cone' ? 'Cone' : 'Cube'
  const col = column(i, call.id),
    row = Math.floor(call.id / 9)
  const node = 'node' + (row * 9 + col)
  const align = device === 'keys' ? 'keys' : 'align'
  const near = stations.find((s) => abs(b.x - s.x) < 1.7)
  const speed = hypot(b.vx, b.vz)
  if (b.held && fresh(b.collectedAt)) words.push('got' + kind, 'caught', 'got')
  if (speed > 0.45) {
    const traffic = frame.robots.some((p, j) => {
      const x = p.x - b.x,
        z = p.z - b.z
      const forward = (x * b.vx + z * b.vz) / speed
      return j !== i && forward > 0 && forward < 2.2 && abs(x * b.vz - z * b.vx) / speed < 0.85
    })
    if (traffic) words.push('pass')
    if (near && abs(b.z - near.z) < near.halfWidth) words.push('easy')
    if (near && b.z < near.z - near.halfWidth) words.push('bump')
  }
  if (!b.held) {
    if (b.task === 'ground' || b.task === 'single' || b.task === 'shelf') {
      words.push(b.task === 'single' ? 'single' : 'pickup' + kind, b.alignment ? 'intake' : align)
    } else {
      const loose = frame.pieces.some(
        (p, k) =>
          k < (frame.floorCount ?? 0) &&
          p.piece === call.piece &&
          hypot(b.x - p.x, b.z - p.z) < 2.5,
      )
      if (loose) words.push('floor' + kind)
      else if (fresh(b.scoredAt)) words.push('clear')
      if (!loose) words.push('double' + kind, 'loose' + kind)
    }
    words.push(node, 'look')
    if (left < 42 && left > endgame) words.push('coming')
  } else {
    const { voice } = instruction(b, i, call, operator)
    if (frame.time < 1) words.push('go')
    if (voice && voice !== 'home') words.push(voice === 'align' ? align : voice)
    if (left < endgame - 3) words.push('finish')
    words.push(node)
    if (call.link) words.push('link')
    if (voice === 'home') words.push('home')
    words.push(col <= 3 ? 'left' : col <= 6 ? 'center' : 'right')
    if (row === 2) words.push('low')
    words.push('shift')
  }
  return words
}

export class Commentary {
  private said = new Map<string, number>()
  private next = 0
  private phase = ''
  private restingSince = 0
  private previous = ''
  choose(
    frame: Frame,
    i: number,
    call: Call | null | undefined,
    operator: boolean,
    device: Controls,
  ) {
    const { time } = frame
    const b = frame.robots[i]
    const phase = time >= duration - returnTime || b.docking ? 'dock' : b.held ? 'score' : 'pickup'
    // An idle driver needs a reminder, not the same short loop every
    // ten seconds. Reset on motion, a new objective or a change of task.
    const situation = [phase, call?.id, call?.piece, b.task, b.docking].join()
    if (situation !== this.previous || hypot(b.vx, b.vz) > 0.25 || abs(b.omega) > 0.25) {
      this.restingSince = time
      this.previous = situation
    }
    if (phase !== this.phase) {
      if (phase === 'score') this.said.delete('miss')
      this.phase = phase
      this.next = time
    }
    if (time < this.next) return
    const list = options(frame, i, call, operator, device)
    const resting = phase !== 'dock' && time - this.restingSince > 7
    const id = list.find((id) => {
      const last = this.said.get(id)
      if (last === undefined) return true
      if (id === 'miss') return false
      const cooldown = resting ? 28 : id.startsWith('node') ? 6 : 10
      return time - last > cooldown
    })
    if (!id) {
      this.next = time + 0.18
      return
    }
    this.said.set(id, time)
    // These are alternative phrasings for a single event.
    if (id === 'got' || id === 'caught' || id.startsWith('got')) {
      for (const alternative of ['got', 'caught', 'gotCone', 'gotCube'])
        this.said.set(alternative, time)
    }
    this.next = time + 0.45
    return id
  }
}
