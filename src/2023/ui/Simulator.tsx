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
import { MAX_FEED_ERROR } from '../capture'
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Axis3d,
  BookOpenText,
  Box,
  ChevronDown,
  ChevronsDown,
  ChevronsUp,
  Crosshair,
  Gamepad2,
  Gauge,
  Keyboard,
  Repeat,
  RotateCcw,
  RotateCw,
  Route,
  SkipBack,
  Users,
} from 'lucide-react'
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
        <nav aria-label="Workspace">
          <Button data-tab="sim" className="active" aria-current="page" title="Simulator">
            <Box className="icon" aria-hidden="true" />
            Simulator
          </Button>
          <a
            id="teamLink"
            href="?mode=team"
            aria-label="Multiplayer"
            title="Multiplayer · Driver and operator"
          >
            <Users className="icon" aria-hidden="true" />
            <span>Multiplayer</span>
          </a>
          <Button data-tab="kin" title="Kinematics">
            <Axis3d className="icon" aria-hidden="true" />
            Kinematics
          </Button>
          <Button data-tab="plan" title="Planning">
            <Route className="icon" aria-hidden="true" />
            Planning
          </Button>
          <Button data-tab="power" title="Dynamics">
            <Activity className="icon" aria-hidden="true" />
            Dynamics
          </Button>
        </nav>
        <Scoreboard>
          <Button
            id="previousCycle"
            aria-label="Previous cycle"
            title="Previous cycle (Shift + R)"
            aria-keyshortcuts="Shift+R"
            disabled
          >
            <SkipBack className="icon" aria-hidden="true" />
          </Button>
        </Scoreboard>
        <div
          id="gridTotal"
          role="group"
          aria-label="Shared alliance grid"
          title="Points and links include inferred teammate scores on this grid. Once 1414 fills its section, Auto starts a new practice grid and keeps the 135-second clock and personal totals."
        >
          <span id="gridLabel">Alliance grid 1</span>
          <strong id="gridPoints"></strong>
        </div>
        <Tools
          season={
            <a id="nextSeason" href="./2024/">
              2024 · Crescendo ↗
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
              <ChevronDown className="icon" aria-hidden="true" />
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
              <BookOpenText className="icon" aria-hidden="true" />
              Teaching guide
            </Button>
            <Button id="keyboard">
              <Keyboard className="icon" aria-hidden="true" />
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
            <RotateCcw className="icon" aria-hidden="true" />
          </Button>
        </div>
        <div className="seg" id="controlMode">
          <Button id="liveMode">
            <Gamepad2 className="icon" aria-hidden="true" />
            Live drive
          </Button>
          <Button id="auto">
            <Route className="icon" aria-hidden="true" />
            Auto cycle
          </Button>
        </div>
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
            <ArrowLeft className="icon" aria-hidden="true" />
            Rear floor
          </Button>
          <Button data-source="front">
            <ArrowRight className="icon" aria-hidden="true" />
            Front floor
          </Button>
          <Button data-source="low">
            <ChevronsDown className="icon" aria-hidden="true" />
            <span id="lowSource">Low chute</span>
          </Button>
          <Button data-source="high">
            <ChevronsUp className="icon" aria-hidden="true" />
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
          <Crosshair className="icon" aria-hidden="true" />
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
            <ChevronDown className="icon" aria-hidden="true" />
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
              <ChevronDown className="icon" aria-hidden="true" />
            </Label>
            <Label>
              Replace
              <NativeSelect id="teamSelect" aria-label="Robot to replace">
                <Options list={replacements} />
              </NativeSelect>
              <ChevronDown className="icon" aria-hidden="true" />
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
            <ChevronDown className="icon" aria-hidden="true" />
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
function LiveControls() {
  return (
    <>
      <div id="pilot" hidden>
        <div className="keygrid">
          <Button data-key="KeyQ" aria-label="Rotate left (Q)" title="Rotate left (Q)">
            <RotateCcw className="icon" aria-hidden="true" />
            <span>Q</span>
          </Button>
          <Button data-key="KeyW" aria-label="Strafe left (W)" title="Strafe left (W)">
            <ArrowUp className="icon" aria-hidden="true" />
            <span>W</span>
          </Button>
          <Button data-key="KeyE" aria-label="Rotate right (E)" title="Rotate right (E)">
            <RotateCw className="icon" aria-hidden="true" />
            <span>E</span>
          </Button>
          <Button data-key="KeyA" aria-label="Back up (A)" title="Back up (A)">
            <ArrowLeft className="icon" aria-hidden="true" />
            <span>A</span>
          </Button>
          <Button data-key="KeyS" aria-label="Strafe right (S)" title="Strafe right (S)">
            <ArrowDown className="icon" aria-hidden="true" />
            <span>S</span>
          </Button>
          <Button data-key="KeyD" aria-label="Drive forward (D)" title="Drive forward (D)">
            <ArrowRight className="icon" aria-hidden="true" />
            <span>D</span>
          </Button>
        </div>
        <div className="pilottext">
          <div className="driveTitle">
            <strong id="driving">Live drive</strong>
            <span className="speed">
              <Gauge className="icon" aria-hidden="true" />
              <span id="driveSpeed"></span>
            </span>
          </div>
          <div id="gap"></div>
        </div>
        <Button id="pickup" className="go">
          <span>Intake</span>
          <Kbd>Space</Kbd>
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
          <Button aria-label="Restart" title="Restart" id="reset">
            <RotateCcw className="icon" aria-hidden="true" />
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
            <Repeat className="icon" aria-hidden="true" />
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
