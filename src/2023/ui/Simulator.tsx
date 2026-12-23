import { useSyncExternalStore } from 'react'
import { preferences, soloDevice } from '../../../shared/ui/gamepad'
import { SoloController } from '../../../shared/ui/SoloController'
import { RangeControl } from '../../../shared/ui/RangeControl'
import {
  Button,
  Label,
  Input,
  NativeSelect,
  NativeSelectOption,
  Kbd,
} from '../../../shared/ui/components'
import { ColumnOwners, Partners, Recordings, tracking, replacements } from './Alliance'
import { Options } from '../../../shared/ui/Options'
import { menuUrl } from '../../../shared/ui/Launch'
import { PlaybackIcon } from '../../../shared/ui/Playback'
import {
  JointLabels,
  JointValues,
  Chart,
  DriveReadout,
  Feed,
  Grip,
  Ticks,
  Captions,
} from './Instruments'
import { Guide } from './Guide'
import { ScoringGrid, Pieces } from './ScoringGrid'
import { Lessons, Slider } from './Lessons'
import { MAX_FEED_ERROR } from '../variation'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Arm,
  Book,
  Chart as Bars,
  ChevronDown,
  Chute,
  Controller,
  Cube,
  Cone,
  Field,
  FrontFloor,
  Keys,
  Loop,
  People,
  RearFloor,
  Restart,
  Route,
  Shelf,
  Snap,
  StepBack,
  TurnLeft,
  TurnRight,
} from '../../../shared/ui/icons'
import { Axes, Rate, Tools } from '../../../shared/ui/Tools'
import { Scoreboard } from '../../../shared/ui/Scoreboard'
import logo from './carbon.svg?inline'
function WorkspaceBar() {
  return (
    <>
      <header>
        <a href={menuUrl()} aria-label="Main menu">
          <img className="team-mark" src={logo} width="90" height="24" alt="CARBON" />
        </a>
        <Scoreboard />
        <div
          id="gridTotal"
          role="group"
          aria-label="Shared alliance grid"
          title="Points and links include inferred teammate scores on this grid. Once 1414 fills its section, Auto starts a new practice grid and keeps the 135-second clock and personal totals."
        >
          <span id="gridLabel">Alliance grid 1</span>
          <strong id="gridPoints"></strong>
        </div>
        <nav aria-label="Workspace">
          <Button data-tab="sim" className="active" aria-current="page" title="Simulator">
            <Field />
            Simulator
          </Button>
          <a
            id="teamLink"
            href="?mode=team"
            aria-label="Multiplayer"
            title="Multiplayer · Driver and operator"
          >
            <People />
            <span>Multiplayer</span>
          </a>
          <Button data-tab="kin" title="Kinematics">
            <Arm />
            Kinematics
          </Button>
          <Button data-tab="plan" title="Planning">
            <Route />
            Planning
          </Button>
          <Button data-tab="power" title="Dynamics">
            <Bars />
            Dynamics
          </Button>
        </nav>
        <Tools
          season={
            <a id="nextSeason" href="./2024/">
              Encore 2024 <ArrowRight />
            </a>
          }
          director={
            <div id="director" className="selectWrap">
              <NativeSelect id="follow" aria-label="Camera tracking">
                <NativeSelectOption value="1414">Follow 1414</NativeSelectOption>
                <NativeSelectOption value="free">Free camera</NativeSelectOption>
                <NativeSelectOption value="roam">Roam field</NativeSelectOption>
                <Options list={tracking} />
              </NativeSelect>
              <ChevronDown />
            </div>
          }
        >
          <div id="options">
            <Label>
              Joint labels <Kbd>B</Kbd>
              <Input id="labelsOn" type="checkbox" />
            </Label>
            <Label>
              <span id="traceLabel">Game piece path</span> <Kbd>T</Kbd>
              <Input id="traceOn" type="checkbox" defaultChecked />
            </Label>
            <Label>
              Drivetrain path <Kbd>N</Kbd>
              <Input id="driveOn" type="checkbox" defaultChecked />
            </Label>
            <Label id="trafficLayer" title="Drive with five robots from the 2023 championship">
              Match traffic <Kbd>5</Kbd>
              <Input id="trafficOn" type="checkbox" />
            </Label>
            <Label
              id="predictionLayer"
              title="Fading bumper tracks show the expected motion of nearby robots over the next 1.6 seconds."
            >
              Traffic predictions <Kbd>0</Kbd>
              <Input id="predictionsOn" type="checkbox" />
            </Label>
            <div className="speed-scale">
              <span>0</span>
              <i></i>
              <span></span>
            </div>
          </div>
          <div className="menu-help">
            <Button id="guide">
              <Book />
              Teaching guide
            </Button>
            <Button id="keyboard">
              <Keys />
              Keyboard shortcuts <Kbd>?</Kbd>
            </Button>
          </div>
        </Tools>
      </header>
    </>
  )
}
function DriverStation() {
  return (
    <>
      <section id="sim">
        <div className="heading">
          <h1>Driver station</h1>
          <span id="scoreCount" hidden></span>
          <Button title="Reset setup" aria-label="Reset setup" id="defaults">
            <Restart />
          </Button>
        </div>
        <div className="seg" id="controlMode">
          <Button id="liveMode">Live drive</Button>
          <Button id="auto">Auto cycle</Button>
        </div>
        <SoloController>
          LB brakes. Hold LT for precision. A or RB runs pickup or scoring. D-pad aims, Y selects
          high, X selects mid and B selects hybrid. Back switches the piece.
        </SoloController>
        <div className="heading pieceTitle">
          <h3>
            Game piece <Kbd>C</Kbd>
          </h3>
          <Button id="preload">
            <span>Preload</span> <Kbd>P</Kbd>
          </Button>
        </div>
        <Pieces />
        <div className="heading pickup-heading">
          <h3>
            <span id="pickupLabel">Preferred pickup</span> <Kbd>X</Kbd>
          </h3>
          <span id="pickupUsed" role="status"></span>
        </div>
        <div id="sources">
          <Button data-source="rear">
            <RearFloor />
            Rear floor
          </Button>
          <Button data-source="front">
            <FrontFloor />
            Front floor
          </Button>
          <Button data-source="low">
            <Chute />
            <span id="lowSource">Low chute</span>
          </Button>
          <Button data-source="high">
            <Shelf />
            Double shelf
          </Button>
        </div>
        <Button className="inlineAction" id="findPiece" hidden>
          Recover a dropped piece <Kbd>8</Kbd>
        </Button>
        <div className="heading grid-heading">
          <h3 id="gridHeading">Alliance grid 1</h3>
          <span id="destination"></span>
        </div>
        <p id="completedGrid" role="status" hidden></p>
        <ColumnOwners />
        <ScoringGrid />
        <Partners />
        <Button id="snap">
          <Snap />
          Auto snap <Kbd>G</Kbd>
          <span className="switch"></span>
        </Button>
        <p className="note" id="simNote"></p>
        <p id="agreementNote" className="note" hidden></p>
        <div className="heading routeHeading">
          <h3>
            Preferred route <Kbd>4</Kbd>
          </h3>
          <div className="selectWrap">
            <NativeSelect id="passage" aria-label="Preferred route">
              <NativeSelectOption value="auto">Auto</NativeSelectOption>
              <NativeSelectOption value="bump">Bump side</NativeSelectOption>
              <NativeSelectOption value="clear">Clear side</NativeSelectOption>
              <NativeSelectOption value="station">Over station</NativeSelectOption>
            </NativeSelect>
            <ChevronDown />
          </div>
        </div>
        <div className="heading trafficHeading">
          <h3>
            Match traffic <Kbd>5</Kbd>
          </h3>
          <Button
            id="trafficToggle"
            aria-label="Enable match traffic"
            aria-pressed="false"
            aria-controls="trafficNote"
          >
            <span className="switch"></span>
          </Button>
        </div>
        <div id="trafficNote" hidden>
          <div
            className="heading trafficHeading"
            title="Assign columns before play and infer teammate pickups and scores from replay stops."
          >
            <h3>Teammate scoring</h3>
            <Button
              id="allies"
              aria-label="Teammate scoring"
              aria-pressed="true"
              aria-controls="teammates"
            >
              <span className="switch"></span>
            </Button>
          </div>
          <div className="heading trafficHeading">
            <h3>
              Passing assist <Kbd>9</Kbd>
            </h3>
            <Button id="assist" aria-label="Passing assist" aria-pressed="true">
              <span className="switch"></span>
            </Button>
          </div>
          <div
            className="heading trafficHeading"
            title="Fading tracks show predicted travel, turning and bumper width."
          >
            <h3>
              Predictions <Kbd>0</Kbd>
            </h3>
            <span id="predictionState"></span>
            <Button id="predictions" aria-label="Show traffic predictions" aria-pressed="true">
              <span className="switch"></span>
            </Button>
          </div>
          <div className="replaySelects">
            <Label>
              Replay
              <NativeSelect id="matchSelect" aria-label="Replay match">
                <Recordings />
              </NativeSelect>
              <ChevronDown />
            </Label>
            <Label>
              Replace
              <NativeSelect id="teamSelect" aria-label="Robot to replace">
                <Options list={replacements} />
              </NativeSelect>
              <ChevronDown />
            </Label>
          </div>
          <div className="note row">
            <a id="matchLink" target="_blank" rel="noreferrer">
              Zebra tracks
            </a>
            <span id="trafficState"></span>
          </div>
          <p className="note" id="mirrored" hidden>
            Field mirrored to keep 1414 on blue.
          </p>
        </div>
        <details id="intakeLab">
          <summary>
            Feed alignment <Kbd>7</Kbd>
            <span id="feedState"></span>
            <ChevronDown />
          </summary>
          <div id="feedControls">
            <Slider
              id="feedOffset"
              label="Side offset"
              min={-Math.round(MAX_FEED_ERROR * 100)}
              max={Math.round(MAX_FEED_ERROR * 100)}
              value={0}
              unit=" cm"
            />
          </div>
          <div className="row note">
            <a id="repeatRun" title="Restart with this seed"></a>
            <a id="shuffleRun">Shuffle run</a>
          </div>
          <div className="row note">
            <span>Arm timing</span>
            <a id="compareRun" title="Restart with the same seed and the other arm timing"></a>
          </div>
          <div className="row">
            <Button className="inlineAction" id="offCenter">
              Test a miss
            </Button>
            <Button className="inlineAction" id="centerFeed">
              Center feed
            </Button>
          </div>
          <p className="note">
            Offset one feed across the rollers. Auto can recover a fallen cone or request another
            cube throw. In Live, press 8 to recover a tracked piece.
          </p>
        </details>
      </section>
    </>
  )
}
function Telemetry() {
  return (
    <>
      <section id="telemetry">
        <div className="heading">
          <h2>Joint angles</h2>
          <span className="live">
            <b></b>Live
          </span>
        </div>
        <JointValues />
        <Chart />
        <DriveReadout />
      </section>
    </>
  )
}
function DrivePrompt() {
  const pad = useSyncExternalStore(soloDevice.subscribe, soloDevice.read)
  const { translation } = useSyncExternalStore(preferences.subscribe, preferences.read)
  return (
    <div id="drivePrompt" hidden>
      <Button id="soloAction">
        <span className="pieceTile">
          <Cone className="coneIcon" />
          <Cube className="cubeIcon" />
        </span>
        <strong id="soloTask" />
        <span id="soloTarget" />
        <Kbd>{pad ? 'A / RB' : 'Space'}</Kbd>
      </Button>
      <Button id="soloInput" title="Open drive controls">
        {pad ? <Controller /> : <Keys />}
        {pad ? (translation === 'left' ? 'Left stick' : 'Right stick') : 'WASD'}
      </Button>
    </div>
  )
}
function LiveControls() {
  return (
    <>
      <div id="pilot" hidden>
        <div className="keygrid">
          <Button data-key="KeyQ" aria-label="Rotate left (Q)" title="Rotate left (Q)">
            <TurnLeft />
            <span>Q</span>
          </Button>
          <Button data-key="KeyW" aria-label="Strafe left (W)" title="Strafe left (W)">
            <ArrowUp />
            <span>W</span>
          </Button>
          <Button data-key="KeyE" aria-label="Rotate right (E)" title="Rotate right (E)">
            <TurnRight />
            <span>E</span>
          </Button>
          <Button data-key="KeyA" aria-label="Back up (A)" title="Back up (A)">
            <ArrowLeft />
            <span>A</span>
          </Button>
          <Button data-key="KeyS" aria-label="Strafe right (S)" title="Strafe right (S)">
            <ArrowDown />
            <span>S</span>
          </Button>
          <Button data-key="KeyD" aria-label="Drive forward (D)" title="Drive forward (D)">
            <ArrowRight />
            <span>D</span>
          </Button>
        </div>
        <div className="pilottext">
          <div className="driveTitle">
            <strong id="driving">Live drive</strong>
            <span className="speed">
              <span id="driveSpeed"></span>
            </span>
          </div>
          <div id="gap"></div>
        </div>
        <Button id="pickup" className="go" title="Let the robot drive there">
          <span>Intake</span>
        </Button>
      </div>
    </>
  )
}
function Transport() {
  return (
    <>
      <div className="transport" role="group" aria-label="Playback" hidden>
        <div id="status" hidden></div>
        <div className="scrub">
          <Button
            className="primary"
            id="play"
            aria-label="Play cycle"
            title="Play or pause (Space)"
          >
            <PlaybackIcon />
          </Button>
          <Button
            id="previousCycle"
            aria-label="Previous cycle"
            title="Previous cycle (Shift + R)"
            aria-keyshortcuts="Shift+R"
            disabled
          >
            <StepBack />
          </Button>
          <Button aria-label="Restart" title="Restart" id="reset">
            <Restart />
          </Button>
          <div id="clock" className="mono">
            <b />
            <span />
          </div>
          <div className="timeline">
            <Ticks />
            <RangeControl id="time" label="Cycle time" min={0} max={1000} step={0.01} />
            <Captions />
          </div>
          <Button aria-label="Loop cycle" id="loop" title="Loop cycle">
            <Loop />
          </Button>
          <Rate />
        </div>
      </div>
    </>
  )
}
export function Simulator() {
  return (
    <>
      <WorkspaceBar />
      <main>
        <div className="stage">
          <div id="scene">
            <div id="loading">
              <span></span>Loading robot assembly…
            </div>
            <JointLabels />
            <ColumnOwners projected />
            <Button
              id="handle"
              hidden
              title="Drag the grip point"
              aria-label="Drag the grip point"
            ></Button>
            <Axes />
          </div>
          <div id="cue" hidden aria-hidden="true">
            <PlaybackIcon cue />
          </div>
          <Feed />
          <Grip />
          <DrivePrompt />
        </div>
        <aside id="controls" aria-label="Controls" inert>
          <div className="panelBody">
            <DriverStation />
            <Lessons />
            <Telemetry />
          </div>
          <LiveControls />
          <Transport />
        </aside>
      </main>
      <Guide />
    </>
  )
}
