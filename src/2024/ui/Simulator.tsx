import {
  Button,
  Label,
  Input,
  NativeSelect,
  NativeSelectOption,
  Kbd,
} from '../../../shared/ui/components'
import { Options } from '../../../shared/ui/Options'
import { lineup, StrategyOptions, subjects } from './MatchOptions'
import { menuUrl } from '../../../shared/ui/Launch'
import { PlaybackIcon } from '../../../shared/ui/Playback'
import { MetricRows, Statistics, Shortcuts } from './Dashboard'
import { useState } from 'react'
import { DetailsGuide } from './DetailsGuide'
import {
  Activity,
  BookOpenText,
  Box,
  ChevronDown,
  Gamepad2,
  Keyboard,
  RotateCcw,
  RotateCw,
  Route,
  X,
} from 'lucide-react'
import { Axes, Rate, Tools } from '../../../shared/ui/Tools'
import { Scoreboard } from '../../../shared/ui/Scoreboard'
import type { CSSProperties } from 'react'
function WorkspaceBar() {
  return (
    <>
      <header>
        <a href={menuUrl()} className="team-mark" aria-label="Main menu">
          ENC<span>O</span>RE
        </a>
        <nav aria-label="Workspace">
          <Button id="simulator" className="active" title="Simulator" aria-label="Simulator">
            <Box className="icon" aria-hidden="true" />
            Simulator
          </Button>
          <Button id="strategy" title="Strategy" aria-label="Strategy">
            <Route className="icon" aria-hidden="true" />
            Strategy
          </Button>
          <Button id="stats" title="Match statistics" aria-label="Match statistics">
            <Activity className="icon" aria-hidden="true" />
            Statistics
          </Button>
          <Button
            id="details"
            title="Simulation details"
            aria-label="Simulation details"
            aria-haspopup="dialog"
            aria-controls="simulationGuide"
          >
            <BookOpenText className="icon" aria-hidden="true" />
            Details
          </Button>
        </nav>
        <Scoreboard alliance />
        <div id="gridTotal">
          <span id="gridLabel">1414 · Cleanup</span>
          <strong id="gridPoints">Auto timing</strong>
        </div>
        <Tools
          season={
            <a id="nextSeason" href="../">
              2023 · Charged Up ↗
            </a>
          }
          director={
            <div id="director" className="selectWrap">
              <NativeSelect id="follow" aria-label="Camera tracking">
                <NativeSelectOption value="1414">Follow 1414 · Encore</NativeSelectOption>
                <NativeSelectOption value="roam">Roam the field</NativeSelectOption>
                <NativeSelectOption value="free">Free orbit</NativeSelectOption>
                <Options list={subjects} />
              </NativeSelect>
              <ChevronDown className="icon" aria-hidden="true" />
            </div>
          }
        >
          <div id="options">
            <Label>
              1414 thoughts <Kbd>J</Kbd>
              <Input type="checkbox" id="decisionsOn" defaultChecked />
            </Label>
            <Label>
              Rule zones <Kbd>G</Kbd>
              <Input type="checkbox" id="zonesOn" defaultChecked />
            </Label>
            <Label>
              Mechanism labels <Kbd>L</Kbd>
              <Input type="checkbox" id="labelsOn" />
            </Label>
            <Label>
              Note path <Kbd>P</Kbd>
              <Input type="checkbox" id="traceOn" defaultChecked />
            </Label>
            <Label>
              Planned path <Kbd>N</Kbd>
              <Input type="checkbox" id="driveOn" defaultChecked />
            </Label>
            <Label>
              Match bumpers <Kbd>V</Kbd>
              <Input type="checkbox" id="bumpersOn" defaultChecked />
            </Label>
            <Label title="Changing traffic restarts this match">
              Match traffic <Kbd>5</Kbd>
              <Input type="checkbox" id="trafficOn" />
            </Label>
            <Label>
              Traffic predictions <Kbd>0</Kbd>
              <Input type="checkbox" id="predictionsOn" defaultChecked />
            </Label>
            <div className="speed-scale">
              <span>0</span>
              <i></i>
              <span id="speedLimit"></span>
            </div>
          </div>
          <div className="menu-help">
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
          <Button id="help" title="Controls and match setup" aria-label="Controls and match setup">
            <BookOpenText className="icon" aria-hidden="true" />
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
        <div id="decisionSummary">
          <div className="row">
            <h3>1414</h3>
            <b id="decisionAction"></b>
          </div>
          <div id="optionsList">
            <span id="selectedOption"></span>
            <span id="otherOptions"></span>
          </div>
          <MetricRows id="partners" />
        </div>
        <div id="scouting" hidden>
          <div className="row">
            <span>1414’s read</span>
            <b id="opponentRead"></b>
          </div>
          <div className="row">
            <span>Our play</span>
            <b id="livePlan"></b>
          </div>
          <div className="row">
            <span>Recommended</span>
            <b id="nextPlan"></b>
          </div>
          <p className="note" id="readDetail"></p>
        </div>
        <p className="note" id="teamPlan"></p>
        <p id="reviewNotice" className="note">
          Reviewing recorded play. Return to live to drive or change the matchup.
        </p>
        <div id="lineup">
          <h2>Match setup</h2>
          <p className="note">Changing the matchup restarts the current seed.</p>
          <div className="heading">
            <h3>Alliance</h3>
            <div className="selectWrap">
              <NativeSelect id="alliance" aria-label="Alliance">
                <NativeSelectOption value="blue">Blue</NativeSelectOption>
                <NativeSelectOption value="red">Red</NativeSelectOption>
              </NativeSelect>
              <ChevronDown className="icon" aria-hidden="true" />
            </div>
          </div>
          <div className="heading trafficHeading">
            <h3>
              Match traffic <Kbd>5</Kbd>
            </h3>
            <Button id="trafficToggle" aria-label="Match traffic">
              <span className="switch"></span>
            </Button>
          </div>
          <div className="heading" id="homeDefenseRow">
            <h3>Our strategy</h3>
            <div className="selectWrap">
              <NativeSelect id="homeDefense" aria-label="Our strategy">
                <StrategyOptions home />
              </NativeSelect>
              <ChevronDown className="icon" aria-hidden="true" />
            </div>
          </div>
          <div className="heading" id="roleRow">
            <h3 id="roleLabel">1414 role</h3>
            <div className="selectWrap">
              <NativeSelect id="role" aria-label="1414 role">
                <Options list={lineup} />
              </NativeSelect>
              <ChevronDown className="icon" aria-hidden="true" />
            </div>
          </div>
          <div className="heading" id="defenseRow">
            <h3 id="defenseLabel">Opponent</h3>
            <div className="selectWrap">
              <NativeSelect id="defense" aria-label="Opponent strategy">
                <StrategyOptions />
              </NativeSelect>
              <ChevronDown className="icon" aria-hidden="true" />
            </div>
          </div>
          <div id="information">
            <div className="heading">
              <h3>Team calls</h3>
              <div className="selectWrap">
                <NativeSelect id="comms" aria-label="Team calls">
                  <NativeSelectOption value="noisy">Noisy</NativeSelectOption>
                  <NativeSelectOption value="instant">Instant</NativeSelectOption>
                  <NativeSelectOption value="classic">Classic</NativeSelectOption>
                </NativeSelect>
                <ChevronDown className="icon" aria-hidden="true" />
              </div>
            </div>
            <div className="heading">
              <h3>Rival vision</h3>
              <div className="selectWrap">
                <NativeSelect id="difficulty" aria-label="Rival vision">
                  <NativeSelectOption value="standard">Standard</NativeSelectOption>
                  <NativeSelectOption value="overpowered">Overpowered</NativeSelectOption>
                </NativeSelect>
                <ChevronDown className="icon" aria-hidden="true" />
              </div>
            </div>
            <div className="heading">
              <h3>Pass forecasts</h3>
              <div className="selectWrap">
                <NativeSelect
                  id="passVision"
                  aria-label="Pass forecasts"
                  aria-describedby="passDetail"
                >
                  <NativeSelectOption value="area">1414 only</NativeSelectOption>
                  <NativeSelectOption value="previous">Previous model</NativeSelectOption>
                </NativeSelect>
                <ChevronDown className="icon" aria-hidden="true" />
              </div>
            </div>
            <p className="note" id="passDetail"></p>
            <p className="note" id="radioDetail"></p>
            <p className="note">
              1414 and P1 run at full capability. P2 always has 80% drive and precision. All rivals
              get +12% drive and 25% less release spread. Their strategy stays fixed for the match.
            </p>
          </div>
          <div className="heading">
            <h2>Drive controls</h2>
            <span id="intent"></span>
          </div>
          <div className="seg" id="targets">
            <Button data-aim="speaker">Speaker</Button>
            <Button data-aim="amp">Amp</Button>
            <Button data-aim="pass">Pass</Button>
          </div>
          <div className="heading trafficHeading">
            <h3>
              Manual amp timing <Kbd>M</Kbd>
            </h3>
            <Button id="timing" aria-label="Manual amp timing">
              <span className="switch"></span>
            </Button>
          </div>
          <p id="simNote" className="note"></p>
          <div className="row note">
            <a id="repeatRun">Repeat match</a>
            <a id="shuffleRun">Shuffle run</a>
          </div>
        </div>
      </section>
    </>
  )
}
function Telemetry() {
  const [page, setPage] = useState('compare')
  return (
    <>
      <section id="telemetry">
        <div className="heading">
          <h2>Match statistics</h2>
        </div>
        <Statistics page={page} setPage={setPage} />
        <div id="totals" hidden={page !== 'totals'}>
          <div id="wheelLoad">
            <h2>Drive load</h2>
            <p className="note">
              Mean wheel torque, motor current and time pushing without progress. Select a recovery
              in Plays to replay it.
            </p>
            <MetricRows id="allWheels" />
          </div>
          <MetricRows id="metrics" />
          <div id="rivals">
            <h2 id="rivalLabel">Red alliance</h2>
            <MetricRows id="rivalStats" />
          </div>
        </div>
        <div id="robotData" hidden={page !== 'robotData'}>
          <h2>Mechanisms · 1414</h2>
          <MetricRows id="readings" />
        </div>
      </section>
    </>
  )
}
function LiveControls() {
  return (
    <>
      <div id="hands" hidden>
        <div id="stick" className="floating" aria-label="Movement joystick">
          <i></i>
        </div>
        <div id="commands" className="floating">
          <Button data-key="KeyQ" aria-label="Rotate left">
            <RotateCcw className="icon" aria-hidden="true" />
          </Button>
          <Button id="target">Speaker</Button>
          <Button data-key="KeyE" aria-label="Rotate right">
            <RotateCw className="icon" aria-hidden="true" />
          </Button>
          <Button data-key="KeyF">Intake</Button>
          <Button data-key="KeyZ">Aim</Button>
          <Button data-key="KeyX" id="shoot">
            Shoot
          </Button>
          <Button data-key="KeyC">Climb</Button>
        </div>
      </div>
    </>
  )
}
function Transport() {
  return (
    <>
      <div className="transport floating" role="group" aria-label="Playback">
        <div id="zoneStrip">
          <span id="zoneName"></span>
          <span id="zoneHint"></span>
        </div>
        <div id="foulBanner" role="status" hidden></div>
        <div id="review">
          <Button id="back5" title="Back five seconds (←)" aria-label="Back five seconds">
            −5s
          </Button>
          <span id="replayTag" hidden>
            Replay
          </span>
          <span id="elapsed">0:00</span>
          <Input
            type="range"
            id="seek"
            min="0"
            max="0"
            defaultValue="0"
            step="any"
            aria-label="Elapsed match time"
          />
          <Button id="ahead5" title="Forward five seconds (→)" aria-label="Forward five seconds">
            +5s
          </Button>
          <Button id="goLive" title="Return to current match (End)">
            Live
          </Button>
        </div>
        <div className="scrub">
          <Button id="play" aria-label="Play match" title="Play or pause (Space)" disabled>
            <PlaybackIcon />
          </Button>
          <Button id="reset" title="Restart match (R)" aria-label="Restart match">
            <RotateCcw className="icon" aria-hidden="true" />
          </Button>
          <div id="status">
            <b id="action">Preload</b>
            <span id="detail"></span>
          </div>
          <Button id="boost" title="Amplify (B)">
            Amplify <Kbd>B</Kbd>
          </Button>
          <Rate />
        </div>
      </div>
    </>
  )
}
function Guide() {
  return (
    <>
      <dialog id="setup">
        <div className="heading">
          <h1>Driving Encore</h1>
          <Button id="close" aria-label="Close">
            <X className="icon" aria-hidden="true" />
          </Button>
        </div>
        <p>
          Pick each alliance’s strategy, then choose 1414’s role. At the horn, 1414 moves to the
          next role on the same team. Double passing uses the rail and Stage lanes. Note stealing
          pairs two cyclers who share the Amp and Speaker. Each can steal, pass or challenge a
          pickup while the guard tracks loaded passers on the rail. Single + defense keeps one guard
          on the outside passer. Choose Adaptive for our alliance to open with two passers and
          counter the opponent’s observed play during Teleop. Live drive holds our lineup. Random ·
          fixed picks one rival strategy for the entire match. Changing a role or strategy restarts
          the same seed. Collect from the front and shoot from the rear. Hold X while driving to
          lead a Speaker shot. Range, rotation and contact increase the chance of a miss. Follow R1,
          R2 or R3 from the camera menu.
        </p>
        <p>
          Noisy calls can arrive late, miss a teammate or give an imprecise location. Instant shares
          calls immediately. Classic replays the original coordination without landing calls from
          dedicated passers. Standard rivals use your team’s call setting. P2 always runs at 80%
          drive and precision. 1414 and P1 run normally. Rivals have 12% more drive and 25% less
          release spread. Overpowered rivals see the entire field at every decision and communicate
          instantly. With pass forecasts set to 1414 only, even Overpowered rivals get a rough
          landing area. Both teams still have to make their shots.
        </p>
        <Shortcuts />
        <p>
          In Auto, keep part of your bumper in your Wing before sending Notes home. In Teleop, clear
          the opponent’s Wing first. Avoid contact at the protected Amp, Source and Podium. In the
          last 20 seconds, give the entire opposing Stage space. Press G to toggle the markings.
        </p>
        <p>
          Two Amp scores charge a boost. During teleop, amplify for up to ten seconds or four
          Speaker scores. With manual timing, Auto waits for your signal. Hold Climb while stopped
          underneath the Stage in endgame.
        </p>
      </dialog>
    </>
  )
}
export function Simulator() {
  return (
    <>
      <WorkspaceBar />
      <main>
        <div className="stage">
          <div id="scene" aria-label="Crescendo field">
            <div id="loading" role="status">
              <span></span>Loading Encore assembly…
            </div>
            <div id="decisions" aria-hidden="true"></div>
            <div id="labels" hidden>
              <div className="joint" style={{ '--c': '#59afff' } as CSSProperties}>
                <b></b>
                <span>Intake</span>
              </div>
              <div className="joint" style={{ '--c': '#ffa464' } as CSSProperties}>
                <b></b>
                <span>Sector gear</span>
              </div>
              <div className="joint" style={{ '--c': '#37d5b5' } as CSSProperties}>
                <b></b>
                <span>Electronics</span>
              </div>
            </div>
            <Axes />
          </div>
        </div>
        <aside id="controls" aria-label="Controls" inert>
          <div className="panelBody">
            <DriverStation />
            <Telemetry />
          </div>
        </aside>
        <LiveControls />
        <Transport />
      </main>
      <DetailsGuide />
      <Guide />
    </>
  )
}
