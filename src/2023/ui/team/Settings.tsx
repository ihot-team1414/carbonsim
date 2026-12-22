import { PadMonitor } from './PadMonitor'
import { useSyncExternalStore, useState, useEffect } from 'react'
import { RangeControl } from '../../../../shared/ui/RangeControl'
import {
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Label,
  Input,
  Select,
  NativeSelect,
  NativeSelectOption,
} from '../../../../shared/ui/components'
import { controllers, assign, automaticPads, configure, preferences } from './controllerSettings'
import { Options, optionList } from '../../../../shared/ui/Options'
import { ArrowLeft, Cone, Cube } from '../../../../shared/ui/icons'
export const rumbleOptions = optionList()

export function Settings({ back, open }: { back: () => void; open: boolean }) {
  const [tab, setTab] = useState('pads')
  useEffect(() => {
    if (!open) setTab('pads')
  }, [open])
  const {
    choices: pads,
    assigned,
    combined,
    preferred,
  } = useSyncExternalStore(controllers.subscribe, controllers.read)
  const setup = useSyncExternalStore(preferences.subscribe, preferences.read)
  const left = setup.translation === 'left'
  return (
    <>
      <Button id="backToSeats" onClick={back}>
        <ArrowLeft /> Back to seats
      </Button>
      <div>
        <h1>Controls &amp; audio</h1>
        {open &&
          tab === 'pads' &&
          pads.map(([value]) => {
            const index = Number(value)
            const role = ['Driver', 'Operator'].filter((_, i) => assigned[i] === index).join(' + ')
            return <PadMonitor key={index} index={index} role={role || 'Unassigned'} left={left} />
          })}
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Control settings">
          <TabsTrigger value="pads">Controllers</TabsTrigger>
          <TabsTrigger value="bindings">Bindings</TabsTrigger>
          <TabsTrigger value="audio">Audio</TabsTrigger>
        </TabsList>
        <TabsContent forceMount value="pads">
          <div className="crewTitle">
            <h2>{pads.length ? 'Assign controllers' : 'Connect a controller'}</h2>
          </div>
          <p id="padHelp" hidden={pads.length > 0}>
            Connect an Xbox or PS5 controller by USB or Bluetooth. Press any button here to detect
            it.
          </p>
          {!pads.length && (
            <details>
              <summary>Pairing instructions</summary>
              <p>
                Plug in a USB data cable, or pair in Bluetooth settings. On Xbox, hold Pair until
                the logo flashes. On PS5, hold Create and PS together until the light flashes.
                Return here and press a button on each controller.
              </p>
            </details>
          )}
          {preferred?.map(
            (pad, i) =>
              pad &&
              assigned[i] < 0 && (
                <p key={i} role="status">
                  {i ? 'Operator' : 'Driver'} waiting for {pad.id}. Keyboard active.
                </p>
              ),
          )}
          {preferred && <Button onClick={automaticPads}>Use automatic assignment</Button>}
          <div hidden={!pads.length}>
            {combined && (
              <p>
                One pad controls both seats. LT places, D-pad up stows and D-pad right balances.
              </p>
            )}
            <div id="padPicks" className="padRow">
              {['Driver', 'Operator'].map((role, i) => (
                <Label key={role}>
                  {role}
                  <Select
                    id={i ? 'operatorPad' : 'driverPad'}
                    label={role + ' controller'}
                    choices={[['-1', 'Keyboard'], ...pads]}
                    value={String(assigned[i])}
                    onValueChange={(value) => assign(i, Number(value))}
                  />
                </Label>
              ))}
            </div>
            <div className="padRow">
              <Label>
                Drive stick
                <Select
                  id="stickLayout"
                  label="Drive stick"
                  value={setup.translation}
                  choices={[
                    ['right', 'Right stick'],
                    ['left', 'Left stick'],
                  ]}
                  onValueChange={(v) => configure({ translation: v === 'left' ? 'left' : 'right' })}
                />
              </Label>
              <Label>
                Translation curve
                <Select
                  id="response"
                  label="Translation curve"
                  value={setup.curve}
                  choices={[
                    ['cubic', 'Cubic'],
                    ['linear', 'Linear'],
                  ]}
                  onValueChange={(v) => configure({ curve: v === 'linear' ? 'linear' : 'cubic' })}
                />
              </Label>
            </div>
            <Label className="padToggle">
              <Input
                id="invertRotation"
                type="checkbox"
                checked={!!setup.invertRotation}
                onChange={(e) => configure({ invertRotation: e.target.checked })}
              />{' '}
              Invert rotation stick
            </Label>
            <div className="rumbleOption">
              <Label>
                <Input
                  id="rumble"
                  type="checkbox"
                  checked={setup.rumble}
                  onChange={(e) => configure({ rumble: e.target.checked })}
                />{' '}
                Rumble
              </Label>
              <NativeSelect id="rumbleOutput" hidden aria-label="Rumble output">
                <NativeSelectOption value="-1">Browser</NativeSelectOption>
                <Options list={rumbleOptions} />
              </NativeSelect>
              <Button id="testRumble" disabled>
                Test
              </Button>
            </div>
            <div id="rumbleState" role="status"></div>
            <details id="usbHelp" hidden>
              <summary>Wired Xbox rumble on Mac</summary>
              <p>
                Open Carbon Xbox Rumble, choose Xbox USB for your pad, allow local network access
                and press Test.{' '}
                <a
                  href="https://github.com/ihot-team1414/carbonsim#carbon-multiplayer--2023"
                  target="_blank"
                  rel="noreferrer"
                >
                  Helper setup
                </a>
              </p>
            </details>
          </div>
        </TabsContent>
        <TabsContent forceMount value="bindings">
          <div id="bindings">
            <div className="bindingList">
              <b>Driver</b>
              <b>Gamepad</b>
              <b>Keys</b> <span>Translate</span>
              <span id="translateStick">{left ? 'Left stick' : 'Right stick'}</span>
              <span>WASD</span> <span>Rotate</span>
              <span id="rotateStick">
                {left ? 'Right stick' : 'Left stick'}
                {setup.invertRotation && ' (inverted)'}
              </span>
              <span>Q / E</span> <span>Brake & lock</span>
              <span>LB / L1</span>
              <span>Space</span> <span>Hold to align</span>
              <span>RB / R1</span>
              <span>Shift</span> <span>Zero heading</span>
              <span>Start / Options</span>
              <span>H</span>
              <span>Hold to balance</span>
              <span>{combined ? 'D-pad right' : 'X / □'}</span>
              <span>Z</span> <span>Drop piece</span>
              <span>RT / R2</span>
              <span>V</span> <b>Operator</b>
              <b>Gamepad</b>
              <b>Keys</b>
              <span>Piece mode</span>
              <span>Back / Create</span>
              <span>C</span> <span>High</span>
              <span>Y / △</span>
              <span>Y</span> <span>Mid</span>
              <span>X / □</span>
              <span>X</span>
              <span>Double shelf</span>
              <span>B / ○</span>
              <span>B</span>{' '}
              <span>
                <Cube size={15} className="bindCube" /> <span className="unseen">Cube from </span>
                Floor / <Cone size={15} className="bindCone" />{' '}
                <span className="unseen">Cone from </span>Single
              </span>
              <span>A / ✕</span>
              <span>G</span>{' '}
              <span>
                <Cone size={15} className="bindCone" /> Ground cone
              </span>
              <span>D-pad down</span>
              <span>↓</span> <span>Stow</span>
              <span>{combined ? 'D-pad up' : 'RB / R1'}</span>
              <span>R</span>
              <span>Place & retract</span>
              <span>{combined ? 'LT / L2' : 'LB / L1'}</span>
              <span>F</span>
            </div>
            <details>
              <summary>Driving notes</summary>
              <p>
                Station · track turns to follow your robot from the driver wall. Station · fixed
                keeps the same view. Cubic translation gives finer control near center. Rotation is
                always linear.
              </p>
              <p>
                Drive forward away from your alliance wall. Zero heading sets forward to the robot’s
                current heading. During the final 30 seconds, hold Balance to return and climb.
                Before then it only works at your ramp. Hold operator presets for at least 0.1 s. A
                / ✕ takes a cube from the floor or a cone from the single substation. Use D-pad down
                for a floor cone. Near the target, ease off both sticks and hold RB / R1 / Shift.
                Release to steer. Drive and turn speeds drop to 70% while the arm extends beyond the
                bumpers. With a human operator, hold Place until the piece leaves the gripper.
              </p>
            </details>
          </div>
        </TabsContent>
        <TabsContent forceMount value="audio">
          <div className="crewTitle">
            <h2>Match audio</h2>
            <span id="audioState">AI-generated coach voice</span>
          </div>
          <div className="matchAudio">
            {Object.entries({
              coach: 'Coach',
              robots: 'Robots',
              field: 'Field sounds',
            }).map(([key, label]) => (
              <div key={key}>
                <span>{label}</span>
                <RangeControl id={key + 'Volume'} label={label} min={0} max={100} percent />
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </>
  )
}
