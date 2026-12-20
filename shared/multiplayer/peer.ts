import { Peer, type DataConnection } from 'peerjs'
import { roomName, validRoom } from './invite'
import { Relay } from './relay'

type Handlers = {
  connected: (id: number) => void
  received: (id: number, data: unknown) => void
  left: (id: number) => void
  status: (message: string, error: boolean) => void
}

// Direct links are preferred. Hosted rooms also register a WebSocket so
// guests behind restrictive NATs can join without working WebRTC or PeerJS.
export class Table {
  private peer?: Peer
  private guests = new Map<number, DataConnection>()
  private relay?: Relay
  private relayed = new Map<number, number>()
  private next = 1
  private closed = false
  private confirmed = false
  private fallback?: ReturnType<typeof setTimeout>
  private deadline?: ReturnType<typeof setTimeout>
  private onHide = () => this.close()

  get viaRelay() {
    return !this.host && !this.peer && !!this.relay
  }

  constructor(
    private room: string,
    private events: Handlers,
    private host: boolean,
    private allowRelay: boolean,
    private secret?: string,
  ) {
    if (!validRoom(room)) throw new Error('Invalid room')
    window.addEventListener('pagehide', this.onHide, { once: true })
    this.wait()
    if (allowRelay) {
      if (host) this.startRelay()
      else this.fallback = setTimeout(() => this.startRelay(), 2200)
    }
    try {
      this.direct()
    } catch {
      this.unavailable('WebRTC is unavailable in this browser.')
    }
  }

  private wait() {
    this.confirmed = false
    clearTimeout(this.deadline)
    this.deadline = setTimeout(
      () => {
        this.close()
        this.events.status(
          this.host
            ? 'Could not create an invite. Check your network and retry.'
            : 'Room unavailable. Ask the host to keep the lobby open and share a fresh link.',
          true,
        )
      },
      this.allowRelay ? 13000 : 18000,
    )
  }

  // For a guest, opening a data channel alone does not mean the seats
  // are usable. Room confirms only after both identity and state arrive.
  confirm() {
    this.confirmed = true
    clearTimeout(this.deadline)
    clearTimeout(this.fallback)
    if (!this.host && this.peer) {
      this.relay?.close()
      this.relay = undefined
    }
  }

  private available() {
    if (this.confirmed) return
    this.confirm()
    this.events.connected(0)
  }
  private unavailable(message: string) {
    if (this.closed || this.confirmed) return
    if (this.allowRelay) this.startRelay()
    else {
      this.close()
      this.events.status(message, true)
    }
  }

  private startRelay() {
    if (this.relay || this.closed || (!this.host && this.confirmed)) return
    if (!this.host) this.events.status('Trying the game relay…', false)
    this.relay = new Relay(this.room, this.secret, {
      ready: () => {
        if (this.host) return this.available()
        // The relay has found a host. Stop any unfinished direct attempt
        // so two paths never deliver overlapping snapshots or inputs.
        this.stopDirect()
        this.events.connected(0)
      },
      join: (socket) => {
        const id = this.next++
        this.relayed.set(socket, id)
        this.events.connected(id)
      },
      leave: (socket) => {
        const id = this.relayed.get(socket)
        this.relayed.delete(socket)
        if (id !== undefined) this.events.left(id)
      },
      received: (socket, data) => {
        const id = this.host ? this.relayed.get(socket) : 0
        if (id !== undefined) this.events.received(id, data)
      },
      disconnected: () => {
        if (this.host) {
          const ids = [...this.relayed.values()]
          this.relayed.clear()
          for (const id of ids) this.events.left(id)
        } else if (this.confirmed) {
          this.wait()
          this.events.left(0)
        }
      },
      full: () => {
        this.close()
        this.events.status('Room full. Ask the host to free a spot.', true)
      },
    })
  }
  private direct() {
    const peer = (this.peer = new Peer(this.host ? this.room : roomName(), {
      secure: true,
      // PeerJS's bundled TURN service was retired. Direct links only need STUN.
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun.cloudflare.com:3478' },
        ],
      },
    }))
    peer.on('connection', (link) => {
      if (
        peer !== this.peer ||
        !this.host ||
        link.label !== 'carbon-1' ||
        this.guests.size + this.relayed.size >= 16
      ) {
        link.close()
        return
      }
      this.listen(this.next++, link)
    })
    peer.on('open', () => {
      if (peer !== this.peer) return
      if (this.host) this.available()
      else if (!this.guests.size)
        this.listen(
          0,
          peer.connect(this.room, { label: 'carbon-1', serialization: 'json', reliable: true }),
        )
    })
    peer.on('disconnected', () => {
      if (peer !== this.peer) return
      if (!this.host && !this.confirmed)
        this.unavailable('Invite service offline. Retry the connection.')
      if (this.host && !this.relay)
        this.events.status('Invite service offline. Existing connections can keep playing.', true)
      setTimeout(() => {
        if (peer === this.peer && !peer.destroyed && peer.disconnected) peer.reconnect()
      }, 1800)
    })
    peer.on('error', (err) => {
      if (peer !== this.peer) return
      this.unavailable(
        err.type === 'peer-unavailable'
          ? 'Room unavailable. Check that the host still has it open.'
          : 'Could not connect. Check your network and retry.',
      )
    })
  }
  private listen(id: number, link: DataConnection) {
    this.guests.set(id, link)
    const drop = () => {
      clearTimeout(timer)
      if (this.guests.get(id) !== link) return
      this.guests.delete(id)
      link.close()
      if (this.host) return this.events.left(id)
      if (this.confirmed) {
        this.wait()
        this.events.left(0)
      }
      this.unavailable('Disconnected. Reconnect to reclaim a seat.')
    }
    const timer = setTimeout(drop, 15000)
    link.on('open', () => {
      clearTimeout(timer)
      if (this.guests.get(id) === link) this.events.connected(id)
    })
    link.on('data', (data) => {
      if (this.guests.get(id) === link) this.events.received(id, data)
    })
    link.on('error', drop)
    link.on('close', drop)
  }
  send(id: number, message: unknown) {
    const link = this.guests.get(id)
    if (link?.open && link.dataChannel.bufferedAmount < 65536) void link.send(message)
    else if (!this.host) this.relay?.send(0, message)
    else
      for (const [socket, player] of this.relayed)
        if (player === id) this.relay?.send(socket, message)
  }
  broadcast(message: unknown) {
    for (const id of this.guests.keys()) this.send(id, message)
    if (this.relayed.size) this.relay?.send(0, message)
  }
  private stopDirect() {
    this.guests.clear()
    const peer = this.peer
    this.peer = undefined
    peer?.destroy()
  }
  close() {
    this.closed = true
    window.removeEventListener('pagehide', this.onHide)
    clearTimeout(this.deadline)
    clearTimeout(this.fallback)
    this.stopDirect()
    this.relay?.close()
    this.relayed.clear()
  }
}
