import { Table } from '../../../../shared/multiplayer/peer'
import { inviteFor, roomName, validRoom } from '../../../../shared/multiplayer/invite'
import {
  Recorder,
  playerLabel,
  snapshotAt,
  summarize,
  type Tape,
  type Result,
} from '../../team/recording'
import { loadMatch, retryPending, saveMatch, type SaveState } from './matchStore'
import { store } from '../../../../shared/ui/store'
import { playerName } from '../../../../shared/ui/Launch'
import { duration } from '../../team/game'
import { lineup, Session, type Snapshot } from '../../team/session'
import type { Input } from '../../team/controls'

const invite = new URLSearchParams(location.hash.slice(1)).get('room')
const relay =
  location.protocol === 'https:' &&
  (location.hostname === 'carbon.ihot1414.com' || import.meta.env.GAME_RELAY === true)
const portable = location.protocol === 'file:'
export type Review = {
  tape: Tape
  result: Result
  time: number
  rate: number
  playing: boolean
}
export type RoomState = {
  archive?: boolean
  review?: Review
  loadingReplay?: boolean
  replayError?: string
  saved?: SaveState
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
  return owner === null ? 'AI' : playerLabel(snapshot, owner)
}
export const owned = (state: RoomState, role: number) =>
  state.snapshot?.owners.findIndex((v, i) => v === state.player && i % 2 === role) ?? -1

// A replay projects onto the same HUD and scene without replacing the live
// network snapshot, permissions, or the host's simulation clock.
export function displayState(state: RoomState): RoomState {
  const review = state.review
  return review
    ? { ...state, player: -1, open: false, snapshot: snapshotAt(review.tape, review.time) }
    : state
}

// All roster changes enter through Session.receive, including the host's own.
// This adapter manages connectivity and the local view, never match physics.
export class Room {
  readonly host = invite === null
  readonly canInvite = this.host && !portable
  private session = this.host ? new Session() : undefined
  private table?: Table
  private recorder?: Recorder
  private finished?: Tape
  private loadVersion = 0
  private liveView?: Pick<RoomState, 'camera' | 'followed'>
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
    else {
      this.send({ name: this.name })
      void retryPending()
      window.addEventListener('online', retryPending)
      const query = new URLSearchParams(location.search)
      const replay = query.get('replay')
      if (query.has('archive') || replay) this.browse(true)
      if (replay) void this.watch(replay)
    }
  }
  rename = (name: string) => {
    this.name = name
    this.send({ name })
  }
  send(data: Input | { name: string } | { seat: number } | { spectate: true }) {
    if (!this.session) this.table?.send(0, data)
    else if (this.session.receive(0, data, performance.now()) !== undefined) this.sync()
  }
  browse = (archive: boolean) => {
    const time = this.state.read().snapshot?.frame.time
    if (archive && time && time < duration) return
    ++this.loadVersion
    this.patch({ archive, loadingReplay: false, replayError: undefined })
    if (this.host && !portable)
      history.replaceState(null, '', archive ? '?mode=team&archive=1' : '?mode=team')
  }
  watch = async (id: string, followed?: number, time = 0) => {
    const load = ++this.loadVersion
    this.patch({ loadingReplay: true, replayError: undefined })
    try {
      const tape = this.finished?.id === id ? this.finished : await loadMatch(id)
      if (load !== this.loadVersion) return
      const state = this.state.read()
      const result = summarize(tape)
      this.liveView = { camera: state.camera, followed: state.followed }
      if (this.host && !portable) history.replaceState(null, '', '?mode=team&replay=' + tape.id)
      this.patch({
        loadingReplay: false,
        review: { tape, result, time, rate: 1, playing: false },
        camera: followed === undefined ? 'field' : 'follow',
        followed: followed ?? (result.stints[0]?.seat ?? 2) >> 1,
      })
    } catch {
      if (load === this.loadVersion)
        this.patch({
          loadingReplay: false,
          replayError:
            'Replay unavailable. If the match just ended, wait for the host to finish saving and try again.',
        })
    }
  }
  closeReplay = () => {
    if (this.host && !portable)
      history.replaceState(
        null,
        '',
        this.state.read().archive ? '?mode=team&archive=1' : '?mode=team',
      )
    ++this.loadVersion
    this.patch({
      ...this.liveView,
      review: undefined,
      loadingReplay: false,
      replayError: undefined,
    })
    this.liveView = undefined
  }
  playback = (changes: Partial<Pick<Review, 'playing' | 'time' | 'rate'>>) => {
    const { review } = this.state.read()
    if (!review) return
    const next = { ...review, ...changes }
    if (changes.playing && next.time >= duration) next.time = 0
    next.time = Math.max(0, Math.min(next.time, duration))
    if (next.time === duration) next.playing = false
    this.patch({ review: next })
  }
  publish = async () => {
    const tape = this.finished
    if (!tape) return
    this.patch({ saved: 'Saving' })
    const saved = await saveMatch(tape)
    if (this.finished === tape) this.patch({ saved })
  }
  private clear() {
    ++this.loadVersion
    this.recorder = undefined
    this.finished = undefined
    this.session?.reset()
    this.patch({
      saved: undefined,
      archive: false,
      review: undefined,
      replayError: undefined,
      loadingReplay: false,
    })
  }
  toggle = () => {
    const s = this.session
    if (!s) return
    if (s.game.time >= duration) this.clear()
    s.running = !s.running
    this.sync()
  }
  reset = () => {
    this.clear()
    this.sync()
    this.patch({ open: true })
  }
  tick(now: number, elapsed: number, input: Input) {
    const { review } = this.state.read()
    if (review) {
      if (review.playing)
        this.playback({ time: review.time + Math.min(0.25, elapsed) * review.rate })
      return
    }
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
    if (snapshot.running && !this.recorder) {
      this.recorder = new Recorder(snapshot)
      this.session.record = this.recorder.capture
    }
    this.recorder?.roster(snapshot)
    if (this.recorder && snapshot.frame.time >= duration) {
      this.finished = this.recorder.finish(snapshot.frame, this.session.game.plays)
      this.session.record = undefined
      this.recorder = undefined
      void this.publish()
    }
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
    if (snapshot.running && !prior.snapshot?.running) {
      ++this.loadVersion
      Object.assign(next, this.liveView, {
        open: false,
        archive: false,
        review: undefined,
        loadingReplay: false,
        replayError: undefined,
      })
      this.liveView = undefined
    }
    if (!snapshot.running && snapshot.frame.time === 0 && prior.snapshot?.frame.time)
      next.open = true
    this.lastFrame = performance.now()
    this.state.publish(next)
  }
  createInvite = async () => {
    if (!this.host || this.state.read().creating) return
    const secret = roomName()
    this.connect(relay ? await inviteFor(secret) : roomName(), relay ? secret : undefined)
  }
  private connect(room: string, secret?: string) {
    const fail = (network: string) => this.patch({ network, error: true, creating: false })
    if (!validRoom(room)) return fail('Invalid invite. Ask the host for a new link.')
    this.table?.close()
    this.patch({
      creating: true,
      error: false,
      network: this.host ? 'Creating invite…' : 'Joining host…',
    })
    let player = -1
    let reclaim: number[] = []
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
      this.table = new Table(
        room,
        {
          connected: (id) => {
            if (!this.host) {
              player = -1
              return
            }
            if (id === 0) {
              const url = new URL(location.href)
              url.search = '?mode=team'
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
              player = data.you
              this.send({ name: this.name })
            } else if (player > 0 && 'frame' in data && 'owners' in data) {
              const incoming = data as Snapshot
              if (
                !Array.isArray(incoming.owners) ||
                incoming.owners.length !== 12 ||
                !Array.isArray(incoming.frame?.robots) ||
                incoming.frame.robots.length !== 6
              )
                return
              incoming.teams = lineup(incoming.owners, incoming.teams)
              if (this.state.read().player !== player) {
                this.table?.confirm()
                this.patch({
                  player,
                  network:
                    (this.table?.viaRelay ? 'Connected via relay' : 'Connected') +
                    ' · Player ' +
                    player,
                  creating: false,
                  error: false,
                })
                // A fresh connection has a fresh identity. Ask the host for
                // only the seats that are still free after the interruption.
                for (const seat of reclaim) if (incoming.owners[seat] === null) this.send({ seat })
                reclaim = []
              }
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
              const state = this.state.read()
              reclaim = [owned(state, 0), owned(state, 1)].filter((seat) => seat >= 0)
              player = -1
              this.patch({
                player: -1,
                snapshot: undefined,
                open: true,
                creating: true,
                network: 'Reconnecting to host…',
              })
            }
          },
          status: (network, error) => (error ? fail(network) : this.patch({ network })),
        },
        this.host,
        relay,
        secret,
      )
    } catch {
      fail('WebRTC is unavailable in this browser.')
    }
  }
}
