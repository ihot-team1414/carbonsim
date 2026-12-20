import { teamView } from '../renderer/team/view'
import { Session } from '../team/session'

export async function demo(host: HTMLElement) {
  const draw = await teamView(host)
  const match = new Session()
  return (elapsed: number) => {
    if (match.game.time > 85) match.reset()
    match.running = true
    match.advance(0, elapsed)
    const { frame, teams } = match.snapshot()
    draw(frame, teams, 'demo', 1, elapsed > 0)
  }
}
