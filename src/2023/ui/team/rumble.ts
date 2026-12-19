import { rumbleOptions } from './Settings'
import { impactRumble, supportsRumble, vibrate, type FeedbackPad } from './haptics'

// The wired Series controller on macOS can report "complete" despite never
// running a motor. The optional local helper sends the driver's USB report.
// The helper receives only strength bytes, never inputs or room data.
export function rumbleControls(enabled: HTMLInputElement) {
  const output = document.querySelector<HTMLSelectElement>('#rumbleOutput')!
  const test = document.querySelector<HTMLButtonElement>('#testRumble')!
  const state = document.querySelector<HTMLElement>('#rumbleState')!
  const canUseUSB =
    location.origin === 'https://carbon.ihot1414.com' && navigator.platform.startsWith('Mac')
  output.hidden = !canUseUSB
  document.getElementById('usbHelp')!.hidden = !canUseUSB
  const storage = 'carbon.team.usb'
  let padIndex = -1
  if (canUseUSB) {
    try {
      const saved = localStorage.getItem(storage)
      if (saved !== null && /^\d+$/.test(saved)) padIndex = Number(saved)
    } catch {
      /* Preference is optional. */
    }
  }
  let socket: WebSocket | undefined
  let pads: Gamepad[] = []
  let key = ''
  let revision = 0
  const say = (message: string) => {
    state.textContent = message
  }
  const usbError = 'Open Carbon Xbox Rumble on this Mac, allow local network access and press Test.'
  function disconnect() {
    socket?.close()
    socket = undefined
    revision++
  }
  function usb(strength: number) {
    if (!enabled.checked || padIndex < 0) return
    const bytes = Uint8Array.of(Math.round(100 * strength))
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(bytes)
      return
    }
    if (socket?.readyState === WebSocket.CONNECTING) return
    say('Connecting to Carbon Xbox Rumble…')
    let client: WebSocket
    try {
      client = new WebSocket('ws://127.0.0.1:31414', 'carbon-rumble-v1')
    } catch {
      say(usbError)
      return
    }
    socket = client
    client.onopen = () => {
      if (socket === client) client.send(bytes)
    }
    client.onmessage = ({ data }) => {
      if (socket !== client) return
      if (data === 'ready' || data === 'pulse') say('Xbox USB connected · Pad ' + (padIndex + 1))
      else if (data === 'missing') say('Plug in your Xbox Series controller by USB and press Test.')
      else if (data === 'multiple')
        say('Connect just one wired Xbox Series controller to use the helper.')
      else if (data === 'error') say('USB write failed. Reconnect the controller and press Test.')
    }
    client.onclose = () => {
      if (socket !== client) return
      socket = undefined
      say(usbError)
    }
  }
  function send(pad: FeedbackPad, strength: number) {
    if (pad.index === padIndex) {
      // Never open a local connection in response to a remote match event.
      if (socket?.readyState === WebSocket.OPEN) usb(strength)
      return
    }
    const current = revision
    void vibrate(pad, strength).then((ok) => {
      if (current === revision && !ok)
        say('Browser vibration unavailable on Pad ' + (pad.index + 1))
    })
  }
  function configure() {
    disconnect()
    output.disabled = !enabled.checked
    test.disabled = !enabled.checked || (!pads.length && padIndex < 0)
    say('')
    if (!enabled.checked) return
    if (padIndex >= 0) usb(0)
    else if (pads.length && !pads.some(supportsRumble)) say('No browser rumble on these pads.')
  }
  output.onchange = () => {
    output.blur()
    padIndex = Number(output.value)
    try {
      if (padIndex < 0) localStorage.removeItem(storage)
      else localStorage.setItem(storage, String(padIndex))
    } catch {
      /* Private browsing. */
    }
    configure()
  }
  enabled.addEventListener('change', configure)
  test.onclick = () => {
    test.blur()
    if (padIndex >= 0) usb(1)
    else {
      say('Test sent to browser. Check the controller for a pulse.')
      for (const pad of pads) send(pad, 1)
    }
  }
  function update(devices: Gamepad[]) {
    pads = devices
    const next = JSON.stringify(pads.map((p) => [p.index, p.id]))
    if (next === key) return
    key = next
    if (canUseUSB) {
      const indices = new Set(pads.map((p) => p.index))
      if (padIndex >= 0) indices.add(padIndex)
      if (!indices.size) indices.add(0)
      rumbleOptions.replace(
        [...indices].map((i) => ({ label: 'Xbox USB · Pad ' + (i + 1), value: i })),
      )
      output.value = String(padIndex)
    }
    configure()
  }
  return { update, feedback: [impactRumble(send), impactRumble(send)] }
}
