import type { CSSProperties } from 'react'
import {
  AMPS,
  LENGTH,
  NOTE_RADIUS,
  sides,
  SOURCES,
  SPEAKERS,
  STAGES,
  WIDTH,
  WING_X,
  X,
  type XZ,
} from '../field'
import type { Frame } from '../replay'
import { tacticName } from './MatchOptions'

const colors = { blue: '#55aaff', red: '#ff7888' }
const points = (path: readonly XZ[]) => path.map((p) => `${p.x},${p.z}`).join(' ')
const { blue, red } = SOURCES
const boundary = points([{ x: 0, z: 0 }, { x: LENGTH, z: 0 }, blue.a, blue.b, red.b, red.a])

// Use the same recorded frame for the field, possession and calls, even during a seek.
export function FieldDiagram({ frame }: { frame: Frame }) {
  const teams = frame.away ? [frame.home, frame.away] : [frame.home]
  return (
    <div className="guideSnapshot">
      <div className="guidePitch">
        <svg
          id="guideField"
          role="img"
          aria-label="Field positions at this instant"
          viewBox={`-.35 -.35 ${LENGTH + 0.7} ${WIDTH + 0.7}`}
        >
          <polygon points={boundary} fill="#1e272e" stroke="#66757e" strokeWidth=".056" />
          <path
            d={`M${LENGTH / 2} 0V${WIDTH}`}
            stroke="#95a2ab"
            strokeDasharray=".2 .15"
            strokeWidth=".04"
          />
          {sides.map((side) => {
            const { posts, zone } = STAGES[side]
            return (
              <g key={side} stroke={colors[side]}>
                <path d={`M${X(side, WING_X)} 0V${WIDTH}`} opacity=".65" strokeWidth=".05" />
                <path
                  d={`M${AMPS[side].x - 0.55} .07h1.1 M${X(side, 0.09)} ${SPEAKERS[side].z - 0.75}v1.5`}
                  strokeWidth=".16"
                />
                <polygon
                  points={points(zone)}
                  fill={colors[side]}
                  fillOpacity=".10"
                  strokeWidth=".043"
                />
                <path
                  d={'M' + points([...posts, posts[0]])}
                  strokeWidth=".06"
                  stroke="#829198"
                  fill="none"
                />
                {posts.map((p, i) => (
                  <circle key={i} cx={p.x} cy={p.z} r=".16" fill="#89949b" stroke="none" />
                ))}
              </g>
            )
          })}
          <polyline
            points={points(frame.path)}
            stroke="#60dfbe"
            strokeWidth=".115"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          {frame.notes
            .filter((n) => n.state === 'floor' || n.state === 'flight')
            .map((n) => (
              <circle
                key={n.id}
                cx={n.x}
                cy={n.z}
                r={NOTE_RADIUS}
                stroke="#ffa04c"
                strokeWidth=".105"
                fill="none"
              />
            ))}
          {teams.map((team) =>
            team.players.map(({ body, held }, i) => {
              const name = team.names[i],
                color = colors[team.match.side]
              return (
                <g key={name} transform={`translate(${body.x} ${body.z})`}>
                  <g transform={`rotate(${(body.yaw * 180) / Math.PI})`}>
                    <rect
                      x="-.49"
                      y="-.49"
                      width=".98"
                      height=".98"
                      rx=".14"
                      fill={color}
                      stroke={name === '1414' ? 'white' : '#0c1114'}
                      strokeWidth=".08"
                    />
                    <path d="M.54 .17L.77 0 .54 -.17Z" fill={color} />
                  </g>
                  <text
                    textAnchor="middle"
                    transform="scale(.01)"
                    y="14"
                    fontSize={name === '1414' ? 35 : 44}
                    fontWeight="800"
                    fill="#071220"
                  >
                    {name}
                  </text>
                  {held && (
                    <circle
                      cx=".42"
                      cy="-.43"
                      r=".155"
                      fill="#101619"
                      stroke="#ffa04c"
                      strokeWidth=".1"
                    />
                  )}
                </g>
              )
            }),
          )}
        </svg>
        <div className="guideKey">
          <span>1414</span>
          <span>Note</span>
          <span hidden={frame.path.length < 2}>Planned route</span>
        </div>
      </div>
      <div className="guideRoster">
        {teams.map((team) => (
          <div key={team.match.side} style={{ '--team': colors[team.match.side] } as CSSProperties}>
            <h2>
              {frame.traffic ? tacticName(team.tactic) : 'Solo practice'} · {team.match.score}
            </h2>
            {team.players.map((_, i) => (
              <div key={team.names[i]}>
                <b>{team.names[i]}</b>
                {team.names[i] === '1414' ? frame.action : team.actions[i]}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
