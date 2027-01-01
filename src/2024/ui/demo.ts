import { loadPhysics } from '../../../shared/physics/rigid'
import { Game2024 } from '../game'
import { createScene } from '../renderer/scene'
import { capture } from '../replay'

export async function demo(host: HTMLElement) {
  const [scene] = await Promise.all([createScene(host), loadPhysics()])
  Object.assign(scene.layers, {
    decisions: false,
    drive: false,
    zones: false,
    trace: false,
    predictions: false,
  })
  let portrait: boolean | undefined
  let game = new Game2024()
  return (elapsed: number) => {
    const narrow = host.clientWidth < host.clientHeight
    if (narrow !== portrait) {
      portrait = narrow
      scene.setView(narrow ? 'Follow' : 'Field', narrow ? '1414' : 'free')
      scene.zoom(narrow ? 0.82 : 0.72)
    }
    if (game.match.phase === 'done') {
      const last = game
      game = last.nextMatch()
      last.dispose()
    }
    game.step(elapsed)
    scene.draw(capture(game, 'speaker', 1, ''), elapsed, 'speaker')
  }
}
