import { Peer, type DataConnection } from 'peerjs'

// WebRTC only carries game inputs and snapshots. Signalling is opened
// explicitly by creating an invite or following one. No media permissions.
const prefix = 'carbon23-'
export const validRoom = (room: string) => /^carbon23-[0-9a-f]{32}$/.test(room)
export function roomName() {
  return (
    prefix +
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('')
  )
}
type Handlers = {
  connected: (id: number) => void
  received: (id: number, data: unknown) => void
  left: (id: number) => void
  status: (message: string) => void
}
export class Table {
  private peer: Peer
  private guests = new Map<number, DataConnection>()
  private next = 1
  constructor(
    room: string,
    private events: Handlers,
    host: boolean,
  ) {
    if (!validRoom(room)) throw new Error('Invalid room')
    const peer = (this.peer = new Peer(host ? room : roomName(), { secure: true }))
    peer.on('connection', (link) => {
      if (!host || link.label !== 'carbon-1' || this.guests.size >= 16) {
        link.close()
        return
      }
      this.listen(this.next++, link)
    })
    peer.on('open', () => {
      if (host) events.connected(0)
      else if (!this.guests.size)
        this.listen(
          0,
          peer.connect(room, { label: 'carbon-1', serialization: 'json', reliable: true }),
        )
    })
    peer.on('disconnected', () => {
      events.status('Invite service offline. Existing connections can keep playing.')
      setTimeout(() => {
        if (!peer.destroyed && peer.disconnected) peer.reconnect()
      }, 1800)
    })
    peer.on('error', (err) => {
      events.status(
        err.type === 'peer-unavailable'
          ? 'Room unavailable. Check that the host still has it open.'
          : 'Could not connect. Check your network and retry.',
      )
    })
    window.addEventListener('pagehide', () => this.close(), { once: true })
  }
  private listen(id: number, link: DataConnection) {
    this.guests.set(id, link)
    const drop = () => {
      if (!this.guests.delete(id)) return
      clearTimeout(timer)
      this.events.left(id)
      link.close()
    }
    const timer = setTimeout(() => {
      if (!link.open) drop()
    }, 15000)
    link.on('open', () => {
      clearTimeout(timer)
      this.events.connected(id)
    })
    link.on('data', (data) => {
      if (this.guests.has(id)) this.events.received(id, data)
    })
    link.on('error', drop)
    link.on('close', drop)
  }
  send(id: number, message: unknown) {
    const link = this.guests.get(id)
    if (link?.open && link.dataChannel.bufferedAmount < 65536) void link.send(message)
  }
  broadcast(message: unknown) {
    for (const id of this.guests.keys()) this.send(id, message)
  }
  close() {
    this.guests.clear()
    this.peer.destroy()
  }
}
