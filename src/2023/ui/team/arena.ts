import { regions, type ArenaRoute, type Region } from '../../../../shared/multiplayer/regions'
import type { Snapshot } from '../../team/session'
import type { Input } from '../../team/controls'
import { openTape, type Tape } from '../../team/recording'
import { reader, unpack, type WireFrame } from '../../team/wire'
import { DriverPrediction } from '../../team/prediction'

export type NetworkStats = {
  region: Region
  expires: number
  rtt?: number
  jitter: number
  received: number
  reconnecting: boolean
}
type Update = {
  snapshot: Snapshot
  leader: number
  ack: Record<number, number>
  headings: number[]
  saved: boolean
}
type WireUpdate = Omit<Update, 'snapshot'> & {
  snapshot: Omit<Snapshot, 'frame'> & { frame: WireFrame }
}
type Events = {
  update: (player: number, packet: Update) => void
  result: (tape: Tape) => void
  status: (message: string, failed: boolean) => void
}

// Resolve only through Carbon's same-origin directory. An invite cannot
// supply a WebSocket URL or cause a VM to be created by the joining player.
export async function directory(
  params: { node: string } | { region: string },
): Promise<ArenaRoute> {
  const res = await fetch('/api/rooms?' + new URLSearchParams(params), {
    method: 'POST',
    headers: { 'x-carbon': 'arena-v1' },
    signal: AbortSignal.timeout(24000),
  })
  const route = await res.json()
  if (!res.ok) throw Error(route.message || 'Game server unavailable.')
  if (
    !/^wss:\/\/sb-[a-z0-9-]+\.vercel\.run\/?$/.test(route.url) ||
    !Object.hasOwn(regions, route.region)
  )
    throw Error('Invalid server address.')
  return route
}

export class ArenaClient {
  private socket?: WebSocket
  private retry?: ReturnType<typeof setTimeout>
  private timer?: ReturnType<typeof setInterval>
  private attempts = 0
  private deadline = 0
  private received = 0
  private lastPing = -Infinity
  private lastRtt?: number
  private player = -1
  private token?: string
  private seq = 0
  private lastSent = 0
  private previous?: Input
  /** Knows the server's last update, which the next one changes. */
  private read = this.freshReader()
  readonly stats: NetworkStats
  readonly prediction = new DriverPrediction()
  private storageKey: string
  constructor(
    private route: ArenaRoute,
    private room: string,
    private name: () => string,
    private events: Events,
    private create?: string,
    private seats?: number[],
  ) {
    this.storageKey = 'carbon.resume.' + room
    this.stats = {
      region: route.region,
      expires: route.expires,
      jitter: 0,
      received: 0,
      reconnecting: true,
    }
    try {
      this.token = sessionStorage.getItem(this.storageKey) ?? undefined
    } catch {
      /* in-memory only */
    }
    window.addEventListener('pagehide', this.close, { once: true })
    this.connect()
  }

  private freshReader() {
    return reader<WireUpdate>(() => void this.send({ resync: true }))
  }
  private connect() {
    const now = performance.now()
    this.deadline ||= now + 14000
    if (now >= this.deadline || Date.now() >= this.route.expires) {
      this.fail(
        Date.now() >= this.route.expires
          ? 'Practice server expired. Create a new lobby.'
          : 'Server unreachable. Check your connection and retry.',
      )
      return
    }
    const ws = (this.socket = new WebSocket(this.route.url))
    this.received = now
    this.lastPing = -Infinity
    this.player = -1
    this.read = this.freshReader()
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => {
      if (this.socket === ws)
        this.send({
          join: this.room,
          create: this.create,
          seats: this.seats,
          token: this.token,
          name: this.name(),
        })
    }
    ws.onmessage = ({ data }) => {
      if (ws !== this.socket) return
      const t = performance.now()
      if (data instanceof ArrayBuffer) {
        void new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')))
          .json()
          .then((data) => this.events.result(openTape(data)))
          .catch(() => this.events.status('The recording of this match did not arrive.', false))
        return
      }
      const packet = JSON.parse(data)
      if (typeof packet.welcome === 'number') {
        this.player = packet.welcome
        this.create = undefined
        this.token = packet.token
        try {
          sessionStorage.setItem(this.storageKey, packet.token)
        } catch {
          /* in-memory only */
        }
        this.ping(t)
      } else if (typeof packet.pong === 'number') {
        const sample = t - packet.pong
        if (this.lastRtt !== undefined)
          this.stats.jitter += 0.25 * (Math.abs(this.lastRtt - sample) - this.stats.jitter)
        this.lastRtt = sample
        this.stats.rtt =
          this.stats.rtt === undefined ? sample : this.stats.rtt * 0.75 + sample * 0.25
      } else if (packet.warning) {
        this.events.status(packet.warning, true)
      } else if (this.player >= 0) {
        const update = this.read(packet)
        if (!update) return
        const { snapshot, ...rest } = update
        this.accept({ ...rest, snapshot: { ...snapshot, frame: unpack(snapshot.frame) } }, t)
      }
    }
    this.timer = setInterval(() => {
      const time = performance.now()
      if (time - this.received > 4000 || (this.deadline && time > this.deadline)) {
        ws.close()
        this.disconnected(ws)
      } else if (this.player >= 0 && time - this.lastPing >= 950) this.ping(time)
    }, 250)
    ws.onclose = ({ code }) => {
      if (ws !== this.socket) return
      if (code === 1008) return this.fail('Server rejected the connection. Reload to reconnect.')
      if (code === 4004) return this.fail('Room expired. Ask for a fresh invite.')
      if (code === 4009) {
        try {
          sessionStorage.removeItem(this.storageKey)
        } catch {
          /* in-memory only */
        }
        return this.fail('This seat is active in another tab.')
      }
      if (code === 4005)
        return this.fail('This server could not start its physics engine. Create a new lobby.')
      if (code === 4003) return this.fail('Cannot join this server. Try a different region.')
      this.disconnected(ws)
    }
  }
  private accept(update: Update, t: number) {
    this.attempts = 0
    this.deadline = 0
    this.received = this.stats.received = t
    this.stats.reconnecting = false
    const s = update.snapshot
    const seat = s.owners.findIndex((owner, i) => owner === this.player && i % 2 === 0)
    const driver = s.running && seat >= 0 ? seat >> 1 : -1
    this.prediction.accept(driver, update.headings[driver] ?? 0, update.ack[this.player] ?? 0)
    this.events.update(this.player, update)
  }
  private disconnected(ws: WebSocket) {
    if (this.socket !== ws) return
    this.socket = undefined
    clearInterval(this.timer)
    this.stats.reconnecting = true
    this.prediction.accept(-1, 0, 0)
    this.events.status(
      this.stats.received ? 'Reconnecting to game server…' : 'Starting game server…',
      false,
    )
    this.retry = setTimeout(() => this.connect(), Math.min(1800, 250 * 2 ** this.attempts++))
  }
  private ping(t: number) {
    this.lastPing = t
    this.send({ ping: t })
  }
  send(data: unknown) {
    const ws = this.socket
    if (ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > 32768) return false
    ws.send(JSON.stringify(data))
    return true
  }
  control(input: Input, now: number) {
    if (this.stats.reconnecting) return
    const prior = this.previous
    // Send edges on the next physics poll. Repeat held controls at 30 Hz.
    if (
      prior &&
      now - this.lastSent < 24 &&
      input.buttons === prior.buttons &&
      (Object.keys(input.drive) as (keyof Input['drive'])[]).every(
        (k) => input.drive[k] === prior.drive[k],
      )
    )
      return
    if (this.send({ control: input, seq: ++this.seq })) {
      this.previous = input
      this.lastSent = now
      this.prediction.sample(this.seq, now, input.drive)
    }
  }
  private fail(message: string) {
    this.close()
    this.stats.reconnecting = true
    this.events.status(message, true)
  }
  close = () => {
    clearTimeout(this.retry)
    clearInterval(this.timer)
    window.removeEventListener('pagehide', this.close)
    const ws = this.socket
    this.socket = undefined
    ws?.close()
  }
}
