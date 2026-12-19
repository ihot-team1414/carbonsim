export const playbackRates = [0.25, 0.5, 0.75, 1, 1.5, 2]
export function runSeed(query: URLSearchParams) {
  return query.get('seed')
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
