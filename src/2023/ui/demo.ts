import { loadPhysics } from '../../../shared/physics/rigid'
import { teamView } from '../renderer/team/view'
import { Session } from '../team/session'

export async function demo(host: HTMLElement) {
  const [draw] = await Promise.all([teamView(host), loadPhysics()])
  const match = new Session()
  return (elapsed: number) => {
    if (match.game.time > 85) match.reset()
    match.running = true
    match.advance(0, elapsed)
    const snapshot = match.snapshot()
    draw(snapshot.frame, snapshot.teams, 'demo', 1, elapsed > 0)
  }
}
