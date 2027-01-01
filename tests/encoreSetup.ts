// What every Encore test shares: the stage helpers and worlds that get freed.
import { afterEach } from 'bun:test'
import { Game2024 as Match } from '../src/2024/game'

export * from './encoreStage'
/** A game whose world is freed after the test. */
export class Game2024 extends Match {
  constructor(options?: ConstructorParameters<typeof Match>[0]) {
    super(options)
    open.add(this)
  }
}
const open = new Set<Game2024>()
afterEach(() => {
  for (const g of open) g.dispose()
  open.clear()
})
