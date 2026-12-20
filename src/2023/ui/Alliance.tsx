import { NativeSelectOption } from '../../../shared/ui/components'
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { optionList } from '../../../shared/ui/Options'
import { store } from '../../../shared/ui/store'
import { columnGroups } from '../renderer/replayView'
import { type Placement, type Match, sameAgreement } from '../match'
import type { AllyState } from '../alliance'
import { matchLabel, type Traffic } from '../traffic'
import { zebraMatches } from '../zebra'
import { nodeTitle } from './ScoringGrid'

export const replacements = optionList()
export const tracking = optionList()
export function Recordings() {
  return zebraMatches.map((m) => (
    <NativeSelectOption key={m.match} value={m.match}>
      {matchLabel(m)}
    </NativeSelectOption>
  ))
}

const agreement = store<Match['agreement']>(undefined)
export function showOwners(next: Match['agreement']) {
  if (sameAgreement(agreement.read(), next)) return
  // The scene projects these labels onto their physical columns in this frame.
  flushSync(() => agreement.publish(next?.slice()))
}
export function ColumnOwners({ projected = false }: { projected?: boolean }) {
  const owners = useSyncExternalStore(agreement.subscribe, agreement.read)
  const labels = columnGroups(owners ?? []).map(({ team, start, span }) => {
    const range =
      span === 1 ? 'column ' + (start + 1) : 'columns ' + (start + 1) + '–' + (start + span)
    const title = 'Team ' + team + ' · ' + range
    return (
      <b
        key={start}
        data-owner={team}
        data-start={start}
        data-span={span}
        style={{ gridColumn: 'span ' + span }}
        title={title}
        aria-label={title}
      >
        {team}
      </b>
    )
  })
  if (projected)
    return (
      <div id="gridOwners" aria-hidden="true" hidden>
        {labels}
      </div>
    )
  return (
    <div id="columnOwners" role="group" aria-label="Pre-match column assignments" hidden={!owners}>
      {owners && <span>Plan</span>}
      {labels}
    </div>
  )
}

export const pickups = {
  chute: 'Chute',
  'shelf-left': 'Inner shelf',
  'shelf-right': 'Outer shelf',
  field: 'Field',
}
type Partner = { team: number; count: number; last?: string; action?: string }
const partners = store<Partner[]>([])
export function showPartners(field: Traffic) {
  partners.publish((field.roster?.partners ?? []).map(({ team }) => ({ team, count: 0 })))
}
export function showTeammateTotals(placements: Placement[]) {
  const current = partners.read()
  if (!current.length) return
  const next = current.map((p) => {
    const placed = placements.filter((c) => c.teammate?.team === p.team)
    const last = placed.at(-1)
    const label = last?.teammate && pickups[last.teammate.source] + ' → ' + nodeTitle(last)
    return { ...p, count: placed.length, last: label }
  })
  if (next.some((p, i) => p.count !== current[i].count || p.last !== current[i].last))
    partners.publish(next)
}
export function updateTeammates(states?: AllyState[]) {
  const current = partners.read()
  for (const [i, partner] of current.entries()) {
    const possession = states?.find((robot) => robot.team === partner.team)?.pickup
    const action = possession
      ? pickups[possession.source] + (possession.piece ? ' · ' + possession.piece : ' · carrying')
      : undefined
    if (partner.action !== action) {
      const next = partners.read().slice()
      next[i] = { ...partner, action }
      partners.publish(next)
    }
  }
}
export function Partners() {
  const rows = useSyncExternalStore(partners.subscribe, partners.read)
  return (
    <div id="teammates" hidden={!rows.length}>
      <span title="Estimated from each teammate’s stops in the Zebra replay">Inferred</span>
      <div id="teamPlays" role="group" aria-label="Inferred teammate pickups and placements">
        {rows.map(({ team, count, last, action }) => (
          <div key={team} data-team={team}>
            <b>{team}</b>
            <span>{action ?? last ?? 'No pickup seen'}</span>
            <small title={count + (count === 1 ? ' piece' : ' pieces') + ' on this grid'}>
              {count}
            </small>
          </div>
        ))}
      </div>
    </div>
  )
}
