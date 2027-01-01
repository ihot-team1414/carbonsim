import { expect, test } from 'bun:test'
import { Trial } from '../shared/trial'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { trialSetup } from '../src/bench/trials'

function volley(extraPanels: boolean) {
  const { place, robot, sample, start, run } = trialSetup('loft-contact')!
  const rig = experiment(place, robot.spec, seasonPieces, sample)
  const { tennis, fuel } = rig.pieces
  if (extraPanels) {
    // Only vary the unplayed kind. The same Fuel, field, robot and commands
    // must generate the same flight even if this catalog entry changes.
    const { thinHdpe, texturedHdpe, thinPolycarbonate } = fuel.surfaceRestitution!
    rig.pieces = {
      ...rig.pieces,
      tennis: {
        ...tennis,
        surfaceRestitution: {
          ...tennis.surfaceRestitution,
          thinHdpe,
          texturedHdpe,
          thinPolycarbonate,
        },
      },
    }
  }
  const trial = new Trial(rig, start, run)
  try {
    const frames: number[][] = []
    while (trial.repeat()) {
      if (trial.pieces.length !== 8 || trial.pieces.some((p) => p.kind !== 'fuel'))
        throw new Error('Expected exactly eight Fuel throughout')
      frames.push(trial.pieces.flatMap((p) => [p.id, ...p.position]))
    }
    const scores = trial.events.filter((e) => e.type === 'scored').map((e) => [e.piece, e.step])
    const impacts = trial.flightTrace().impacts.map((hit) => [hit.pair, hit.peakS])
    return { frames, scores, impacts }
  } finally {
    trial.free()
  }
}

function replayComparison() {
  const original = volley(false)
  const changed = volley(true)
  if (!original.frames.length || changed.frames.length !== original.frames.length)
    throw new Error('Expected two complete identical command logs')
  const first = changed.frames.findIndex((frame, i) =>
    frame.some((value, j) => !Object.is(value, original.frames[i][j])),
  )
  return {
    firstDifferentTick: first < 0 ? undefined : first + 1,
    original: { scores: original.scores, impacts: original.impacts },
    changed: { scores: changed.scores, impacts: changed.impacts },
  }
}

test('unplayed tennis restitution leaves the active Loft volley unchanged', () => {
  const { firstDifferentTick, original, changed } = replayComparison()
  expect({ firstDifferentTick, ...changed }).toEqual({ firstDifferentTick: undefined, ...original })
}, 30_000)
