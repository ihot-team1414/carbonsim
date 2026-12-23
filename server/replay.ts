import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import type { Tape } from '../src/2023/team/recording'
import { encodeFrames } from '../src/2023/team/wire'

// Serializing all 2,026 frames at once stalls other rooms at the horn.
// Let zlib request small batches, preserving the same single JSON document.
function* replayChunks({ frames, ...header }: Tape) {
  yield JSON.stringify(header).slice(0, -1) + ',"frames":['
  const size = 16
  let batch: string[] = [],
    first = true
  for (const entry of encodeFrames(frames)) {
    batch.push(JSON.stringify(entry))
    if (batch.length < size) continue
    yield (first ? '' : ',') + batch.join()
    first = false
    batch = []
  }
  if (batch.length) yield (first ? '' : ',') + batch.join()
  yield ']}'
}

export function compressReplay(tape: Tape) {
  return pipeline(replayChunks(tape), createGzip({ level: 3 }), buffer)
}
