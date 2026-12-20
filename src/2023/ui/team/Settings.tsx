import {
  Button,
  Label,
  Input,
  NativeSelect,
  NativeSelectOption,
} from '../../../../shared/ui/components'
import { Options, optionList } from '../../../../shared/ui/Options'
export const padOptions = optionList()
export const rumbleOptions = optionList()

export function Settings() {
  return (
    <>
      <div className="crewTitle">
        <h2>Match audio</h2>
        <span id="audioState">AI-generated coach voice</span>
      </div>
      <div className="padRow matchAudio">
        <Label>
          Coach
          <Input type="range" min="0" max="100" id="coachVolume" />
        </Label>
        <Label>
          Robots
          <Input type="range" min="0" max="100" id="robotsVolume" />
        </Label>
        <Label>
          Field sounds
          <Input type="range" min="0" max="100" id="fieldVolume" />
        </Label>
        <Label>
          Crowd
          <Input type="range" min="0" max="100" id="crowdVolume" />
        </Label>
      </div>
      <div className="crewTitle">
        <h2>Controllers</h2>
        <span id="padCount" role="status"></span>
      </div>
      <p id="padHelp"></p>
      <div id="padPicks" className="padRow">
        <Label>
          Driver
          <NativeSelect id="driverPad" aria-label="Driver controller">
            <NativeSelectOption value="">Keyboard</NativeSelectOption>
            <Options list={padOptions} />
          </NativeSelect>
        </Label>
        <Label>
          Operator
          <NativeSelect id="operatorPad" aria-label="Operator controller">
            <NativeSelectOption value="">Keyboard</NativeSelectOption>
            <Options list={padOptions} />
          </NativeSelect>
        </Label>
      </div>
      <div className="padRow">
        <Label>
          Drive stick
          <NativeSelect id="stickLayout">
            <NativeSelectOption value="right">Right stick</NativeSelectOption>
            <NativeSelectOption value="left">Left stick</NativeSelectOption>
          </NativeSelect>
        </Label>
        <Label>
          Translation curve
          <NativeSelect id="response">
            <NativeSelectOption value="cubic">Cubic</NativeSelectOption>
            <NativeSelectOption value="linear">Linear</NativeSelectOption>
          </NativeSelect>
        </Label>
      </div>
      <Label className="padToggle">
        <Input id="invertRotation" type="checkbox" /> Invert rotation stick
      </Label>
      <div className="rumbleOption">
        <Label>
          <Input id="rumble" type="checkbox" defaultChecked /> Rumble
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
      <p>One tap on pickup, two rising pulses on a score. Harder hits rumble more.</p>
      <details id="bindings">
        <summary>Xbox, PS5 & keyboard controls</summary>
        <p id="usbHelp" hidden>
          Wired Xbox Series on Mac? Open Carbon Xbox Rumble, choose Xbox USB for your pad, allow
          local network access and press Test.
          <a
            href="https://github.com/ihot-team1414/carbonsim#carbon-multiplayer--2023"
            target="_blank"
            rel="noreferrer"
          >
            Helper setup
          </a>
        </p>
        <p>
          Plug in a USB data cable, or pair in Bluetooth settings. On Xbox, hold Pair until the logo
          flashes. On PS5, hold Create and PS together until the light flashes. Return here and
          press a button on each controller.
        </p>
        <div className="bindingList">
          <b>Driver</b>
          <b>Gamepad</b>
          <b>Keys</b> <span>Translate</span>
          <span id="translateStick">Right stick</span>
          <span>WASD</span> <span>Rotate</span>
          <span id="rotateStick">Left stick</span>
          <span>Q / E</span> <span>Brake & lock</span>
          <span>LB / L1</span>
          <span>Space</span> <span>Hold to align</span>
          <span>RB / R1</span>
          <span>Shift</span> <span>Zero heading</span>
          <span>Start / Options</span>
          <span>H</span>
          <span>Hold to balance</span>
          <span>X / □</span>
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
          <span>B</span> <span>Cube / single</span>
          <span>A / ✕</span>
          <span>G</span> <span>Ground cone</span>
          <span>D-pad down</span>
          <span>↓</span> <span>Stow</span>
          <span>RB / R1</span>
          <span>R</span>
          <span>Place & retract</span>
          <span>LB / L1</span>
          <span>F</span>
        </div>
        <p>
          Station · track turns to follow your robot from the driver wall. Station · fixed keeps the
          same view. Cubic translation gives finer control near center. Rotation is always linear.
        </p>
        <p>
          Drive forward away from your alliance wall. Zero heading sets forward to the robot’s
          current heading. During the final 30 seconds, hold Balance to return and climb. Before
          then it only works at your ramp. Hold operator presets for at least 0.1 s. A / ✕ takes a
          cube from the floor or a cone from the single substation. Use D-pad down for a floor cone.
          Near the target, ease off both sticks and hold RB / R1 / Shift. Release to steer. Drive
          and turn speeds drop to 70% while the arm extends beyond the bumpers. With a human
          operator, hold Place until the piece leaves the gripper.
        </p>
      </details>
    </>
  )
}
