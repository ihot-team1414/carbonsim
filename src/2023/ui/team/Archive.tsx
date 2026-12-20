import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  CirclePlay,
  Link,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  Input,
  NativeSelect,
  NativeSelectOption,
  Slider,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../../shared/ui/components'
import { duration, names } from '../../team/game'
import type { Result, Stint } from '../../team/recording'
import { listMatches, online, replayLink } from './matchStore'
import type { Review, Room, RoomState } from './room'
import { Driving } from './Driving'
import './archive.css'

function timestamp(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function Share({ id }: { id: string }) {
  const [label, setLabel] = useState('Copy link')
  if (!online) return null
  return (
    <Button
      onClick={async () => {
        const link = replayLink(id)
        try {
          await navigator.clipboard.writeText(link)
          setLabel('Copied')
          setTimeout(() => setLabel('Copy link'), 1800)
        } catch {
          window.prompt('Copy replay link', link)
        }
      }}
    >
      <Link size={15} />
      {label}
    </Button>
  )
}

export function ResultActions({ room, state }: { room: Room; state: RoomState }) {
  const { saved, snapshot, loadingReplay, replayError } = state
  const retry = saved === 'Upload pending' || saved === 'Save failed'
  const id = snapshot?.matchId
  return (
    <>
      <div className="reviewActions">
        {saved && (
          <span role="status">
            {saved}
            {retry && <Button onClick={room.publish}>Retry</Button>}
          </span>
        )}
        {id && (room.host || online) && (
          <Button id="watchMatch" disabled={loadingReplay} onClick={() => room.watch(id)}>
            <CirclePlay />
            {loadingReplay ? 'Loading…' : 'Watch replay'}
          </Button>
        )}
        {id && saved === 'Published' && <Share id={id} />}
        <Button onClick={() => room.browse(true)}>Match archive</Button>
      </div>
      {replayError && <p role="alert">{replayError}</p>}
    </>
  )
}

function PlayerTable({
  stints,
  onWatch,
}: {
  stints: Stint[]
  onWatch: (index: number, time: number) => void
}) {
  if (!stints.length) return <p>AI practice · No human seats occupied</p>
  return (
    <>
      <div className="statScroll">
        <Table>
          <TableHeader>
            <TableRow>
              {['Player', 'Seat', 'Time', 'Pieces', 'Points', 'Distance', 'Peak speed'].map(
                (label) => (
                  <TableHead key={label}>{label}</TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {stints.map((s, i) => (
              <TableRow key={i}>
                <TableCell>
                  <Button onClick={() => onWatch(s.seat >> 1, s.start)} title="Follow this player">
                    <Play size={12} />
                    {s.person.name}
                  </Button>
                </TableCell>
                <TableCell className={s.seat < 6 ? 'blue' : 'red'}>
                  {s.team} · {s.seat % 2 ? 'Operator' : 'Driver'}
                </TableCell>
                <TableCell>
                  {timestamp(s.start)}–{timestamp(s.end)}
                </TableCell>
                <TableCell>{s.pieces}</TableCell>
                <TableCell>{s.points}</TableCell>
                <TableCell>{s.meters.toFixed(1)} m</TableCell>
                <TableCell>{s.peak.toFixed(2)} m/s</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p>
        Choose a player to follow their robot. Both seats share placements and link points at
        release. Distance and speed describe the robot. Station points count toward the alliance
        only.
      </p>
    </>
  )
}

function MatchRow({ room, game, pending }: { room: Room; game: Result; pending: boolean }) {
  const names = [...new Set(game.stints.map((s) => s.person.name))]
  return (
    <Card className="archiveRow">
      <details>
        <summary>
          <strong>
            <span className="blue">{game.scores[0]}</span> –{' '}
            <span className="red">{game.scores[1]}</span>
          </strong>
          <span>{names.join(', ') || 'AI practice'}</span>
          <time>
            {new Date(game.started).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </time>
          <ChevronDown size={16} />
        </summary>
        <PlayerTable stints={game.stints} onWatch={(i, t) => room.watch(game.id, i, t)} />
        {pending ? <p>Upload pending · Saved on this device</p> : <Share id={game.id} />}
      </details>
      <Button aria-label="Play match" onClick={() => room.watch(game.id)}>
        <CirclePlay />
        Replay
      </Button>
    </Card>
  )
}

export function Archive({ room, state }: { room: Room; state: RoomState }) {
  const [pending, setPending] = useState<string[]>([])
  const [games, setGames] = useState<Result[]>([])
  const [cursor, setCursor] = useState<string>()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading')
  async function load(next?: string) {
    setStatus('loading')
    try {
      const page = await listMatches(next)
      if (!next) setPending(page.pending ?? [])
      setGames((previous) =>
        next
          ? [...previous, ...page.games.filter((g) => !previous.some((row) => row.id === g.id))]
          : page.games,
      )
      setCursor(page.cursor)
      setStatus('ready')
    } catch {
      setStatus('error')
    }
  }
  useEffect(() => {
    void load()
  }, [])
  const visible = games.filter(
    (game) =>
      !search.trim() ||
      game.stints.some((s) => s.person.name.toLowerCase().includes(search.trim().toLowerCase())),
  )
  return (
    <div className="locker">
      <section id="archive" aria-label="Match archive">
        <div className="crewTitle">
          <Button onClick={() => room.browse(false)}>
            <ArrowLeft />
            Back
          </Button>
          <Badge variant="secondary">
            {online ? 'Public · Host recordings' : 'On this device'}
          </Badge>
        </div>
        <div className="crewTitle">
          <h1>Match archive</h1>
          <div className="playerSearch">
            <Search size={16} />
            <Input
              aria-label="Filter by username"
              placeholder="Filter by username"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <p>
          Open a score to inspect each crew.{' '}
          {online ? 'Names are chosen by players and scores come from the host.' : ''}
        </p>
        {state.loadingReplay && <p role="status">Opening replay…</p>}
        {state.replayError && <p role="alert">{state.replayError}</p>}
        {visible.map((game) => (
          <MatchRow key={game.id} room={room} game={game} pending={pending.includes(game.id)} />
        ))}
        {status === 'loading' ? (
          <p role="status">Loading matches…</p>
        ) : status === 'error' ? (
          <Button onClick={() => load(cursor)}>Archive unavailable · Retry</Button>
        ) : (
          <>
            {!visible.length && (
              <Card className="emptyLog">
                {games.length
                  ? 'No matching players in the loaded matches.'
                  : 'Completed multiplayer games will appear here.'}
              </Card>
            )}
            {cursor && <Button onClick={() => load(cursor)}>Load older matches</Button>}
          </>
        )}
      </section>
    </div>
  )
}

function ReviewStats({ room, review, followed }: { room: Room; review: Review; followed: number }) {
  function follow(i: number, t: number) {
    room.patch({ followed: i, camera: 'follow' })
    room.playback({ time: t, playing: false })
  }
  return (
    <Tabs defaultValue="players">
      <TabsList aria-label="Match analysis">
        <TabsTrigger value="players">Players</TabsTrigger>
        <TabsTrigger value="driving">Driving</TabsTrigger>
        <TabsTrigger value="scores">Scoring plays</TabsTrigger>
      </TabsList>
      <TabsContent value="players">
        <PlayerTable stints={review.result.stints} onWatch={follow} />
      </TabsContent>
      <TabsContent value="driving">
        <Driving review={review} index={followed} />
      </TabsContent>
      <TabsContent value="scores" className="plays">
        {review.tape.plays.map((p, i) => (
          <Button key={i} onClick={() => follow(p.robot, Math.max(0, p.release - 2))}>
            {timestamp(p.time)} <b className={p.robot < 3 ? 'blue' : 'red'}>{names[p.robot]}</b>{' '}
            {p.piece} +{p.points}
          </Button>
        ))}
        {!review.tape.plays.length && <p>No placements</p>}
      </TabsContent>
    </Tabs>
  )
}

export function ReplayBar({
  room,
  review,
  followed,
  share,
}: {
  room: Room
  review: Review
  followed: number
  share: boolean
}) {
  const [stats, setStats] = useState(false)
  const { time, rate, playing, tape } = review
  const seek = (time: number) => room.playback({ time, playing: false })
  return (
    <section id="replayBar" aria-label="Replay controls">
      {stats && <ReviewStats room={room} review={review} followed={followed} />}
      <div className="matchScrub">
        <Slider
          aria-label="Match time"
          aria-valuetext={time.toFixed(1) + ' seconds'}
          min={0}
          max={duration}
          step={1 / 15}
          value={[time]}
          onValueChange={(v) => seek(v[0])}
        />
        {tape.plays.map((p, i) => (
          <i
            key={i}
            className={p.robot < 3 ? 'blue' : 'red'}
            style={{ left: (p.time / duration) * 100 + '%' }}
          />
        ))}
      </div>
      <div className="reviewTransport">
        <Button aria-label="Back five seconds" onClick={() => seek(time - 5)}>
          <RotateCcw />
        </Button>
        <Button
          aria-label={playing ? 'Pause replay' : 'Play replay'}
          onClick={() => room.playback({ playing: !playing })}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <Button aria-label="Forward five seconds" onClick={() => seek(time + 5)}>
          <RotateCw />
        </Button>
        <output>
          {timestamp(time)} <span>/ 2:15</span>
        </output>
        <NativeSelect
          aria-label="Replay speed"
          value={rate}
          onChange={(e) => room.playback({ rate: +e.target.value })}
        >
          {[0.25, 0.5, 1, 2, 4].map((r) => (
            <NativeSelectOption key={r} value={r}>
              {r}×
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button aria-expanded={stats} onClick={() => setStats(!stats)}>
          Stats
        </Button>
        {share && <Share id={tape.id} />}
        <Button onClick={room.closeReplay} aria-label="Exit replay">
          <X />
          <span>Exit replay</span>
        </Button>
      </div>
    </section>
  )
}
