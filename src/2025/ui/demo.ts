import { Game2025 } from '../game'
import { createScene } from '../renderer/scene'
import { capture } from '../replay'

export async function demo(host: HTMLElement) {
  const scene = await createScene(host)
  Object.assign(scene.layers, { decisions: false, drive: false, zones: false, predictions: false })
  let portrait: boolean | undefined
  let game = new Game2025({ seed: 1414 })
  return (elapsed: number) => {
    const narrow = host.clientWidth < host.clientHeight
    if (narrow !== portrait) {
      portrait = narrow
      scene.setView(narrow ? 'Follow' : 'Reef', '1414')
    }
    if (game.phase === 'done') game = game.nextMatch()
    game.step(elapsed)
    scene.draw(capture(game), elapsed)
  }
}
