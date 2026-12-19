import { stations } from '../../fieldLayout'
import { column, nodeZ, type Call } from '../../team/coach'
import { instruction } from './coachView'
import { dock, reflect, side, duration, type Robot, type Frame } from '../../team/game'
import { chute, shelfReach } from '../../team/alignment'
import { endgame, returnTime } from '../../team/balance'
import { describePickup } from '../../team/nextPiece'
import { bypass } from '../../team/routes'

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
  if (!call.objection && b.held && dock - reflect(b.x, i) > 2.2 && b.task === 'stow') return
  return describePickup(call.pickup, i).voice
}

// A shelf marker is inside the wall. Route to the chassis approach instead.
function traffic(frame: Frame, i: number, call: Call) {
  const b = frame.robots[i]
  if (call.objection || call.pending || call.blocked || b.alignment) return
  if (b.held) return bypass(i, frame.robots, { x: reflect(dock, i), z: nodeZ(call.id) })
  const p = call.pickup
  if (!p || b.task !== 'stow') return
  const goal =
    p.source === 'single'
      ? { x: reflect(chute.x, i), z: chute.z }
      : p.source === 'double'
        ? { x: p.x + side(i) * shelfReach, z: p.z }
        : p
  return bypass(i, frame.robots, goal)
}

const passingLines: Partial<Record<NonNullable<ReturnType<typeof traffic>>, string>> = {
  waitCross: 'cross',
  aroundLeft: 'slipLeft',
  aroundRight: 'slipRight',
}

export function options(
  frame: Frame,
  i: number,
  call: Target,
  operator: boolean,
  device: Controls,
) {
  const b = frame.robots[i],
    left = duration - frame.time
  const words: string[] = []
  if (left <= 0) return words
  const deck = b.docking
  if (left <= 5 && left > 3) words.push(deck === 'Balanced' ? 'late' : 'hurry')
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
    words.push(device === 'keys' ? 'dockKeys' : device === 'ps' ? 'dockPS' : 'dock')
    return words
  }
  if (left <= endgame && left > endgame - 2) words.push('endgame')
  if (!call) return [...words, frame.coach[+(i >= 3)].board.every(Boolean) ? 'full' : 'blocked']
  const source = pickupLine(frame, i, call)
  if (call.pending) return source ? [...words, source] : words
  if (call.blocked) return [...words, 'waitGrid']
  const kind = call.piece === 'cone' ? 'Cone' : 'Cube'
  if (call.objection)
    return [...words, b.held ? (call.link ? 'wrong' : 'insist') + kind : 'stick' + kind]
  if (b.held) {
    const { voice } = instruction(b, i, call, operator)
    if (voice && voice !== 'home')
      words.push(voice === 'align' && device === 'keys' ? 'keys' : voice)
    words.push(nodeLine(i, call))
  } else if (b.task === 'single') words.push('single')
  else if (b.task === 'shelf' || b.task === 'ground')
    words.push(b.alignment ? 'intake' : 'pickup' + kind)
  else if (call.pickup) {
    const dx = call.pickup.x - b.x,
      dz = call.pickup.z - b.z
    if (hypot(dx, dz) < 2.6) {
      if (dx * Math.cos(b.yaw) + dz * Math.sin(b.yaw) < 0) words.push('behind')
      else if (abs(dz) > 0.55) words.push(dz * side(i) > 0 ? 'pickupLeft' : 'pickupRight')
      else if (abs(dz * Math.cos(b.yaw) - dx * Math.sin(b.yaw)) < 0.35) words.push('ahead')
    }
    if (operator && b.mode !== call.piece) words.push('switch' + kind)
  }
  if (source) words.push(source)
  return words
}

// Track what the driver has actually heard. A live snapshot can supersede a
// target during speech. Only the latest settled target gets the next opening.
export class Commentary {
  private said = new Map<string, number>()
  private group = new Map<string, number>()
  private spokenSource = ''
  private source = ''
  private sourceSince = 0
  private spokenNode = ''
  private node = ''
  private nodeSince = 0
  private intake = -1
  private lastScore = -1
  private next = 0
  private lane?: ReturnType<typeof traffic>
  private laneSince = 0
  private checked = -1
  private warning = ''
  private lastMotion = 0
  private lastTask = ''
  private idleHint = false
  private previous = ''

  choose(frame: Frame, i: number, call: Target, operator: boolean, device: Controls, busy = false) {
    const { time } = frame,
      b = frame.robots[i],
      left = duration - time
    const returning = returnToStation(left, b.held, call) || !!b.docking
    const collected = b.collectedAt ?? -1
    if (b.held && collected !== this.intake) {
      this.intake = collected
      this.warning = ''
      this.spokenNode = this.spokenSource = ''
      this.group.delete('link')
      this.group.delete('objection')
      this.group.delete('concede')
      this.group.delete('place')
    }
    if (b.status !== 'Missed') this.group.delete('miss')
    if (!call?.blocked) this.group.delete('grid')
    if (call) this.group.delete('blocked')
    const source = returning ? '' : (pickupLine(frame, i, call) ?? '')
    const node = b.held && call && !call.pending && !call.objection ? nodeLine(i, call) : ''
    if (source !== this.source) {
      this.sourceSince = time
      this.source = source
    }
    if (node !== this.node) {
      this.nodeSince = time
      this.node = node
    }
    const speed = hypot(b.vx, b.vz)
    if (speed > 0.21 || abs(b.omega) > 0.26 || this.lastTask !== b.task) {
      this.lastMotion = time
      this.lastTask = b.task
      this.idleHint = false
    }
    if (
      time - this.checked >= 0.14 ||
      (this.checked !== time && (this.nodeSince === time || this.sourceSince === time))
    ) {
      this.checked = time
      const lane = call && !returning ? traffic(frame, i, call) : undefined
      if (lane !== this.lane) {
        this.lane = lane
        this.laneSince = time
      }
    }
    if (busy || left <= 0) return
    const since = (id: string) => time - (this.group.get(id) ?? -Infinity)
    const elapsed = (id: string) => time - (this.said.get(id) ?? -Infinity)
    const say = (id: string, topic = id, delay = 2.8) => {
      this.group.set(topic, time)
      this.said.set(id, time)
      this.previous = id
      this.next = time + delay
      return id
    }
    const variant = (ids: string[]) => ids.reduce((a, c) => (elapsed(c) > elapsed(a) ? c : a))
    const words = options(frame, i, call, operator, device)
    if (returning) {
      // Each stage is called at most once. A balanced robot needs quiet.
      const stage = words.find(
        (w) => !this.said.has(w) && w !== 'keep' && (w !== 'late' || !this.said.has('stable')),
      )
      if (stage && (time >= this.next || ['return', 'time', 'hurry', 'stable'].includes(stage)))
        return say(stage)
      return
    }
    if (words.includes('endgame') && !this.said.has('endgame')) return say('endgame')
    if (!call) {
      if (time >= this.next && (b.held || words.includes('full')) && !this.group.has('blocked'))
        return say(words.at(-1)!, 'blocked')
      return
    }
    const kind = call.piece === 'cone' ? 'Cone' : 'Cube'
    if (call.objection) {
      if (!b.held) {
        if (time >= this.next && elapsed('stick' + kind) > 22) return say('stick' + kind)
      } else if (!this.group.has('objection')) {
        return say((call.link ? 'wrong' : 'insist') + kind, 'objection')
      } else if (
        call.link &&
        since('objection') >= 2.5 &&
        elapsed('again' + kind) > 24 &&
        speed < 0.4
      ) {
        return say('again' + kind, 'objection')
      }
      return
    }
    if (call.blocked) {
      if (!this.group.has('grid')) return say('waitGrid', 'grid')
      return
    }
    if (b.held && node) {
      if (words.includes('place') && !this.group.has('place')) return say('place')
      if (call.alternative && !this.group.has('concede')) {
        return say((call.link ? 'agree' : 'accept') + kind, 'concede', 1.8)
      }
      // A preload is already at the grid. Announce the next run first.
      if (
        node !== this.spokenNode &&
        (collected >= 0 || dock - reflect(b.x, i) > 1 || this.spokenNode)
      ) {
        if (this.spokenNode && time - this.nodeSince < 0.35) return
        const name =
          this.spokenNode && elapsed(node.replace('node', 'redirect')) > 30
            ? 'redirect'
            : elapsed(node) < 38
              ? 'direct'
              : 'node'
        this.spokenNode = node
        return say(node.replace('node', name), 'column', 2.1)
      }
    }
    if (!b.held && b.scoredAt !== undefined && this.lastScore !== b.scoredAt) {
      this.lastScore = b.scoredAt
      if (time - b.scoredAt < 2.3 && b.scoredAt === b.linkedAt)
        return say(variant(['madeLink', 'linked']), 'success', 1.65)
      if (time - b.scoredAt < 1.9 && source === this.spokenSource && since('success') > 13)
        return say(variant(['good', 'next', 'yes', 'nice']), 'success', 1.8)
    }
    if (this.lane) {
      const crossing = this.lane === 'waitCross'
      if (
        time - this.laneSince >= (crossing ? 0.12 : 0.42) &&
        this.warning !== this.lane &&
        since('traffic') > 5
      ) {
        const other = passingLines[this.lane]
        const phrase = other ? variant([this.lane, other]) : this.lane
        if (elapsed(phrase) > 17) {
          this.warning = this.lane
          return say(phrase, 'traffic')
        }
      }
    } else if (this.warning && time - this.laneSince > 0.46) {
      const cleared = this.warning === 'boxed' || this.warning === 'waitCross'
      this.warning = ''
      if (cleared && speed < 0.4 && since('traffic') < 5 && since('open') > 18 && time >= this.next)
        return say(variant(['open', 'gone']), 'open')
    }
    if (
      source &&
      source !== this.spokenSource &&
      (!this.spokenSource || (!b.held && !call.pending))
    ) {
      const changed = !!this.spokenSource
      const update = source.replace('next', 'change')
      // Don't narrate successive forecasts while still carrying a piece.
      // Once empty, let a new assignment settle and give it one clear call.
      if (changed && time - this.sourceSince < 0.65) return
      if (changed && since('change') < 6 && time - this.sourceSince < 2.4) return
      const id =
        changed && elapsed(update) > 28 && since('change') > 7
          ? update
          : variant([source, source.replace('next', 'alt')])
      if (changed) this.group.set('change', time)
      this.spokenSource = source
      return say(id, 'source')
    }
    if (time < this.next || call.pending || this.lane) return
    if (!b.held && b.status === 'Missed' && !this.group.has('miss'))
      return say(variant(['miss', 'reset']), 'miss')
    if (
      b.scrape &&
      time - b.scrape.time < 0.13 &&
      b.scrape.strength > 0.4 &&
      elapsed('watchWall') > 28
    )
      return say('watchWall')
    const near = stations.find(
      (s) => abs(b.x - s.x) < 3.6 && abs(b.x - s.x) > 1.4 && (s.x - b.x) * b.vx > 0,
    )
    if (near && speed > 2.2 && since('surface') > 23) {
      const z = b.z + (b.vz * (near.x - b.x)) / b.vx
      if (abs(z - near.z) < near.halfWidth) return say('easy', 'surface')
      if (z < near.z - near.halfWidth) return say('bump', 'surface')
    }
    if (left < 25 && b.held && elapsed('finish') === Infinity) return say('finish')
    if (call.link && !this.group.has('link') && (!b.held || dock - reflect(b.x, i) > 1.3)) {
      const margin = frame.scores[+(i >= 3)] - frame.scores[+(i < 3)]
      const id = !b.held ? 'want' + kind : margin < 0 && margin > -5 ? 'linkClose' : 'link'
      if (elapsed(id) > 24) return say(id, 'link')
    }
    if (time - this.lastMotion > 3.5) {
      if (
        !b.alignment &&
        !this.idleHint &&
        (b.task === 'ground' || (b.held && dock - reflect(b.x, i) < 1.2 && words.includes('align')))
      ) {
        this.idleHint = true
        return say(variant(['straighten', 'clearance']))
      }
      return
    }
    // One helpful cue during a maneuver, no cycling through filler at rest.
    const hint = words.find((w) => w !== source && w !== node && w !== 'endgame' && elapsed(w) > 21)
    if (hint && hint !== 'place' && since('hint') > 5 && hint !== this.previous)
      return say(hint, 'hint', 3.1)
  }
}
