export type DriveSetup = {
  translation: 'right' | 'left'
  curve: 'linear' | 'cubic'
  invertRotation?: boolean
}
export const driveSetup: DriveSetup = { translation: 'right', curve: 'cubic' }
const deadband = (x: number) => Math.sign(x) * Math.max(0, (Math.min(1, Math.abs(x)) - 0.1) / 0.9)

export function sticks(axes: readonly number[], setup: DriveSetup) {
  const stick = setup.translation === 'left' ? 0 : 2
  const x = axes[stick] ?? 0,
    y = axes[stick + 1] ?? 0
  const turn = deadband(axes[2 - stick] ?? 0)
  const cubic = setup.curve === 'cubic'
  // Cube the post-deadband magnitude once, preserving diagonal heading.
  const r = Math.hypot(x, y)
  const gain = r ? deadband(r) ** 3 / r : 0
  return {
    forward: -(cubic ? y * gain : deadband(y)),
    right: cubic ? x * gain : deadband(x),
    turn: setup.invertRotation ? -turn : turn,
  }
}
