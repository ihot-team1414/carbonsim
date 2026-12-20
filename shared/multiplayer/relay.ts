// Server socket IDs only last for the current connection. The host maps
// them into the same player number space as direct WebRTC connections.
type Events = {
  ready: () => void
  join: (socket: number) => void
  leave: (socket: number) => void
  received: (socket: number, data: unknown) => void
  disconnected: () => void
  full: () => void
}
export class Relay {
  private socket?: WebSocket
  private retry?: ReturnType<typeof setTimeout>
  private attempts = 0
  private joined = false

  constructor(
    private room: string,
    private secret: string | undefined,
    private events: Events,
  ) {
    this.connect()
  }
  private connect() {
    const ws = (this.socket = new WebSocket('wss://' + location.host + '/api/relay'))
    const timeout = setTimeout(() => ws.close(), 4500)
    ws.onopen = () =>
      ws.send(JSON.stringify(this.secret ? ['host', this.secret] : ['join', this.room]))
    ws.onmessage = ({ data }) => {
      if (ws !== this.socket) return
      const [type, id, packet] = JSON.parse(data)
      if (type === 'ready') {
        clearTimeout(timeout)
        this.attempts = 0
        this.joined = true
        this.events.ready()
      } else if (type === 'join') this.events.join(id)
      else if (type === 'leave') this.events.leave(id)
      else if (type === 'data') this.events.received(id, packet)
    }
    ws.onclose = ({ code }) => {
      clearTimeout(timeout)
      if (ws !== this.socket) return
      this.socket = undefined
      if (code === 4003) return this.events.full()
      // A host may be reconnecting, or this upgrade may have reached a
      // different function instance. Use a fresh connection on each retry.
      const delay = Math.min(this.secret ? 8000 : 1800, 300 * 2 ** this.attempts++)
      this.retry = setTimeout(() => this.connect(), delay + Math.random() * 180)
      if (this.joined) {
        this.joined = false
        this.events.disconnected()
      }
    }
  }
  send(id: number, data: unknown) {
    const ws = this.socket
    if (this.joined && ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 65536)
      ws.send(JSON.stringify(['data', id, data]))
  }
  close() {
    clearTimeout(this.retry)
    this.socket?.close()
    this.socket = undefined
    this.joined = false
  }
}
