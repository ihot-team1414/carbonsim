// One regional Node process owns multiple independent 3v3 practice rooms.
// Players send controls. Only this process advances the clock, collisions,
// seats, points and replay. No Vercel credentials are present here.
import { WebSocket, WebSocketServer } from 'ws'
import { randomUUID } from 'node:crypto'
import { compressReplay } from './replay'
import { inviteFor, validRoom } from '../shared/multiplayer/invite'
import { Session } from '../src/2023/team/session'
import { Recorder } from '../src/2023/team/recording'
import { duration } from '../src/2023/team/game'
import { idle, parseInput } from '../src/2023/team/controls'
import { diff, pack } from '../src/2023/team/wire'
import { loadPhysics } from '../shared/physics/rigid'

type Player = {
  id: number
  socket?: WebSocket
  left: number
  ack: number
  /** Has seen the last update, so the next one can say what changed. */
  current?: boolean
}
const expires = Number(process.env.EXPIRES) || Infinity
// Ten rooms need most of a core on an M2 Max, and a room that falls behind real
// time is worse than a full server. Measure on the hosted VM before raising it.
const maxRooms = Number(process.env.MAX_ROOMS) || 6
const rooms = new Map<string, GameRoom>()
const now = () => performance.now()
const send = (ws: WebSocket | undefined, data: unknown) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data))
}

class GameRoom {
  session = new Session()
  players = new Map<string, Player>()
  next = 0
  leader = 0
  lastStep = now()
  lastFrame = 0
  lastOccupied = now()
  dirty = true
  recorder?: Recorder
  result?: Buffer
  delivered?: WebSocket
  saved = false
  /** The last update sent, to work out the next. */
  last?: unknown
  updates = 0

  enter(socket: WebSocket, token: string, name: unknown, seats: unknown) {
    let player = this.players.get(token)
    const fresh = !player
    if (!player) {
      if (this.players.size >= 16) return
      token = randomUUID()
      player = { id: this.next++, left: 0, ack: 0 }
      this.players.set(token, player)
    }
    const prior = player.socket
    if (prior) {
      // An overlapping reconnect replaces the socket before its close event
      // can run. Clear its held controls immediately, but keep the seats.
      this.leave(player)
      prior.close(4009, 'Replaced')
    }
    player.socket = socket
    player.current = false
    player.ack = 0
    this.session.receive(player.id, { name }, now())
    if (fresh && player.id === 0 && Array.isArray(seats))
      for (const seat of seats.slice(0, 2))
        if (Number.isInteger(seat)) this.session.receive(0, { seat }, now())
    if (![...this.players.values()].some((p) => p.id === this.leader)) this.leader = player.id
    if (!prior) this.lastOccupied = now()
    send(socket, { welcome: player.id, token })
    this.dirty = true
    return player
  }
  leave(player: Player) {
    player.left = now()
    player.socket = undefined
    this.session.receive(player.id, idle(), now())
  }
  receive(p: Player, data: any) {
    if (typeof data.ping === 'number') return send(p.socket, { pong: data.ping })
    if (data.resync) {
      p.current = false
      this.dirty = true
      return
    }
    if (data.control) {
      if (!this.session.running) return
      const input = parseInput(data.control)
      if (!input || !Number.isSafeInteger(data.seq) || data.seq <= p.ack) return
      p.ack = data.seq
      this.session.receive(p.id, input, now())
      return
    }
    if (p.id === this.leader && data.saved === this.session.matchId && this.result) {
      this.saved = true
      this.result = undefined
      this.delivered = undefined
      this.dirty = true
      return
    }
    if (data.command) {
      if (p.id !== this.leader) return
      const remaining =
        this.session.game.time >= duration ? duration : duration - this.session.game.time
      if (data.command === 'start' && expires - Date.now() < (remaining + 10) * 1000)
        return send(p.socket, {
          warning: 'Server expiring soon. Create a new lobby for a full match.',
        })
      if (
        data.command === 'reset' ||
        (data.command === 'start' && this.session.game.time >= duration)
      ) {
        this.session.reset()
        this.recorder = undefined
        this.result = undefined
        this.delivered = undefined
        this.saved = false
      }
      if (data.command === 'start') {
        this.session.running = true
        if (!this.recorder) {
          this.recorder = new Recorder(this.session.snapshot())
          this.session.record = this.recorder.capture
        }
      } else if (data.command === 'pause') {
        this.session.running = false
        this.session.seats.clearInputs()
      }
      this.dirty = true
    } else if (this.session.receive(p.id, data, now()) !== undefined) {
      this.dirty = true
      this.recorder?.roster(this.session.snapshot())
    }
  }

  tick(t: number) {
    const elapsed = (t - this.lastStep) / 1000
    this.lastStep = t
    let connected: Player | undefined
    for (const [key, p] of this.players) {
      if (p.socket) connected ??= p
      else if (t - p.left > 8000) {
        this.session.disconnect(p.id)
        this.players.delete(key)
        this.dirty = true
      }
    }
    if (connected) {
      this.lastOccupied = t
      if (![...this.players.values()].some((p) => p.id === this.leader)) this.leader = connected.id
    } else {
      if (t - this.lastOccupied > 90000) return false
      if (t - this.lastOccupied > 8000) this.session.running = false
    }
    const playing = this.session.running
    this.session.advance(t, elapsed)
    const ended = playing && !this.session.running
    if (!ended && !this.dirty && t - this.lastFrame < (playing ? 30 : 480)) return true
    this.dirty = false
    this.lastFrame = t
    const s = this.session.snapshot()
    this.recorder?.roster(s)
    if (ended && this.recorder) {
      const tape = this.recorder.finish(s.frame, this.session.game.plays, this.session.game.losses)
      this.session.record = undefined
      this.recorder = undefined
      // The connected captain publishes via the existing IndexedDB retry
      // queue. Retain the compressed tape until publication is acknowledged.
      compressReplay(tape)
        .then((bytes) => {
          if (this.session.matchId === tape.id) {
            this.result = bytes
            this.dirty = true
          } else {
            const captain = [...this.players.values()].find((p) => p.id === this.leader)
            captain?.socket?.send(bytes)
          }
        })
        .catch(() => console.warn('Failed to compress replay'))
    }
    if (!connected) return true
    const ack: Record<number, number> = {}
    for (const p of this.players.values()) ack[p.id] = p.ack
    const update = {
      snapshot: { ...s, frame: pack(s.frame) },
      leader: this.leader,
      ack,
      headings: s.frame.robots.map((_, i) => this.session.game.driverHeading(i)),
      saved: this.saved,
    }
    // Everyone who has kept up gets the changes. A newcomer, or a slow link
    // that missed one, gets everything.
    const n = ++this.updates
    let changes: string | undefined, whole: string | undefined
    for (const p of this.players.values()) {
      const socket = p.socket
      if (!socket || socket.readyState !== WebSocket.OPEN) continue
      if (socket.bufferedAmount > 65536) {
        p.current = false
        continue
      }
      if (p.current && this.last)
        socket.send((changes ??= JSON.stringify({ n, changes: diff(this.last, update) ?? {} })))
      else socket.send((whole ??= JSON.stringify({ n, full: update })))
      p.current = true
      if (p.id === this.leader && this.result && this.delivered !== socket) {
        this.delivered = socket
        socket.send(this.result)
      }
    }
    this.last = update
    return true
  }
}

// Compile the engine before the port opens, so no room can start without it. If
// that fails, stay up to say so. A page would retry a dead server for nothing.
let engineFailed = false
const engine = loadPhysics().catch((error) => {
  engineFailed = true
  console.error('The physics engine failed to load. No rooms can open here.', error)
})
const port = Number(process.env.PORT ?? 3000)
function open() {
  const wss = new WebSocketServer({
    port,
    host: port ? '0.0.0.0' : '127.0.0.1',
    maxPayload: 2048,
    perMessageDeflate: false,
  })
  wss.on('listening', () => {
    const address = wss.address()
    if (address && typeof address === 'object') process.send?.({ port: address.port })
  })
  wss.on('connection', (ws, req) => {
    if (
      !req.headers.origin ||
      !/^https:\/\/(carbon\.ihot1414\.com|carbonsim(?:-[a-z0-9-]+)?\.vercel\.app)$/.test(
        req.headers.origin,
      )
    ) {
      ws.close(4003, 'Open Carbon to play')
      return
    }
    if (engineFailed) return ws.close(4005, 'Engine failed')
    if (wss.clients.size > 180) return ws.close(4003, 'Server full')
    let alive = true
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate()
      alive = false
      ws.ping()
    }, 5000)
    ws.on('pong', () => {
      alive = true
    })
    let game: GameRoom | undefined
    let player: Player | undefined
    let joining = false
    let budget = 100
    let last = now()
    const timer = setTimeout(() => ws.terminate(), 5000)
    ws.on('error', () => ws.terminate())
    ws.on('close', () => {
      clearInterval(heartbeat)
      clearTimeout(timer)
      if (player?.socket === ws) game?.leave(player)
    })
    ws.on('message', async (raw, binary) => {
      const t = now()
      budget = Math.min(100, budget + (t - last) * 0.075) - 1
      last = t
      if (budget < 0 || binary || joining) return ws.close(1008)
      let data
      try {
        data = JSON.parse(raw.toString())
      } catch {
        return ws.close(1008)
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return ws.close(1008)
      if (game && player) {
        if (player.socket === ws) game.receive(player, data)
        return
      }
      if (!validRoom(data.join)) return ws.close(1008)
      const room = data.join
      if (data.create) {
        joining = true
        if (!validRoom(data.create) || (await inviteFor(data.create)) !== room)
          return ws.close(1008)
        if (ws.readyState !== WebSocket.OPEN) return
        joining = false
        if (!rooms.has(room)) {
          if (rooms.size >= maxRooms) return ws.close(4003, 'Server full')
          rooms.set(room, new GameRoom())
        }
      }
      game = rooms.get(room)
      if (!game) return ws.close(4004, 'Room expired')
      player = game.enter(ws, data.token, data.name, data.create ? data.seats : null)
      if (!player) return ws.close(4003, 'Room full')
      clearTimeout(timer)
    })
  })
}
void engine.then(open)
setInterval(() => {
  const t = now()
  for (const [id, room] of rooms)
    if (!room.tick(t)) {
      room.session.dispose()
      rooms.delete(id)
    }
}, 1000 / 60)
