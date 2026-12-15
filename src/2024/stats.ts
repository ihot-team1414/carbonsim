import { clockText, showStat } from '../../shared/ui'
import type { Frame, Recording } from './replay'

function points(m: Frame['match']) {
  const c = m.counts
  return [
    m.score,
    2 * m.leaves + 5 * c.autoSpeaker + 2 * c.autoAmp,
    2 * c.speaker,
    5 * c.amplified,
    c.amp,
    m.parks + (m.endgame === 'climb' ? 3 : 0),
    m.foulPoints,
  ]
}

export function statistics(seek: (time: number) => void) {
  const byId = (id: string) => document.getElementById(id)!
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-page]')
  for (const button of buttons)
    button.onclick = () => {
      for (const tab of buttons) {
        tab.setAttribute('aria-pressed', String(tab === button))
        tab.classList.toggle('on', tab === button)
        byId(tab.dataset.page!).hidden = tab !== button
      }
    }
  const rows = [
    'Alliance',
    'Total',
    'Auto incl. leaves',
    'Speaker',
    'Amplified',
    'Amp',
    'Stage',
    'Fouls received',
  ]
  byId('breakdown').innerHTML = rows
    .map((label) => '<div><span>' + label + '</span><b></b><b></b></div>')
    .join('')
  const values = byId('breakdown').querySelectorAll('b')
  const list = byId('events')
  let last: Recording['events'] | undefined,
    count = -1
  return (frame: Frame, tape: Recording) => {
    showStat(byId('matchId'), 'Match ' + frame.matchNumber)
    const home = [frame.side, ...points(frame.match)]
    const away = frame.away ? [frame.away.match.side, ...points(frame.away.match)] : []
    values.forEach((node, i) => showStat(node, String((i % 2 ? away : home)[i >> 1] ?? '')))
    let n = tape.events.length
    while (n && tape.events[n - 1].time > frame.time) n--
    if (last !== tape.events || count !== n) {
      last = tape.events
      count = n
      list.replaceChildren()
      if (!n) list.textContent = 'No plays yet'
      for (let i = n - 1; i >= 0; i--) {
        const event = tape.events[i]
        const button = document.createElement('button')
        const stamp = document.createElement('span')
        stamp.textContent = clockText(Math.floor(event.time))
        button.append(stamp, event.label)
        button.onclick = () => seek(Math.max(0, event.time - 3))
        list.append(button)
      }
    }
    const ceiling = Math.max(
      10,
      Math.ceil(Math.max(frame.match.score, frame.away?.match.score ?? 0) / 10) * 10,
    )
    for (const key of ['home', 'away'] as const) {
      let path = 'M0 97'
      for (let i = 0; i < n; i++) {
        const event = tape.events[i]
        path +=
          'H' + (event.time * 2).toFixed(2) + 'V' + (97 - (96 * event[key]) / ceiling).toFixed(2)
      }
      byId(key + 'Line').setAttribute(
        'd',
        frame[key] ? path + 'H' + (frame.time * 2).toFixed(2) : '',
      )
    }
  }
}
