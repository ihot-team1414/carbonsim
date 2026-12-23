import type { Field } from './types'

/** Open floor and nothing else, for trying a robot or a piece on its own. */
export const emptyField: Field = {
  fixtures: [
    {
      id: 'carpet',
      parts: [{ shape: { type: 'box', half: [40, 0.5, 40] }, at: [0, -0.5, 0] }],
    },
  ],
}
