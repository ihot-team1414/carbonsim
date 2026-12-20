import { NativeSelectOption, NativeSelectOptGroup } from '../../../shared/ui/components'
import { optionList } from '../../../shared/ui/Options'
import { isStrategy, roleName, rolesFor, strategies, strategyNames } from '../strategy'
import type { Defense } from '../types'

const drills = {
  flex: 'Rotate & deny',
  contain: 'Deny passes',
  press: 'Full pressure',
  mixed: 'Mixed',
  source: 'Source pressure',
  raid: 'Wing raids',
  off: 'Offense only',
}

export function tacticName(mode: Defense) {
  return isStrategy(mode) ? strategyNames[mode] : drills[mode]
}

export function StrategyOptions({ home = false }: { home?: boolean }) {
  return (
    <>
      <NativeSelectOptGroup label="Match strategies" id={home ? undefined : 'matchStrategies'}>
        {home ? (
          <NativeSelectOption value="adaptive">Adaptive</NativeSelectOption>
        ) : (
          <NativeSelectOption value="random">Random · fixed</NativeSelectOption>
        )}
        {strategies.map((key) => (
          <NativeSelectOption key={key} value={key}>
            {strategyNames[key]}
          </NativeSelectOption>
        ))}
      </NativeSelectOptGroup>
      <NativeSelectOptGroup label="Practice drills">
        {Object.entries(drills).map(([key, label]) => (
          <NativeSelectOption key={key} value={key}>
            {label}
          </NativeSelectOption>
        ))}
      </NativeSelectOptGroup>
    </>
  )
}

export const lineup = optionList()
export const subjects = optionList()
export function showRoles(mode: Defense) {
  lineup.replace(rolesFor(mode).map((job) => ({ value: job, label: roleName(mode, job) })))
}
