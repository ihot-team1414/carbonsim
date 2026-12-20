import { createServer } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { inviteFor, validRoom } from '../shared/multiplayer/invite.js'

// One socket for the host, one per guest. No room IDs in request URLs,
// no durable game data, and no guest-to-guest routing. The host alone runs
// the simulation and assigns the actual player numbers.
type Room = { host: WebSocket; guests: Map<number, WebSocket>; next: number }
const rooms = new Map<string, Room>()
const server = createServer((_req, res) => res.writeHead(426).end())
const sockets = new WebSocketServer({ noServer: true, maxPayload: 32768, perMessageDeflate: false })
server.on('upgrade', (req, socket, head) => {
  const host = req.headers.host
  const origin = req.headers.origin
  const local = /^(localhost|127\.0\.0\.1):\d+$/.test(host ?? '')
  if (!host || origin !== (local ? 'http://' : 'https://') + host) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    return
  }
  sockets.handleUpgrade(req, socket, head, listen)
})

function send(socket: WebSocket, packet: unknown[]) {
  if (socket.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount > 262144) return socket.terminate()
  socket.send(JSON.stringify(packet))
}

function listen(socket: WebSocket) {
  let key = ''
  let room: Room | undefined
  let id = 0
  let alive = true
  let allowance = 120
  let last = Date.now()
  const handshake = setTimeout(() => socket.terminate(), 5000)
  const heartbeat = setInterval(() => {
    if (!alive) return socket.terminate()
    alive = false
    socket.ping()
  }, 15000)
  socket.on('pong', () => {
    alive = true
  })
  socket.on('error', () => socket.terminate())
  socket.on('close', () => {
    clearTimeout(handshake)
    clearInterval(heartbeat)
    if (!room || rooms.get(key) !== room) return
    if (id) {
      room.guests.delete(id)
      send(room.host, ['leave', id])
    } else {
      rooms.delete(key)
      for (const guest of room.guests.values()) guest.close(4001, 'Host disconnected')
    }
  })
  socket.on('message', async (raw, binary) => {
    const now = Date.now()
    allowance = Math.min(120, allowance + (now - last) * 0.08) - 1
    last = now
    if (!Buffer.isBuffer(raw) || binary || allowance < 0 || ((!room || id) && raw.length > 1024))
      return socket.close(1008)
    let packet
    try {
      packet = JSON.parse(raw.toString())
    } catch {
      return socket.close(1008)
    }
    if (!Array.isArray(packet)) return socket.close(1008)
    const [op, address, data] = packet
    if (!room) {
      if (key || !validRoom(address)) return socket.close(1008)
      key = address
      if (op === 'host') {
        key = await inviteFor(address)
        if (socket.readyState !== WebSocket.OPEN) return
        if (rooms.has(key)) return socket.close(4002, 'Host already connected')
        room = { host: socket, guests: new Map(), next: 1 }
        rooms.set(key, room)
      } else if (op === 'join') {
        const match = rooms.get(key)
        if (!match) return socket.close(4004, 'Room not found')
        if (match.guests.size >= 16) return socket.close(4003, 'Room full')
        room = match
        id = room.next++
        room.guests.set(id, socket)
      } else return socket.close(1008)
      clearTimeout(handshake)
      send(socket, ['ready'])
      if (id) send(room.host, ['join', id])
      return
    }
    if (op !== 'data' || !Number.isSafeInteger(address)) return socket.close(1008)
    if (id) {
      if (address !== 0) return socket.close(1008)
      send(room.host, ['data', id, data])
    } else if (address === 0) {
      for (const guest of room.guests.values()) send(guest, ['data', 0, data])
    } else {
      const target = room.guests.get(address)
      if (target) send(target, ['data', 0, data])
    }
  })
}
export default server
