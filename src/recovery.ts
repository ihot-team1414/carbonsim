import { type Config, type Plan, minReach } from './motion'

// A missed piece stays in field coordinates. The next IK solve gets its
// measured position and attitude, never a newly spawned centre-field piece.
export function recoverPiece(p: Plan): Config {
  if (!p.missed || !p.capture) throw Error('No missed feed to recover.')
  const { cargo, roll, cargoYaw } = p.capture.at(p.capture.settled)
  const [x, y, z] = cargo
  const tipped = p.c.piece === 'cone' && Math.abs(roll) > 0.6
  return {
    ...p.c,
    source: 'floor',
    feedError: 0,
    distance: tipped
      ? 1.34
      : p.c.source === 'high'
        ? 1.08
        : p.c.piece === 'cube'
          ? 1.02
          : minReach('cone'),
    loose: {
      x,
      y: Math.max(0, y),
      z,
      yaw: cargoYaw,
      roll,
      printFrame: p.printFrame,
      origin: p.c.loose?.origin ?? p.c.source,
    },
  }
}
export function resumeSource(c: Config): Config {
  if (!c.loose) return c.feedError ? { ...c, feedError: 0 } : c
  return {
    ...c,
    source: c.loose?.origin ?? c.source,
    loose: undefined,
    feedError: 0,
    distance: minReach(c.piece),
  }
}
