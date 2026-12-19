import { padOptions } from './Settings'
import { driveSetup } from '../../team/controls'
import { rumbleControls } from './rumble'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const select = (id: string) => el<HTMLSelectElement>(id)
const label = (id: string, value: string) => {
  if (el(id).textContent !== value) el(id).textContent = value
}

// Keep the gamepad sampling loop independent of React paint frequency.
export function devices(owned: (role: number) => number) {
  const setup = { ...driveSetup }
  const stick = select('stickLayout'),
    curve = select('response')
  const rumble = el<HTMLInputElement>('rumble')
  const invert = el<HTMLInputElement>('invertRotation')
  const preferences = 'carbon.team.drive'
  try {
    const saved = JSON.parse(localStorage.getItem(preferences) ?? '{}')
    if (saved?.translation === 'left') stick.value = 'left'
    if (saved?.curve === 'linear') curve.value = 'linear'
    invert.checked = saved?.invertRotation === true
    rumble.checked = saved?.rumble !== false
  } catch {
    /* Storage may be disabled in portable mode. */
  }
  function configure() {
    setup.translation = stick.value === 'left' ? 'left' : 'right'
    setup.curve = curve.value === 'linear' ? 'linear' : 'cubic'
    setup.invertRotation = invert.checked
    label('translateStick', setup.translation === 'left' ? 'Left stick' : 'Right stick')
    const turn = setup.translation === 'left' ? 'Right stick' : 'Left stick'
    label('rotateStick', invert.checked ? turn + ' (inverted)' : turn)
  }
  configure()
  const { update: updateRumble, feedback } = rumbleControls(rumble)
  for (const menu of [stick, curve, invert, rumble]) {
    menu.onchange = () => {
      configure()
      menu.blur()
      try {
        localStorage.setItem(preferences, JSON.stringify({ ...setup, rumble: rumble.checked }))
      } catch {
        /* Current controls still work without persistence. */
      }
    }
  }
  const pads = [select('driverPad'), select('operatorPad')]
  let padKey = ''
  let explicit = false
  let previousCount = 0
  function updatePads() {
    const controllers = Array.from(navigator.getGamepads?.() ?? []).filter(
      (v): v is Gamepad => !!v && v.connected,
    )
    const key = JSON.stringify([controllers.map((p) => [p.index, p.id]), owned(0), owned(1)])
    if (key !== padKey) {
      padKey = key
      const primary = owned(1) >= 0 && owned(0) < 0 ? 1 : 0
      label('padCount', controllers.length ? controllers.length + ' connected' : 'Keyboard ready')
      el('padHelp').hidden = controllers.length > 1
      label(
        'padHelp',
        controllers.length
          ? 'Check your role below. To add a second pad, connect it and press any button.'
          : 'Connect an Xbox or PS5 pad by USB or Bluetooth. Press any button here, then check your role below.',
      )
      const saved = pads.map((menu) => menu.value)
      padOptions.replace(
        controllers.map((p) => ({ label: 'Pad ' + (p.index + 1) + ' · ' + p.id, value: p.index })),
      )
      pads.forEach((menu, i) => {
        const prior = saved[i]
        const preferred = controllers[i === primary ? 0 : 1]
        const priorPresent = controllers.some((p) => String(p.index) === prior)
        if (explicit || controllers.length < previousCount) menu.value = priorPresent ? prior : ''
        else if (controllers.length > 1 && priorPresent) menu.value = prior
        else menu.value = preferred ? String(preferred.index) : ''
      })
      previousCount = controllers.length
      if (pads[0].value && pads[0].value === pads[1].value) {
        const other = controllers.find((p) => String(p.index) !== pads[0].value)
        pads[1 - primary].value = other ? String(other.index) : ''
      }
    }
    return controllers
  }
  pads.forEach(
    (menu, i) =>
      (menu.onchange = () => {
        explicit = true
        if (menu.value && pads[1 - i].value === menu.value) pads[1 - i].value = ''
        menu.blur()
      }),
  )

  return {
    setup,
    feedback,
    rumble,
    poll() {
      const padsNow = updatePads()
      updateRumble(padsNow)
      return pads.map((menu) => padsNow.find((p) => String(p.index) === menu.value))
    },
  }
}
