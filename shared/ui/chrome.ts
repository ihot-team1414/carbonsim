import type { Station } from '../view/stations'
import { icon, type IconName } from './icons'
import camera from './camera.html?raw'
import rates from './rate.html?raw'
export function mountTools() {
  const template = document.querySelector<HTMLTemplateElement>('#cameraTools')!
  const shell = document.createElement('template')
  shell.innerHTML = camera
  const slot = (name: string) => shell.content.querySelector('slot[name=' + name + ']')!
  const content = template.content
  slot('season').replaceWith(content.querySelector('a')!)
  const director = content.querySelector('#director')
  if (director) slot('director').replaceWith(director)
  else slot('director').remove()
  slot('options').replaceWith(content)
  template.replaceWith(shell.content)
  document.querySelector('#rateTools')!.outerHTML = rates
}
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
const html = (selector: string, value: string) => ($(selector).innerHTML = value)
export function showPanel(open: boolean) {
  const button = $('#panelToggle')
  const aside = $('aside')
  if (!open && aside.contains(document.activeElement)) button.focus({ preventScroll: true })
  closeMenus()
  document.body.classList.toggle('quiet', !open)
  button.setAttribute('aria-expanded', String(open))
  button.title = (open ? 'Hide' : 'Show') + ' controls (backslash)'
  aside.inert = !open
}
export function closeMenus() {
  all('.menu').forEach((m) => (m.hidden = true))
  all('.popover [aria-controls]').forEach((b) => b.setAttribute('aria-expanded', 'false'))
}
export function installChrome(
  speed: number,
  playbackRates: number[],
  setRate: (rate: number) => void,
) {
  all('[data-icon]').forEach((el) => (el.outerHTML = icon(el.dataset.icon as IconName)))
  html(
    '#xyz',
    ['#ef655a', '#22a184', '#0779e1']
      .map(
        (c, i) =>
          `<g><line stroke="${c}" stroke-width="1.8"/><g><circle fill="${c}" r="8"/><text y="3.5" text-anchor="middle" fill="white">${'XYZ'[i]}</text></g></g>`,
      )
      .join(''),
  )
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).closest('.popover')) closeMenus()
  })
  for (const [btn, menu] of [
    ['view', 'viewMenu'],
    ['rate', 'speeds'],
  ]) {
    $('#' + btn).onclick = () => {
      const m = $('#' + menu),
        closed = m.hidden
      closeMenus()
      m.hidden = !closed
      $('#' + btn).setAttribute('aria-expanded', String(closed))
    }
  }
  html('#speeds', playbackRates.map((v) => `<button>${v}×</button>`).join(''))
  $('#rate span').textContent = speed + '×'
  all('#speeds button').forEach(
    (b) =>
      (b.onclick = () => {
        speed = parseFloat(b.textContent!)
        setRate(speed)
        $('#rate span').textContent = speed + '×'
        closeMenus()
      }),
  )
}

export function cameraTools(zoom: (factor: number) => void) {
  $('#plus').onclick = () => zoom(0.82)
  $('#minus').onclick = () => zoom(1 / 0.82)
  $('#fullscreen').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (document.fullscreenEnabled) await document.documentElement.requestFullscreen()
  }
  $('#fullscreen').hidden = !document.fullscreenEnabled
}

export function cameraMenu<V extends string>(
  views: readonly V[],
  stations: Station[],
  choose: (v: V) => void,
  pin: (s: Station) => void,
) {
  const select = document.querySelector<HTMLSelectElement>('#station')!
  const tracking = document.querySelector<HTMLSelectElement>('#follow')!
  for (const side of ['blue', 'red']) {
    const group = document.createElement('optgroup')
    const label = side === 'blue' ? 'Blue' : 'Red'
    group.label = label + ' alliance'
    for (const s of stations.filter((s) => s.id.startsWith(side + '-')))
      group.append(new Option(label + ' · ' + s.name, s.id))
    select.append(group)
  }
  function activate(id: string | null) {
    const s = stations.find((s) => s.id === id)
    if (!s) return false
    tracking.value = 'free'
    active()
    select.value = s.id
    $('#view').title = select.selectedOptions[0].text + ' · Camera, layers and help'
    pin(s)
    return true
  }
  function dismiss(open = !$('#viewMenu').hidden) {
    closeMenus()
    if (open) $('#view').focus()
  }
  select.onchange = () => {
    if (!activate(select.value)) choose(views[0])
    dismiss()
  }
  for (const v of views) {
    const b = document.createElement('button')
    b.textContent = v
    b.onclick = () => {
      const open = !$('#viewMenu').hidden
      choose(v)
      if (open) dismiss(true)
    }
    $('#views').append(b)
  }
  function active(v?: V) {
    select.value = ''
    $('#view').title = (v ? v + ' · ' : '') + 'Camera, layers and help'
    for (const b of all('#views button')) {
      const selected = b.textContent === v
      b.classList.toggle('on', selected)
      b.setAttribute('aria-pressed', String(selected))
    }
  }
  active(views[0])
  return { activate, active }
}
