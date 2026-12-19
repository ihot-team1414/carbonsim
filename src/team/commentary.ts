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
  if (!call.objection && b.held && dock - reflect(b.x, i) > 2.2 && b.task === 'stow') return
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
  if (call?.objection) {
    const kind = call.piece === 'cone' ? 'Cone' : 'Cube'
    return [
      call.link ? 'wrong' + kind : 'insist' + kind,
      'again' + kind,
      ...(source ? [source] : []),
    ]
  }
  if (call?.pending) return source ? [...words, source] : words
  if (!b.held && fresh(b.linkedAt)) words.push('madeLink')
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
    if (conflict) words.push('pass', 'traffic')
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

// One decision at the end of each utterance. Observe the match during speech
// but never enqueue a line, cut a word in half or replay superseded calls.
export class Commentary {
  private said = new Map<string, number>()
  private previous = ''
  private lastSource = ''
  private sourceSince = 0
  private lastNode = ''
  private next = 0
  private pickupAt = -1
  private protestedAt = -1
  private acceptedAt = -1
  private scoredAt = -1
  private movingAt = 0
  private lastSituation = ''
  private lastGoal = 0

  choose(frame: Frame, i: number, call: Target, operator: boolean, device: Controls, busy = false) {
    const { time } = frame
    const b = frame.robots[i]
    const left = duration - time
    const returning = returnToStation(left, b.held, call) || !!b.docking
    const source = returning ? '' : (pickupLine(frame, i, call) ?? '')
    if (source !== this.lastSource) {
      this.sourceSince = this.lastSource ? time : time - 1
      this.lastSource = source
    }
    const node = call && !call.pending && !call.objection ? nodeLine(i, call) : ''
    const situation = [b.held, b.task, b.docking, node, source].join()
    if (situation !== this.lastSituation || hypot(b.vx, b.vz) > 0.28 || abs(b.omega) > 0.28) {
      this.movingAt = time
      this.lastSituation = situation
    }
    if (busy || time < this.next || left <= 0) return
    const say = (id: string) => {
      this.said.set(id, time)
      this.previous = id
      this.next = time + 0.14
      return id
    }
    const elapsed = (id: string) => time - (this.said.get(id) ?? -100)
    const pick = (list: string[], cooldown: number) =>
      list.find((id) => id && id !== this.previous && elapsed(id) > cooldown)
    const kind = call?.piece === 'cone' ? 'Cone' : 'Cube'
    const list = options(frame, i, call, operator, device)
    const margin = frame.scores[i < 3 ? 0 : 1] - frame.scores[i < 3 ? 1 : 0]
    const close = abs(margin) <= 5
    const idle = time - this.movingAt
    const repeat = (id: string) => id === this.previous || elapsed(id) < 5
    const received = b.collectedAt ?? -1
    if (returning) {
      const extras =
        b.docking === 'Balanced'
          ? ['holdOn', 'keep', 'stable']
          : b.docking === 'Balancing'
            ? ['level', 'steady', 'balance']
            : b.docking
              ? ['getUp', 'steady', 'approach']
              : ['commit', 'rightNow', 'final']
      const line = pick(list, 6) ?? pick(extras, 3.3)
      if (line) return say(line)
      this.next = time + 0.11
      return
    }
    if (left <= endgame && left > endgame - 3 && !this.said.has('endgame')) return say('endgame')
    if (call?.objection) {
      if (!b.held) {
        const reminder = pick(
          ['stick' + kind, source, call.link ? 'want' + kind : 'insist' + kind],
          3,
        )
        if (reminder) return say(reminder)
        return
      }
      if (this.protestedAt !== received) {
        this.protestedAt = received
        return say(list[0])
      }
      const line = pick(['again' + kind, source, 'insist' + kind], 3.4)
      if (line) return say(line)
      return
    }
    if (b.held && node) {
      if (list.includes('place') && elapsed('place') > 3.5) return say('place')
      if (call?.alternative && this.acceptedAt !== received) {
        this.acceptedAt = received
        return say((call.link ? 'agree' : 'accept') + kind)
      }
      if (this.pickupAt !== received || (this.lastNode && node !== this.lastNode)) {
        this.pickupAt = received
        this.lastNode = node
        return say(repeat(node) ? node.replace('node', 'direct') : node)
      }
    } else this.lastNode = ''
    if (!b.held && b.scoredAt !== undefined && this.scoredAt !== b.scoredAt) {
      this.scoredAt = b.scoredAt
      if (time - b.scoredAt < 2.4) {
        if (b.linkedAt === b.scoredAt) return say('madeLink')
        if (!source || elapsed(source) < 4)
          return say(pick(['good', 'nice', 'next', 'yes'], 7) ?? 'clear')
      }
    }
    if (!call && pick(['blocked'], 8)) return say('blocked')
    // When a source disappears, give the new target a few stable snapshots.
    // The next thing heard is its exact location, never the obsolete one.
    if (source && time - this.sourceSince < 0.18) return
    if (
      source &&
      !repeat(source) &&
      (elapsed(source) > 7 || time - this.sourceSince < elapsed(source) - 0.3)
    ) {
      this.lastGoal = time
      return say(source)
    }
    if (call?.pending) return
    if (
      b.scrape &&
      time - b.scrape.time < 0.14 &&
      b.scrape.strength > 0.3 &&
      elapsed('watchWall') > 5
    )
      return say('watchWall')
    if (b.hit && time - b.hit.time < 0.75 && b.hit.strength > 0.54 && elapsed('hit') > 4)
      return say('hit')
    if (call?.link && !call.pending) {
      const demand = pick(
        [
          !b.held ? 'want' + kind : '',
          margin < 0 ? 'linkBehind' : '',
          close ? 'linkClose' : '',
          'rushLink',
          'linkNow',
          'link',
        ],
        10,
      )
      if (demand && time - this.lastGoal > 1.4) {
        this.lastGoal = time
        return say(demand)
      }
    }
    if (!b.held && source && call?.pickup && b.task === 'stow') {
      const dx = call.pickup.x - b.x,
        dz = call.pickup.z - b.z
      if (dx * b.vx + dz * b.vz < -0.65 * hypot(dx, dz)) {
        const stick = pick(['stick' + kind, 'insist' + kind], 5)
        if (stick) return say(stick)
      }
    }
    if (idle > 3 && !b.alignment && !list.includes('place')) {
      const press = pick(['stuck', 'ignore', 'hustle'], 12)
      if (press && time - this.lastGoal > 3) {
        this.lastGoal = time
        return say(press)
      }
    }
    const action = pick(
      list.filter((id) => id !== 'link' && id !== source && id !== 'miss'),
      6,
    )
    if (b.status === 'Missed' && !b.held && elapsed('miss') > 12) return say('miss')
    if (action) return say(action)
    const extra: string[] = []
    if (call) {
      if (b.held) {
        const home = dock - reflect(b.x, i) > 2
        if (home) extra.push('drive', 'turn', 'home')
        else if (b.alignment || list.includes('place') || list.includes('straight'))
          extra.push('wait', 'settle')
        else if (list.includes('align') || list.includes('keys') || list.includes('square'))
          extra.push('line')
        if (node) extra.push(node.replace('node', 'direct'))
        const col = column(i, call.id)
        if (home) extra.push(col <= 3 ? 'hardLeft' : col > 6 ? 'hardRight' : 'middle')
        if (left < 27) extra.push('last')
      } else if (source) {
        extra.push('grab' + kind, 'stick' + kind, source)
        if (left <= 36 && left > 24) extra.push('oneMore')
      }
    }
    if (time > 8) extra.push(close ? 'closeGame' : margin < 0 ? 'down' : 'lead')
    if (margin < -5) extra.push('catchUp')
    if (left < 45) extra.push('pinch')
    if (!b.alignment) extra.push('early', 'hustle', 'rush')
    const filler =
      pick(extra, 8) ?? pick([...list.filter((id) => id !== 'miss' && id !== 'go'), ...extra], 3.8)
    if (filler) return say(filler)
    this.next = time + 0.12
  }
}
