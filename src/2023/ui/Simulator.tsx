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
          <button data-tab="sim" className="active" aria-current="page" title="Simulator">
            <Box className="icon" aria-hidden="true" />
            Simulator
          </button>
          <a
            id="teamLink"
            href="?mode=team"
            aria-label="Multiplayer"
            title="Multiplayer · Driver and operator"
          >
            <Users className="icon" aria-hidden="true" />
            <span>Multiplayer</span>
          </a>
          <button data-tab="kin" title="Kinematics">
            <Axis3d className="icon" aria-hidden="true" />
            Kinematics
          </button>
          <button data-tab="plan" title="Planning">
            <Route className="icon" aria-hidden="true" />
            Planning
          </button>
          <button data-tab="power" title="Dynamics">
            <Activity className="icon" aria-hidden="true" />
            Dynamics
          </button>
        </nav>
        <Scoreboard>
          <button
            id="previousCycle"
            aria-label="Previous cycle"
            title="Previous cycle (Shift + R)"
            aria-keyshortcuts="Shift+R"
            disabled
          >
            <SkipBack className="icon" aria-hidden="true" />
          </button>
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
              <select id="follow" aria-label="Camera tracking">
                <option value="1414">Follow 1414</option>
                <option value="free">Free camera</option>
                <option value="roam">Roam field</option>
                <Options list={tracking} />
              </select>
              <ChevronDown className="icon" aria-hidden="true" />
            </div>
          }
        >
          <div id="options">
            <label>
              Joint labels <kbd>B</kbd>
              <input id="labelsOn" type="checkbox" />
            </label>
            <label>
              <span id="traceLabel">Game piece path</span> <kbd>T</kbd>
              <input id="traceOn" type="checkbox" defaultChecked />
            </label>
            <label>
              Drivetrain path <kbd>N</kbd>
              <input id="driveOn" type="checkbox" defaultChecked />
            </label>
            <label id="trafficLayer" title="Drive with five robots from the 2023 championship">
              Match traffic <kbd>5</kbd>
              <input id="trafficOn" type="checkbox" />
            </label>
            <label
              id="predictionLayer"
              title="Fading bumper tracks show the expected motion of nearby robots over the next 1.6 seconds."
            >
              Traffic predictions <kbd>0</kbd>
              <input id="predictionsOn" type="checkbox" />
            </label>
            <div className="speed-scale">
              <span>0</span>
              <i></i>
              <span></span>
            </div>
          </div>
          <div className="menu-help">
            <button id="guide">
              <BookOpenText className="icon" aria-hidden="true" />
              Teaching guide
            </button>
            <button id="keyboard">
              <Keyboard className="icon" aria-hidden="true" />
              Keyboard shortcuts <kbd>?</kbd>
            </button>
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
          <button title="Reset setup" aria-label="Reset setup" id="defaults">
            <RotateCcw className="icon" aria-hidden="true" />
          </button>
        </div>
        <div className="seg" id="controlMode">
          <button id="liveMode">
            <Gamepad2 className="icon" aria-hidden="true" />
            Live drive
          </button>
          <button id="auto">
            <Route className="icon" aria-hidden="true" />
            Auto cycle
          </button>
        </div>
        <div className="heading pieceTitle">
          <h3>
            Game piece <kbd>C</kbd>
          </h3>
          <button id="preload">
            <span>Preload</span> <kbd>P</kbd>
          </button>
        </div>
        <Pieces />
        <div className="heading pickup-heading">
          <h3>
            <span id="pickupLabel">Preferred pickup</span> <kbd>X</kbd>
          </h3>
          <span id="pickupUsed" role="status"></span>
        </div>
        <div id="sources">
          <button data-source="rear">
            <ArrowLeft className="icon" aria-hidden="true" />
            Rear floor
          </button>
          <button data-source="front">
            <ArrowRight className="icon" aria-hidden="true" />
            Front floor
          </button>
          <button data-source="low">
            <ChevronsDown className="icon" aria-hidden="true" />
            <span id="lowSource">Low chute</span>
          </button>
          <button data-source="high">
            <ChevronsUp className="icon" aria-hidden="true" />
            Double shelf
          </button>
        </div>
        <button className="inlineAction" id="findPiece" hidden>
          Recover a dropped piece <kbd>8</kbd>
        </button>
        <div className="heading grid-heading">
          <h3 id="gridHeading">Alliance grid 1</h3>
          <span id="destination"></span>
        </div>
        <p id="completedGrid" role="status" hidden></p>
        <ColumnOwners />
        <ScoringGrid />
        <Partners />
        <button id="snap">
          <Crosshair className="icon" aria-hidden="true" />
          Auto snap <kbd>G</kbd>
          <span className="switch"></span>
        </button>
        <p className="note" id="simNote"></p>
        <p id="agreementNote" className="note" hidden></p>
        <div className="heading routeHeading">
          <h3>
            Preferred route <kbd>4</kbd>
          </h3>
          <div className="selectWrap">
            <select id="passage" aria-label="Preferred route">
              <option value="auto">Auto</option>
              <option value="bump">Bump side</option>
              <option value="clear">Clear side</option>
              <option value="station">Over station</option>
            </select>
            <ChevronDown className="icon" aria-hidden="true" />
          </div>
        </div>
        <div className="heading trafficHeading">
          <h3>
            Match traffic <kbd>5</kbd>
          </h3>
          <button
            id="trafficToggle"
            aria-label="Enable match traffic"
            aria-pressed="false"
            aria-controls="trafficNote"
          >
            <span className="switch"></span>
          </button>
        </div>
        <div id="trafficNote" hidden>
          <div
            className="heading trafficHeading"
            title="Assign columns before play and infer teammate pickups and scores from replay stops."
          >
            <h3>Teammate scoring</h3>
            <button
              id="allies"
              aria-label="Teammate scoring"
              aria-pressed="true"
              aria-controls="teammates"
            >
              <span className="switch"></span>
            </button>
          </div>
          <div className="heading trafficHeading">
            <h3>
              Passing assist <kbd>9</kbd>
            </h3>
            <button id="assist" aria-label="Passing assist" aria-pressed="true">
              <span className="switch"></span>
            </button>
          </div>
          <div
            className="heading trafficHeading"
            title="Fading tracks show predicted travel, turning and bumper width."
          >
            <h3>
              Predictions <kbd>0</kbd>
            </h3>
            <span id="predictionState"></span>
            <button id="predictions" aria-label="Show traffic predictions" aria-pressed="true">
              <span className="switch"></span>
            </button>
          </div>
          <div className="replaySelects">
            <label>
              Replay
              <select id="matchSelect" aria-label="Replay match">
                <Recordings />
              </select>
              <ChevronDown className="icon" aria-hidden="true" />
            </label>
            <label>
              Replace
              <select id="teamSelect" aria-label="Robot to replace">
                <Options list={replacements} />
              </select>
              <ChevronDown className="icon" aria-hidden="true" />
            </label>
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
            Feed alignment <kbd>7</kbd>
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
            <button className="inlineAction" id="offCenter">
              Test a miss
            </button>
            <button className="inlineAction" id="centerFeed">
              Center feed
            </button>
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
          <button data-key="KeyQ" aria-label="Rotate left (Q)" title="Rotate left (Q)">
            <RotateCcw className="icon" aria-hidden="true" />
            <span>Q</span>
          </button>
          <button data-key="KeyW" aria-label="Strafe left (W)" title="Strafe left (W)">
            <ArrowUp className="icon" aria-hidden="true" />
            <span>W</span>
          </button>
          <button data-key="KeyE" aria-label="Rotate right (E)" title="Rotate right (E)">
            <RotateCw className="icon" aria-hidden="true" />
            <span>E</span>
          </button>
          <button data-key="KeyA" aria-label="Back up (A)" title="Back up (A)">
            <ArrowLeft className="icon" aria-hidden="true" />
            <span>A</span>
          </button>
          <button data-key="KeyS" aria-label="Strafe right (S)" title="Strafe right (S)">
            <ArrowDown className="icon" aria-hidden="true" />
            <span>S</span>
          </button>
          <button data-key="KeyD" aria-label="Drive forward (D)" title="Drive forward (D)">
            <ArrowRight className="icon" aria-hidden="true" />
            <span>D</span>
          </button>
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
        <button id="pickup" className="go">
          <span>Intake</span>
          <kbd>Space</kbd>
        </button>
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
          <button
            className="primary"
            id="play"
            aria-label="Play cycle"
            title="Play or pause (Space)"
          >
            <PlaybackIcon />
          </button>
          <button aria-label="Restart" title="Restart" id="reset">
            <RotateCcw className="icon" aria-hidden="true" />
          </button>
          <div id="clock" className="mono">
            <b />
            <span />
          </div>
          <div className="timeline">
            <Ticks />
            <input id="time" aria-label="Cycle time" type="range" min="0" max="1000" step="any" />
            <Captions />
          </div>
          <button aria-label="Loop cycle" id="loop" title="Loop cycle">
            <Repeat className="icon" aria-hidden="true" />
          </button>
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
            <button
              id="handle"
              hidden
              title="Drag the grip point"
              aria-label="Drag the grip point"
            ></button>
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
