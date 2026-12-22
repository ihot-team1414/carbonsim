import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import type { Tape } from '../src/2023/team/recording'

// Serializing all 2,026 frames at once stalls other rooms at the horn.
// Let zlib request small batches, preserving the same single JSON document.
function* replayChunks({ frames, ...header }: Tape) {
  yield JSON.stringify(header).slice(0, -1) + ',"frames":['
  const batch = 16
  for (let i = 0; i < frames.length; i += batch) {
    const part = JSON.stringify(frames.slice(i, i + batch))
    yield (i ? ',' : '') + part.slice(1, -1)
  }
  yield ']}'
}

export function compressReplay(tape: Tape) {
  return pipeline(replayChunks(tape), createGzip({ level: 3 }), buffer)
}
