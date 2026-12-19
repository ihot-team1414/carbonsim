import { Table, roomName, validRoom } from '../../../../shared/multiplayer/peer'
import { cleanName } from '../../../../shared/multiplayer/name'
import { store } from '../../../../shared/ui/store'
import { playerName } from '../../../../shared/ui/Launch'
import { duration } from '../../team/game'
import { lineup, Session, type Snapshot } from '../../team/session'
import type { Input } from '../../team/controls'

const invite = new URLSearchParams(location.hash.slice(1)).get('room')
const portable = location.protocol === 'file:'
export type RoomState = {
  snapshot?: Snapshot
  player: number
  network: string
  inviteUrl?: string
  creating?: boolean
  error?: boolean
  open: boolean
  camera: string
  followed: number
}
export function displayName(snapshot: Snapshot, owner: number | null) {
  return owner === null
    ? 'AI'
    : cleanName(snapshot.players?.[owner]) || (owner === 0 ? 'Host' : 'P' + owner)
}
export const owned = (state: RoomState, role: number) =>
  state.snapshot?.owners.findIndex((v, i) => v === state.player && i % 2 === role) ?? -1

// All roster changes enter through Session.receive, including the host's own.
// This adapter manages connectivity and the local view, never match physics.
export class Room {
  readonly host = invite === null
  readonly canInvite = this.host && !portable
  private session = this.host ? new Session() : undefined
  private table?: Table
  private lastInput = 0
  private lastSync = 0
  lastFrame = 0
  private name = playerName()
  readonly state = store<RoomState>({
    player: this.host ? 0 : -1,
    open: true,
    camera: 'field',
    followed: 1,
    network: this.host
      ? portable
        ? 'Offline practice · Invites require the hosted site'
        : 'Local practice · Ready to host'
      : 'Joining host…',
  })
  patch = (changes: Partial<RoomState>) => this.state.publish({ ...this.state.read(), ...changes })

  start() {
    if (invite !== null) this.connect(invite)
    else this.send({ name: this.name })
  }
  rename = (name: string) => {
    this.name = name
    this.send({ name })
  }
  send(data: Input | { name: string } | { seat: number } | { spectate: true }) {
    if (!this.session) this.table?.send(0, data)
    else if (this.session.receive(0, data, performance.now()) !== undefined) this.sync()
  }
  toggle = () => {
    const s = this.session
    if (!s) return
    if (s.game.time >= duration) s.reset()
    s.running = !s.running
    this.sync()
  }
  reset = () => {
    this.session?.reset()
    this.sync()
    this.patch({ open: true })
  }
  tick(now: number, elapsed: number, input: Input) {
    if (this.session) {
      const running = this.session.running
      this.session.receive(0, input, now)
      this.session.advance(now, elapsed)
      if (running !== this.session.running || now - this.lastSync > (running ? 40 : 500)) {
        this.lastSync = now
        this.sync()
      }
    } else {
      const state = this.state.read()
      if (
        state.player >= 0 &&
        now - this.lastInput > 24 &&
        state.snapshot?.owners.includes(state.player)
      ) {
        this.lastInput = now
        this.send(input)
      }
    }
  }
  private sync() {
    if (!this.session) return
    const snapshot = this.session.snapshot()
    this.accept(snapshot)
    this.table?.broadcast(snapshot)
  }
  private accept(snapshot: Snapshot) {
    const prior = this.state.read()
    const next = { ...prior, snapshot }
    const seats = (state: RoomState) => [owned(state, 0), owned(state, 1)].filter((n) => n >= 0)
    const before = seats(prior),
      after = seats(next)
    const joined = after.find((n) => !before.includes(n))
    const watched = (n: number) => n >> 1 === prior.followed
    const follow = joined ?? (before.some(watched) && !after.some(watched) ? after[0] : undefined)
    if (follow !== undefined) {
      next.followed = follow >> 1
      next.camera = 'station'
    }
    if (snapshot.running && !prior.snapshot?.running) next.open = false
    if (!snapshot.running && snapshot.frame.time === 0 && prior.snapshot?.frame.time)
      next.open = true
    this.lastFrame = performance.now()
    this.state.publish(next)
  }
  createInvite = () => this.connect(roomName())
  private connect(room: string) {
    const fail = (network: string) => this.patch({ network, error: true, creating: false })
    if (!validRoom(room)) return fail('Invalid invite. Ask the host for a new link.')
    this.table?.close()
    this.patch({
      creating: true,
      error: false,
      network: this.host ? 'Creating invite…' : 'Joining host…',
    })
    let ready = false
    const peers = new Set<number>()
    const announce = () =>
      this.patch({
        network:
          'Hosting · ' +
          peers.size +
          ' remote ' +
          (peers.size === 1 ? 'player' : 'players') +
          ' · Keep this tab open',
        error: false,
        creating: false,
      })
    try {
      const table = (this.table = new Table(
        room,
        {
          connected: (id) => {
            ready = true
            if (!this.host) return
            if (id === 0) {
              const url = new URL(location.href)
              url.hash = 'room=' + room
              this.patch({ inviteUrl: url.href })
            } else {
              peers.add(id)
              this.table?.send(id, { you: id })
              this.sync()
            }
            announce()
          },
          received: (id, data) => {
            if (!data || typeof data !== 'object') return
            if (this.session) {
              if (this.session.receive(id, data, performance.now()) !== undefined) this.sync()
            } else if ('you' in data && typeof data.you === 'number' && data.you > 0) {
              this.patch({
                player: data.you,
                network: 'Connected · Player ' + data.you,
                creating: false,
                error: false,
              })
              this.send({ name: this.name })
            } else if ('frame' in data && 'owners' in data) {
              const incoming = data as Snapshot
              if (
                !Array.isArray(incoming.owners) ||
                incoming.owners.length !== 12 ||
                !Array.isArray(incoming.frame?.robots) ||
                incoming.frame.robots.length !== 6
              )
                return
              incoming.teams = lineup(incoming.owners, incoming.teams)
              this.accept(incoming)
            }
          },
          left: (id) => {
            if (this.session) {
              this.session.disconnect(id)
              peers.delete(id)
              announce()
              this.sync()
            } else {
              this.patch({ player: -1, snapshot: undefined, open: true })
              fail('Disconnected. Reconnect to reclaim a seat.')
            }
          },
          status: fail,
        },
        this.host,
      ))
      setTimeout(() => {
        if (!ready && this.table === table) {
          table.close()
          fail('Connection timed out. Check your network and try again.')
        }
      }, 18000)
    } catch {
      fail('WebRTC is unavailable in this browser.')
    }
  }
}
