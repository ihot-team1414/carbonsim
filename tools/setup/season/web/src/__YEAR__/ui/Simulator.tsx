// Page structure only. runtime.ts finds these elements by id and fills them in.
import { Button, Input, Kbd, Label } from '../../../shared/ui/components'
import { Restart } from '../../../shared/ui/icons'
import { PlaybackIcon } from '../../../shared/ui/Playback'
import { Scoreboard } from '../../../shared/ui/Scoreboard'
import { Rate, Tools } from '../../../shared/ui/Tools'
import { field } from '../field'

const options = [
  ['manual', 'Drive 1414 yourself'],
  ['red', 'Play on red'],
  ['traffic', 'Other robots'],
]
const keys = [
  ['Drive', 'W A S D · stick'],
  ['Turn', 'Q E · other stick'],
  ['Release the piece', 'X · RT'],
  ['Brake', 'LB'],
  ['Play, restart, camera', 'Space R 6'],
]

export function Simulator() {
  return (
    <>
      <header>
        <a href="../" className="team-mark">
          {field.name}
        </a>
        <Scoreboard alliance />
        <Tools
          season={<a href="../">Other seasons</a>}
          director={
            // The shared camera menu writes here when a station is pinned.
            <select id="follow" hidden>
              <option value="free" />
            </select>
          }
        >
          {options.map(([id, label]) => (
            <Label key={id}>
              {label} <Input type="checkbox" id={id} />
            </Label>
          ))}
          {keys.map(([label, key]) => (
            <div className="row" key={label}>
              {label} <Kbd>{key}</Kbd>
            </div>
          ))}
        </Tools>
      </header>
      <main>
        <div className="stage">
          <div id="scene" aria-label={field.name + ' field'}>
            <div id="loading" role="status">
              Loading the field…
            </div>
          </div>
        </div>
        <div className="transport floating" role="group" aria-label="Playback">
          <Button id="play" aria-label="Play or pause" title="Play or pause (Space)">
            <PlaybackIcon />
          </Button>
          <div id="status">
            <b id="action"></b>
            <span id="detail"></span>
          </div>
          <Button id="reset" aria-label="Restart match" title="Restart match (R)">
            <Restart />
          </Button>
          <Rate />
        </div>
      </main>
    </>
  )
}
