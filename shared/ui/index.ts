export const playbackRates = [0.25, 0.5, 0.75, 1, 1.5, 2]
export function runSeed(query: URLSearchParams) {
  return query.has('seed')
    ? Number(query.get('seed')) >>> 0
    : crypto.getRandomValues(new Uint32Array(1))[0] || 1
}
export function clockText(remaining: number) {
  const seconds = Math.ceil(Math.max(0, remaining))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
export function showStat(el: HTMLElement, value: string) {
  if (el.textContent !== value) el.textContent = value
}
// HTTP entry points are relative so the whole site can live at any prefix.
// The portable builds sit side by side, even without a local server.
export function seasonLink(
  link: HTMLAnchorElement,
  season: string,
  path: string,
  portable: string,
) {
  link.href = location.protocol === 'file:' ? './' + encodeURIComponent(portable) : path
  link.title = 'Switch to ' + season
  link.setAttribute('aria-label', link.title)
}

export const secondsText = (seconds?: number) =>
  seconds === undefined ? '—' : seconds.toFixed(1) + 's'
export function cycleTimes(times: readonly number[]) {
  const n = times.length
  return {
    average: n > 1 ? (times[n - 1] - times[0]) / (n - 1) : undefined,
    last: n > 1 ? times[n - 1] - times[n - 2] : undefined,
  }
}
export function scoreBug() {
  const board = document.getElementById('scoreboard')!
  const time = board.querySelector<HTMLElement>('#gameTime')!
  const tally = board.querySelector<HTMLElement>('#gamePieces')!
  const cycle = board.querySelector<HTMLElement>('#avgCycle')!
  const previous = board.querySelector<HTMLElement>('#lastCycle')
  const label = board.querySelector<HTMLElement>('[data-clock-label]')!
  const extra = [...board.querySelectorAll<HTMLElement>('[data-stat]')]
  return (stats: {
    label: string
    remaining: number
    total: number
    average?: number
    last?: number
    values: Record<string, string | number | undefined>
  }) => {
    showStat(label, stats.label)
    showStat(time, clockText(stats.remaining))
    showStat(tally, String(stats.total))
    showStat(cycle, secondsText(stats.average))
    if (previous) showStat(previous, secondsText(stats.last))
    for (const field of extra) {
      const value = stats.values[field.dataset.stat!]
      if (
        field.hasAttribute('data-optional') &&
        field.parentElement!.hidden !== (value === undefined)
      )
        field.parentElement!.hidden = value === undefined
      showStat(field, String(value ?? '—'))
    }
  }
}
