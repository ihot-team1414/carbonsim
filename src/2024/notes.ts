// The Notes of a match as planners, cameras and the screen see them. Each one is
// a view of a piece in the physics world. Where it is and whether it is held,
// flying or scored is read back after every tick and never decided here.
import type { Body } from '../../shared/physics'
import { reach, type Launch, type PieceState, type RigidWorld } from '../../shared/physics/rigid'
import {
  LENGTH,
  NOTE_HEIGHT,
  NOTE_RADIUS,
  SOURCES,
  SPEAKERS,
  WIDTH,
  X,
  sides,
  sign,
  type Alliance,
  type SourceBay,
  type XZ,
} from './field'
import { draw } from '../../shared/sim'
import { feeders } from './pieces/field'
import { goalRegion, pieces } from './pieces'
import type { Goal, Note } from './types'

export * from './shots'

const { abs, hypot } = Math
const tube = NOTE_HEIGHT / 2

// Seconds from a human player letting go until the Note is down. The usual time, as
// measured. One in five takes half a second more.
export const chuteSeconds = 1.4
/** How close a robot waits to where a Source Note lands. */
export const sourceGap = 0.68
/** Where a robot without a bay of its own waits for the middle one. */
export const sourceStop = (side: Alliance) => {
  const { x, z } = SOURCES[side].feed
  return { x: x - sign(side) * sourceGap, z }
}
/** Whether to let a Note go now so that it is down as the robot gets there. */
export function approachingSource(body: Body, side: Alliance, bay: SourceBay) {
  const pad = SOURCES[side].pads[bay]
  const dx = pad.x - body.x,
    dz = pad.z - body.z
  const d = hypot(dx, dz)
  if (d < 2.05) return true
  const closing = (dx * body.vx + dz * body.vz) / d
  return closing * chuteSeconds >= d - sourceGap
}

export function stagingArea(p: XZ, side: Alliance) {
  return X(side, p.x) < 3.35 && p.z > 0.62 && p.z < 5.35
}

/** What a robot's sensors say about a Note it touches. */
export type Grasp = { piece: number; state: 'intake' | 'held' | 'feed' }

const inField = (x: number, z: number) =>
  x > -0.05 && x < LENGTH + 0.05 && z > -0.05 && z < WIDTH + 0.05

export class Stock {
  readonly notes: Note[] = []
  /** Notes that hands beside the field have picked up, by end of the field. */
  readonly returned: { end: Alliance; at: number }[] = []
  private live = new Map<number, Note>()
  private lost = new Map<number, number>()
  /** Notes whose last shot has already scored. */
  private counted = new Set<number>()
  constructor(
    readonly world: RigidWorld,
    private seed = 0,
  ) {}

  /** Before the match, or from a Source. */
  add(launch: Launch): Note {
    return this.follow(this.world.add('note', launch))
  }
  /** Bring a Note to a Source opening. Its player lets go of it with `open`. */
  feed(id: string): Note {
    // Nobody lays a Note in a chute the same way twice. Where it comes to rest
    // changes a good deal with a few millimetres at the top.
    const [x, y, z] = feeders.find((f) => f.id === id)!.at
    const nudge = (axis: number) =>
      0.006 * (draw(this.seed, 340000 + 3 * this.notes.length + axis) - 0.5)
    const position = [x + nudge(0), y, z + nudge(1)] as const
    return this.follow(this.world.feed(id, { position })!)
  }
  private follow(piece: number): Note {
    const note: Note = {
      id: this.notes.length,
      piece,
      state: 'floor',
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rotation: [0, 0, 0, 1],
    }
    this.notes.push(note)
    this.live.set(piece, note)
    this.copy(note, this.world.get(piece)!)
    if (note.y > NOTE_RADIUS) note.state = 'flight'
    return note
  }

  /** Whether a Note is still somewhere on or around the field. */
  present(note: Note) {
    return this.live.has(note.piece)
  }

  private copy(note: Note, p: Readonly<PieceState>) {
    ;[note.x, note.y, note.z] = p.position
    ;[note.vx, note.vy, note.vz] = p.velocity
    note.rotation = p.rotation
    note.bend = p.bend
    note.asleep = p.asleep
  }

  /** Read the world. Returns Notes that went into a goal during this tick. */
  sync(grasps: readonly Grasp[], time: number) {
    const scored: { note: Note; side: Alliance; goal: Goal }[] = []
    for (const [piece, note] of this.live) {
      const p = this.world.get(piece)!
      if (p.asleep && note.asleep && note.state === 'floor') continue
      const inGoal = note.state === 'scored'
      this.copy(note, p)
      const hand = grasps.find((g) => g.piece === piece)
      if (hand) {
        note.state = hand.state
        this.counted.delete(piece)
        continue
      }
      // It can bounce back out of the hood. The sensor has counted it by then.
      if (inGoal && inHood(note)) continue
      const found = goalOf(this.world, note)
      if (found) {
        note.scoredFor = found.side
        note.state = 'scored'
        // One that bounces out and straight back in was still one shot.
        if (!this.counted.has(piece)) scored.push({ note, ...found })
        this.counted.add(piece)
        continue
      }
      // One that came to rest against something is on the floor as well.
      const down = note.y < tube + 0.03 && abs(note.vy) < 0.4
      const leaning = note.y < 0.3 && hypot(note.vx, note.vy, note.vz) < 0.15
      note.state = down || leaning ? 'floor' : 'flight'
    }
    this.collect(time)
    return scored
  }

  // People stand behind the goals and beside the field. They take out what has
  // come to rest there and carry it round to a Source.
  private collect(time: number) {
    for (const side of sides)
      for (const goal of ['speaker', 'amp'] as const)
        for (const piece of this.world.settled(goalRegion(side, goal)))
          if (this.live.get(piece)?.state === 'scored') this.take(piece, side, time)
    for (const [piece, note] of this.live) {
      if (inField(note.x, note.z) || note.state === 'scored') this.lost.delete(piece)
      else if (time - (this.lost.get(piece) ?? time) > 2)
        this.take(piece, note.x < LENGTH / 2 ? 'blue' : 'red', time)
      else if (!this.lost.has(piece)) this.lost.set(piece, time)
    }
  }
  private take(piece: number, end: Alliance, time: number) {
    const note = this.live.get(piece)!
    if (note.state !== 'scored') note.state = 'out'
    this.world.remove(piece)
    this.live.delete(piece)
    this.lost.delete(piece)
    this.returned.push({ end, at: time })
  }

  /** How far a Note sticks out from its middle in a level direction, m. */
  reach(note: Note, { x, z }: XZ) {
    return reach(pieces.note, note, [x, 0, z])
  }
}

/** Anywhere between the front edge of a goal and its back. */
function inHood(n: Note) {
  const side = n.scoredFor!
  const { z, width, y, depth } = SPEAKERS[side]
  const amp = n.z < 0.12 && n.y > 0.5
  return amp || (X(side, n.x) < depth && abs(n.z - z) < width / 2 && n.y > y - 0.8)
}
/** The goal that a Note is inside of. All of it has to be past the opening. */
function goalOf(world: RigidWorld, n: Note): { side: Alliance; goal: Goal } | undefined {
  for (const side of sides) {
    const depth = -X(side, n.x)
    const { z, width, y } = SPEAKERS[side]
    if (
      depth > NOTE_RADIUS &&
      depth < 1.02 &&
      n.y > y - 0.8 &&
      n.y < y + 0.46 &&
      abs(n.z - z) < width / 2
    )
      return { side, goal: 'speaker' }
    // The Amp's pocket is barely deeper than a Note, so wait for it to lie there.
    if (n.z < 0.1 && world.settled(goalRegion(side, 'amp')).includes(n.piece))
      return { side, goal: 'amp' }
  }
}
