// Keep the activity and amplification measurements on identical noisy calls,
// alternating colors with 1414 in each opening role.
import { sides } from '../../src/2024/field'
import { strategies } from '../../src/2024/strategy'

export function* openings() {
  for (const role of ['cleanup', 'passer', 'stage'] as const) {
    const bases = role === 'cleanup' ? [46021, 71993] : [role === 'passer' ? 46900 : 47779]
    for (const [i, defense] of strategies.entries())
      for (const base of bases)
        for (const side of sides)
          yield {
            seed: base + 293 * i,
            side,
            role,
            defense,
            difficulty: role === 'cleanup' ? 'overpowered' : 'standard',
            homeDefense: 'adaptive',
            comms: 'noisy',
          } as const
  }
}
