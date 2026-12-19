import type { Station } from '../view/stations'
import { store } from './store'
export const popover = store<'viewMenu' | 'speeds' | null>(null)
export const speedControl = store({ speed: 1, rates: [1], choose: (_v: number) => {} })
export function installChrome(speed: number, rates: number[], setRate: (rate: number) => void) {
  function choose(value: number) {
    setRate(value)
    speedControl.publish({ speed: value, rates, choose })
    closeMenus()
  }
  speedControl.publish({ speed, rates, choose })
}
export function closeMenus() {
  popover.publish(null)
}
export const panel = store(false)
export function showPanel(open: boolean) {
  const aside = document.querySelector('aside')!
  if (!open && aside.contains(document.activeElement))
    document.getElementById('panelToggle')!.focus({ preventScroll: true })
  closeMenus()
  document.body.classList.toggle('quiet', !open)
  aside.inert = !open
  panel.publish(open)
}
export const zoomControl = store({ zoom: (_factor: number) => {} })
export function cameraTools(zoom: (factor: number) => void) {
  zoomControl.publish({ zoom })
}
type CameraState = {
  views: readonly string[]
  stations: Station[]
  view?: string
  station?: string
  select: (name: string) => void
  pin: (name: string) => void
}
export const cameras = store<CameraState>({
  views: [],
  stations: [],
  select: () => {},
  pin: () => {},
})
export function cameraMenu<V extends string>(
  views: readonly V[],
  stations: Station[],
  choose: (v: V) => void,
  pin: (s: Station) => void,
) {
  function active(view?: V) {
    cameras.publish({ ...cameras.read(), station: undefined, view })
  }
  function activate(id: string | null) {
    const station = stations.find((s) => s.id === id)
    if (!station) return false
    document.querySelector<HTMLSelectElement>('#follow')!.value = 'free'
    cameras.publish({ ...cameras.read(), view: undefined, station: station.id })
    pin(station)
    return true
  }
  function dismiss() {
    if (popover.read() === 'viewMenu') document.getElementById('view')?.focus()
    closeMenus()
  }
  cameras.publish({
    views,
    stations,
    view: views[0],
    select(name) {
      choose(name as V)
      dismiss()
    },
    pin(id) {
      if (!activate(id)) choose(views[0])
      dismiss()
    },
  })
  return { active, activate }
}
