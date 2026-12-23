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
import { loadPhysics } from '../../../../shared/physics/rigid'
import { store } from '../../../../shared/ui/store'
import { playerName } from '../../../../shared/ui/Launch'
import { duration, type Frame } from '../../team/game'
import { npcTeams, Session, type Snapshot } from '../../team/session'
import { shownTeams } from '../../robots/lineup'
import type { Input } from '../../team/controls'

import { ArenaClient, directory } from './arena'
import { regions } from '../../../../shared/multiplayer/regions'

const params = new URLSearchParams(location.hash.slice(1))
const invite = params.get('room')
const node = params.get('arena')
const hosted =
  location.protocol === 'https:' &&
  (location.hostname === 'carbon.ihot1414.com' || import.meta.env.GAME_ROOMS === true)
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

// The first recordings carry the numbers of a real match in their empty seats.
// Show robots that we can draw instead. Later ones name their own cast.
const withCast = (snapshot: Snapshot): Snapshot => ({
  ...snapshot,
  teams: shownTeams(snapshot, npcTeams),
})

// A replay projects onto the same HUD and scene without replacing the live
// network snapshot, permissions, or the host's simulation clock.
export function displayState(state: RoomState): RoomState {
  const { review } = state
  if (!review) return state
  const at = snapshotAt(review.tape, review.time)
  return {
    ...state,
    player: -1,
    open: false,
    snapshot: review.tape.version === 1 ? withCast(at) : at,
  }
}

// All roster changes enter through Session.receive, including the host's own.
// This adapter manages connectivity and the local view, never match physics.
export class Room {
  host = invite === null
  arena?: ArenaClient
  get canInvite() {
    return this.host && hosted
  }
  private session?: Session
  private recorder?: Recorder
  private finished?: Tape
  private loadVersion = 0
  private liveView?: Pick<RoomState, 'camera' | 'followed'>
  private lastSync = 0
  lastFrame = 0
  private name = playerName()
  readonly state = store<RoomState>({
    player: this.host ? 0 : -1,
    open: true,
    camera: 'field',
    followed: 1,
    network: this.host
      ? !hosted
        ? 'Offline practice · Invites require the hosted site'
        : 'Local practice · Ready to host'
      : 'Locating room…',
  })
  patch = (changes: Partial<RoomState>) => this.state.publish({ ...this.state.read(), ...changes })

  start() {
    void retryPending()
    window.addEventListener('online', retryPending)
    if (invite !== null && node !== null) void this.connectArena(invite, node)
    else if (invite !== null)
      this.patch({
        error: true,
        network: 'Old invite. Ask for a new link from the multiplayer lobby.',
      })
    else {
      void this.openSession()
      const query = new URLSearchParams(location.search)
      const replay = query.get('replay')
      if (query.has('archive') || replay) this.browse(true)
      if (replay) void this.watch(replay)
    }
  }
  /** A local match needs the engine. Watching a replay or joining a game does
   *  not, so the rest of the page works without it. */
  private async openSession() {
    try {
      await loadPhysics()
    } catch (error) {
      console.error(error)
      this.patch({
        error: true,
        network:
          'The physics engine did not load, so a local match cannot start. Reload the page, or update your browser.',
      })
      return
    }
    if (this.arena || !this.host) return
    this.session = new Session()
    this.send({ name: this.name })
    this.sync()
  }
  /** The local match as it is this instant. The snapshot only updates 25 times
   *  a second, which would leave a piece behind the hand that carries it. */
  live(frame: Frame): Frame {
    return this.session?.running ? { ...frame, ...this.session.game.poses() } : frame
  }
  private closeSession() {
    this.session?.dispose()
    this.session = undefined
  }
  rename = (name: string) => {
    this.name = name
    this.send({ name })
  }
  send(data: Input | { name: string } | { seat: number } | { spectate: true }) {
    if (this.arena && !this.session) {
      if ('drive' in data) this.arena.control(data, performance.now())
      else this.arena.send(data)
    } else if (this.session && this.session.receive(0, data, performance.now()) !== undefined)
      this.sync()
  }
  browse = (archive: boolean) => {
    const time = this.state.read().snapshot?.frame.time
    if (archive && time && time < duration) return
    ++this.loadVersion
    this.patch({ archive, loadingReplay: false, replayError: undefined })
    if (this.host && !portable && !this.arena)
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
      if (this.host && !portable && !this.arena)
        history.replaceState(null, '', '?mode=team&replay=' + tape.id)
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
    if (this.host && !portable && !this.arena)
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
    if (saved === 'Published') this.arena?.send({ saved: tape.id })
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
    const { creating, snapshot } = this.state.read()
    if (creating || !this.host) return
    if (this.arena) {
      this.arena.send({ command: snapshot?.running ? 'pause' : 'start' })
      return
    }
    const s = this.session
    if (!s) return
    if (s.game.time >= duration) this.clear()
    s.running = !s.running
    this.sync()
  }
  reset = () => {
    if (this.state.read().creating || !this.host) return
    if (this.arena) {
      this.arena.send({ command: 'reset' })
      this.patch({ open: true })
      return
    }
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
    if (this.arena && !this.session) {
      const { snapshot, player } = this.state.read()
      if (snapshot?.running && snapshot.owners.includes(player)) this.arena.control(input, now)
    } else if (this.session) {
      const running = this.session.running
      this.session.receive(0, input, now)
      this.session.advance(now, elapsed)
      if (running !== this.session.running || now - this.lastSync > (running ? 40 : 500)) {
        this.lastSync = now
        this.sync()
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
      this.finished = this.recorder.finish(
        snapshot.frame,
        this.session.game.plays,
        this.session.game.losses,
      )
      this.session.record = undefined
      this.recorder = undefined
      void this.publish()
    }
    this.accept(snapshot)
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
  createInvite = async (region = 'auto') => {
    const { creating, snapshot } = this.state.read()
    if (!this.canInvite || creating || this.arena) return
    if (snapshot?.running || snapshot?.frame.time) return
    const secret = roomName()
    await this.connectArena(await inviteFor(secret), null, secret, region)
  }

  private async connectArena(room: string, node: string | null, secret?: string, region = 'auto') {
    const fail = (network: string) => {
      // A failed allocation leaves local practice and its seats usable.
      if (this.session) {
        this.arena?.close()
        this.arena = undefined
      }
      this.patch({ creating: false, error: true, network, open: true })
    }
    if (!hosted || !validRoom(room)) return fail('Invalid invite. Open the link on Carbon.')
    this.patch({
      creating: true,
      error: false,
      network: secret ? 'Starting regional server…' : 'Locating room…',
    })
    try {
      const route = await directory(node === null ? { region } : { node })
      const url = new URL(location.href)
      url.search = '?mode=team'
      url.hash = new URLSearchParams({ room, arena: route.node }).toString()
      const state = this.state.read()
      const seats = [owned(state, 0), owned(state, 1)].filter((n) => n >= 0)
      this.patch({ network: 'Connecting to ' + regions[route.region][0] + '…' })
      this.arena = new ArenaClient(
        route,
        room,
        () => this.name,
        {
          status: (network, failed) => {
            if (failed) fail(network)
            else this.patch({ network, creating: true, error: false })
          },
          update: (player, { leader, snapshot, saved }) => {
            const previous = this.state.read()
            const first = !!this.session
            const promoted = this.host !== (leader === player)
            this.host = leader === player
            this.closeSession()
            if (first) history.replaceState(null, '', url.href)
            if (previous.snapshot?.matchId !== snapshot.matchId) {
              this.finished = undefined
              this.patch({ saved: undefined, replayError: undefined })
            }
            if (saved && previous.saved !== 'Published') this.patch({ saved: 'Published' })
            if (previous.creating || promoted || previous.player !== player || first) {
              this.patch({
                player,
                creating: false,
                error: false,
                inviteUrl: url.href,
                network: this.host ? 'Room captain' : 'Connected',
              })
            }
            this.accept(snapshot)
          },
          result: (tape) => {
            if (this.state.read().snapshot?.matchId !== tape.id) {
              void saveMatch(tape)
              return
            }
            this.finished = tape
            void this.publish()
          },
        },
        secret,
        seats,
      )
    } catch (error) {
      fail(
        error instanceof Error && error.name === 'Error'
          ? error.message
          : 'Could not reach the game server. Try again.',
      )
    }
  }
}
