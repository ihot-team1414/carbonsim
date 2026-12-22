import { connectedPads } from '../../../../shared/ui/gamepad'
import { controllers, reconnect } from './controllerSettings'
import { rumbleControls } from './rumble'

export function devices(owned: (role: number) => number) {
  const rumble = document.querySelector<HTMLInputElement>('#rumble')!
  const { update, feedback } = rumbleControls(rumble)
  let padKey = ''
  return {
    feedback,
    rumble,
    poll() {
      const pads = connectedPads()
      const driver = owned(0),
        operator = owned(1)
      const key = JSON.stringify([pads.map((p) => [p.index, p.id]), driver, operator])
      if (key !== padKey) {
        padKey = key
        reconnect(pads, operator >= 0 && driver < 0 ? 1 : 0, driver >= 0 && operator === driver + 1)
      }
      update(pads)
      return controllers.read().assigned.map((index) => pads.find((p) => p.index === index))
    },
  }
}
