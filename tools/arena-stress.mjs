// node tools/build-arena.mjs
// node --experimental-strip-types tools/arena-stress.mjs --rooms=10 --players=16
// Local release bundle only. No directory, storage or public WebSocket calls.
// --rtt=120 adds 60 ms to each direction. --full finishes all matches and
// checks replay delivery, with one room still playing when the others finish.
import assert from 'node:assert/strict'
import { on, once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { WebSocket } from 'ws'
import { inviteFor, roomName } from '../shared/multiplayer/invite.ts'
import { reader } from '../src/2023/team/wire.ts'
import { loopbackServer } from './arena-loopback.mjs'

const { values } = parseArgs({
  options: {
    rooms: { type: 'string', default: '1' },
    players: { type: 'string', default: '6' },
    seconds: { type: 'string', default: '10' },
    rtt: { type: 'string', default: '0' },
    full: { type: 'boolean' },
  },
})
const count = Number(values.rooms),
  players = Number(values.players)
const delay = Number(values.rtt) / 2,
  seconds = Number(values.seconds)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 10)
assert.ok(Number.isInteger(players) && players >= 2 && players <= 16)
assert.ok(delay >= 0 && delay <= 500 && seconds >= 2 && seconds <= 120)
const now = () => performance.now()
const connect = (url) => new WebSocket(url, { origin: 'https://carbon.ihot1414.com' })
const drive = { forward: 0, right: 0, turn: 0, lock: false, zero: false, balance: false }
const send = (ws, data) => ws.send(JSON.stringify(data))
const transmit = (fn) => (delay ? setTimeout(fn, delay) : fn())
const until = async (test, label, timeout = 6000) => {
  const started = now()
  while (!test()) {
    assert.ok(now() - started < timeout, 'Timed out waiting for ' + label)
    await wait(5)
  }
}

// A refreshed tab can replace a driver before the old socket closes.
// Hold Y briefly, with a ping to confirm receipt before reconnecting.
// No subsequent control should be needed to cancel the stale button.
async function checkReplacement() {
  const server = await loopbackServer()
  const original = connect(server.local),
    replacement = connect(server.local)
  const readers = new Map([
    [original, reader()],
    [replacement, reader()],
  ])
  async function read(ws, test) {
    for await (const [data] of on(ws, 'message', { signal: AbortSignal.timeout(4000) })) {
      const raw = JSON.parse(data)
      // Rebuild each update as a browser does, so a wrong change fails the run.
      const msg = readers.get(ws)(raw) ?? raw
      if (test(msg)) return msg
    }
  }
  try {
    await Promise.all([once(original, 'open'), once(replacement, 'open')])
    const create = roomName(),
      join = await inviteFor(create)
    send(original, { create, join, seats: [2, 3] })
    const { token } = await read(original, (p) => p.token)
    send(original, { command: 'start' })
    send(original, { control: { drive: { ...drive, turn: 1 }, buttons: 2 }, seq: 1 })
    send(original, { ping: 1 })
    await read(original, (p) => p.pong === 1)
    send(replacement, { join, token })
    const { snapshot, ack } = await read(replacement, (p) => p.snapshot?.frame.time > 0.45)
    assert.deepEqual(snapshot.owners.slice(2, 4), [0, 0])
    assert.equal(ack[0], 0)
    assert.equal(snapshot.frame.robots[1].task, 'stow', 'held button survived socket replacement')
    assert.ok(Math.abs(snapshot.frame.robots[1].yaw) < 0.1, 'turn survived socket replacement')
  } finally {
    original.terminate()
    replacement.terminate()
    server.kill()
  }
}

const joins = [],
  resumes = [],
  gaps = [],
  hornGaps = [],
  acks = [],
  pings = [],
  peers = []
function report(label, times) {
  assert.ok(times.length, 'Missing samples for ' + label)
  times.sort((a, b) => a - b)
  const at = (q) => times[Math.ceil(q * times.length) - 1].toFixed(1)
  console.log(label, times.length, 'samples, median', at(0.5), 'p95', at(0.95), 'max', at(1), 'ms')
}

// Processor time, which a busy machine does not stretch the way it does a gap.
function cpuSeconds(pid) {
  const time = execFileSync('ps', ['-o', 'cputime=', '-p', String(pid)])
    .toString()
    .trim()
  return time
    .split(/[-:]/)
    .map(Number)
    .reduce((sum, part) => sum * 60 + part, 0)
}

await checkReplacement()
console.log('Replacing a live socket retained seats and neutralized held controls')
const server = await loopbackServer()
async function join(key, slot, create, resume) {
  const started = now()
  const ws = connect(server.local)
  // Six players fill all driver seats. Larger groups split roles and spectate.
  const seat = players <= 6 ? 2 * slot : slot
  const peer = { ws, seat, seq: 0, pending: [], bytes: 0, updates: 0, whole: 0, read: reader() }
  peers.push(peer)
  peer.send = (data) =>
    transmit(() => {
      if (ws.readyState === WebSocket.OPEN) send(ws, data)
    })
  ws.on('open', () =>
    peer.send({ join: key, create, name: 'Player ' + slot, token: resume?.token }),
  )
  ws.on('message', (data, binary) =>
    transmit(() => {
      if (binary) {
        peer.tape = data
        return
      }
      const t = now(),
        raw = JSON.parse(data),
        msg = peer.read(raw) ?? raw
      if (msg.welcome !== undefined) {
        peer.id = msg.welcome
        peer.token = msg.token
        if (!resume && seat < 12) peer.send({ seat })
        return
      }
      if (msg.pong !== undefined) return pings.push(t - msg.pong)
      peer.state = msg
      if (raw.full) peer.whole = data.length
      if (!msg.snapshot.running) return
      const clock = msg.snapshot.frame.time
      if (peer.last) {
        assert.ok(clock >= peer.time, 'Clock moved backwards')
        const gap = t - peer.last
        gaps.push(gap)
        if (peer.observer && clock > 130) hornGaps.push(gap)
      } else {
        peer.start = t
        peer.first = clock
      }
      peer.time = clock
      peer.last = t
      peer.updates++
      peer.bytes += data.length
      // A single server snapshot may acknowledge several 60 Hz inputs.
      while (peer.pending[0]?.seq <= msg.ack[peer.id]) acks.push(t - peer.pending.shift().t)
    }),
  )
  await until(
    () => peer.state && (seat >= 12 || peer.state.snapshot.owners[seat] === peer.id),
    'seat ' + slot,
  )
  if (resume) {
    assert.equal(peer.id, resume.id)
    resumes.push(now() - started)
  } else joins.push(now() - started)
  return peer
}

let controls, poll
try {
  const rooms = await Promise.all(
    Array.from({ length: count }, async () => {
      const create = roomName(),
        key = await inviteFor(create)
      const captain = await join(key, 0, create)
      const guests = await Promise.all(
        Array.from({ length: players - 1 }, (_, i) => join(key, i + 1)),
      )
      const clients = [captain, ...guests]
      assert.equal(new Set(clients.map((p) => p.id)).size, players)
      return { key, clients }
    }),
  )
  assert.equal(new Set(rooms.map((r) => r.clients[0].state.snapshot.matchId)).size, count)
  report('Join and acquire seat', joins)
  controls = setInterval(() => {
    const t = now()
    for (const p of peers) {
      if (!p.state?.snapshot.running || p.seat >= 12 || p.ws.readyState !== WebSocket.OPEN) continue
      const x = t / 780 + p.seat
      const stick = {
        ...drive,
        forward: 0.75 * Math.sin(x),
        right: 0.52 * Math.cos(x),
        turn: 0.45 * Math.sin(x / 2),
      }
      const buttons = Math.floor(x) % 2 === 0 ? 0 : 1 << (Math.floor(x) % 6)
      const seq = ++p.seq
      p.pending.push({ seq, t })
      p.send({ control: { drive: stick, buttons }, seq })
    }
  }, 1000 / 60)
  poll = setInterval(() => {
    for (const p of peers) p.send({ ping: now() })
  }, 1000)
  for (const { clients } of rooms.slice(1)) clients[0].send({ command: 'start' })
  if (values.full && count > 1) {
    // Watch the late room around 131.5 seconds, when the others serialize
    // their replays. A stall here vanishes in whole-match percentiles.
    rooms[0].clients[0].observer = true
    await wait(3500)
  }
  rooms[0].clients[0].send({ command: 'start' })
  await until(() => peers.every((p) => p.state.snapshot.running), 'kickoff')
  const cpu = cpuSeconds(server.pid),
    clocks = () => rooms.reduce((s, r) => s + r.clients[0].state.snapshot.frame.time, 0)
  const began = clocks()
  if (values.full) await until(() => rooms.every((r) => r.clients[0].tape), 'all replays', 175000)
  else await wait(seconds * 1000)
  const spent = cpuSeconds(server.pid) - cpu
  for (const peer of peers) {
    assert.equal(peer.ws.readyState, WebSocket.OPEN)
    assert.ok(peer.updates > 1)
  }
  console.log(
    'Server CPU',
    ((100 * spent) / (clocks() - began)).toFixed(1) + '% of a core per room playing in real time',
  )
  report('Ping', pings)
  report('Input sent to acknowledging snapshot', acks)
  report('Snapshot gap', gaps)
  if (values.full && count > 1) report('Late room gap during replay compression', hornGaps)
  const elapsed = (p) => (p.last - p.start) / 1000
  const minimum = (f) => Math.min(...peers.map(f)).toFixed(3)
  console.log(
    'Slowest game seconds per second',
    minimum((p) => (p.time - p.first) / elapsed(p)),
  )
  console.log(
    'Lowest updates per second',
    minimum((p) => (p.updates - 1) / elapsed(p)),
  )
  console.log(
    'Average snapshot kB/s per client',
    (peers.reduce((s, p) => s + p.bytes / elapsed(p), 0) / 1000 / peers.length).toFixed(1),
  )
  console.log(
    'Average snapshot',
    (
      peers.reduce((s, p) => s + p.bytes, 0) /
      1000 /
      peers.reduce((s, p) => s + p.updates, 0)
    ).toFixed(2),
    'kB, whole state on joining',
    (peers.reduce((s, p) => s + p.whole, 0) / 1000 / peers.length).toFixed(1),
    'kB',
  )
  if (values.full) {
    for (const {
      clients: [captain],
    } of rooms) {
      const tape = JSON.parse(gunzipSync(captain.tape))
      assert.equal(tape.id, captain.state.snapshot.matchId)
      assert.equal(tape.frames.length, 2026)
      assert.equal(tape.frames.at(-1).time, 135)
    }
    console.log('All captains received their complete replay')
  } else {
    for (const r of rooms) r.clients[1].ws.terminate()
    await wait(400)
    await Promise.all(
      rooms.map(async (r) => {
        r.clients[1] = await join(r.key, 1, undefined, r.clients[1])
      }),
    )
    report('Reconnect and recover seat', resumes)
    const start = now()
    for (const r of rooms) r.clients[0].ws.terminate()
    await until(
      () => rooms.every((r) => r.clients[1].state.leader !== 0),
      'captain transfer',
      12000,
    )
    console.log('All captain transfers completed in', Math.round(now() - start), 'ms')
    for (const { clients } of rooms) {
      const { leader, snapshot } = clients[1].state
      assert.equal(snapshot.owners[0], null)
      clients.find((p) => p.id === leader).send({ command: 'pause' })
    }
    await until(
      () => rooms.every((r) => !r.clients[1].state.snapshot.running),
      'new captains to pause',
    )
  }
} finally {
  clearInterval(controls)
  clearInterval(poll)
  for (const p of peers) p.ws.terminate()
  server.kill()
}
