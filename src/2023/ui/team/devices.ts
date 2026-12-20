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
      const pads = Array.from(navigator.getGamepads?.() ?? []).filter(
        (v): v is Gamepad => !!v && v.connected,
      )
      const key = JSON.stringify([pads.map((p) => [p.index, p.id]), owned(0), owned(1)])
      if (key !== padKey) {
        padKey = key
        reconnect(pads, owned(1) >= 0 && owned(0) < 0 ? 1 : 0)
      }
      update(pads)
      return controllers.read().assigned.map((index) => pads.find((p) => p.index === index))
    },
  }
}
