import { useState } from 'react'
import {
  Button,
  Input,
  Kbd,
  Label,
  NativeSelect,
  NativeSelectOption,
} from '../../../shared/ui/components'
import { SoloController } from '../../../shared/ui/SoloController'
import { RangeControl } from '../../../shared/ui/RangeControl'
import { menuUrl } from '../../../shared/ui/Launch'
import { PlaybackIcon } from '../../../shared/ui/Playback'
import { Axes, Rate, Tools } from '../../../shared/ui/Tools'
import {
  ArrowRight,
  Book,
  Chart,
  ChevronDown,
  Close,
  Field,
  Keys,
  Restart,
  TurnLeft,
  TurnRight,
} from '../../../shared/ui/icons'
import { goals } from '../driver'
import { Scoreboard, Shortcuts, Statistics } from './Dashboard'

const layers = [
  ['decisions', '1414 decisions', 'J', true],
  ['drive', 'Planned path', 'N', true],
  ['zones', 'Rule zones', 'K', true],
  ['predictions', 'Traffic predictions', '0', true],
  ['bumpers', 'Match bumpers', 'V', true],
  ['trail', 'Coral trail', 'L', true],
  ['pose', 'Estimated pose', 'P', false],
] as const

function WorkspaceBar() {
  return (
    <header>
      <a href={menuUrl()} className="team-mark" aria-label="Main menu">
        Atoll
      </a>
      <Scoreboard />
      <nav aria-label="Workspace">
        <Button id="simulator" className="active" title="Simulator" aria-label="Simulator">
          <Field />
          Simulator
        </Button>
        <Button id="stats" title="Match statistics" aria-label="Match statistics">
          <Chart />
          Statistics
        </Button>
      </nav>
      <Tools
        season={
          <a id="nextSeason" href="../2024/">
            Encore 2024 <ArrowRight />
          </a>
        }
        director={
          <div id="director" className="selectWrap">
            <NativeSelect id="follow" aria-label="Camera tracking">
              <NativeSelectOption value="1414">Follow 1414 · Atoll</NativeSelectOption>
              <NativeSelectOption value="roam">Roam the field</NativeSelectOption>
              <NativeSelectOption value="free">Free orbit</NativeSelectOption>
              {['P1', 'P2', 'R1', 'R2', 'R3'].map((name) => (
                <NativeSelectOption key={name} value={name}>
                  Follow {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <ChevronDown />
          </div>
        }
      >
        <div id="options">
          {layers.map(([id, label, key, on]) => (
            <Label key={id}>
              {label} <Kbd>{key}</Kbd>
              <Input type="checkbox" id={id + 'On'} defaultChecked={on} />
            </Label>
          ))}
          <div className="speed-scale">
            <span>0</span>
            <i></i>
            <span id="speedLimit"></span>
          </div>
        </div>
        <div className="menu-help">
          <Button id="keyboard">
            <Keys />
            Keyboard shortcuts <Kbd>?</Kbd>
          </Button>
        </div>
      </Tools>
    </header>
  )
}

function DriverStation() {
  return (
    <section id="sim">
      <div className="heading">
        <h1>Driver station</h1>
        <Button id="help" title="Controls and match setup" aria-label="Controls and match setup">
          <Book />
        </Button>
      </div>
      <div className="seg" id="controlMode">
        <Button id="liveMode">Live drive</Button>
        <Button id="auto">Watch auto</Button>
      </div>
      <SoloController>
        A lowers the intake and X drives to the nearest loose Coral. LT lines up, RT scores, Y
        cycles targets and B climbs. Hold LB to brake.
      </SoloController>
      <div id="decisionSummary">
        <div className="row">
          <h3>1414</h3>
          <b id="decisionAction"></b>
        </div>
        <div id="optionsList">
          <span id="selectedOption"></span>
          <span id="otherOptions"></span>
        </div>
        <div id="mechanism"></div>
      </div>
      <p id="reviewNotice" className="note">
        Reviewing recorded play. Return to live to drive or change the match.
      </p>
      <div id="lineup">
        <h2>Match setup</h2>
        <p className="note">Changes restart the current seed.</p>
        <div className="heading">
          <h3>Alliance</h3>
          <div className="selectWrap">
            <NativeSelect id="alliance" aria-label="Alliance">
              <NativeSelectOption value="blue">Blue</NativeSelectOption>
              <NativeSelectOption value="red">Red</NativeSelectOption>
            </NativeSelect>
            <ChevronDown />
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
        <div className="heading">
          <h3>Seed</h3>
          <Input id="seed" type="number" min="0" max="4294967295" aria-label="Seed" />
        </div>
        <div className="heading">
          <h2>Drive target</h2>
          <span id="intent"></span>
        </div>
        <div className="seg" id="targets">
          {goals.map((g) => (
            <Button key={g} data-goal={g}>
              {g}
            </Button>
          ))}
        </div>
        <p id="simNote" className="note"></p>
        <div className="row note">
          <a id="repeatRun">Repeat match</a>
          <a id="shuffleRun">New seed</a>
        </div>
      </div>
    </section>
  )
}
function Telemetry() {
  const [page, setPage] = useState('robot')
  return (
    <section id="telemetry">
      <div className="heading">
        <h2>Match statistics</h2>
      </div>
      <Statistics page={page} setPage={setPage} />
    </section>
  )
}
function LiveControls() {
  return (
    <div id="hands" hidden>
      <div id="stick" className="floating" aria-label="Movement joystick">
        <i></i>
      </div>
      <div id="commands" className="floating">
        <Button data-key="KeyQ" aria-label="Rotate left">
          <TurnLeft />
        </Button>
        <Button id="target">L4</Button>
        <Button data-key="KeyE" aria-label="Rotate right">
          <TurnRight />
        </Button>
        <Button data-key="KeyF">Floor</Button>
        <Button data-key="KeyG">Fetch</Button>
        <Button data-key="KeyX" id="shoot">
          Score
        </Button>
        <Button data-key="KeyC">Climb</Button>
      </div>
    </div>
  )
}
function Transport() {
  return (
    <div className="transport floating" role="group" aria-label="Playback">
      <div id="foulBanner" role="status" hidden></div>
      <div id="review">
        <Button id="back5" title="Back five seconds (←)" aria-label="Back five seconds">
          −5s
        </Button>
        <span id="replayTag" hidden>
          Replay
        </span>
        <span id="elapsed">0:00</span>
        <RangeControl id="seek" label="Elapsed match time" min={0} max={0} step={0.001} />
        <Button id="ahead5" title="Forward five seconds (→)" aria-label="Forward five seconds">
          +5s
        </Button>
        <Button id="goLive" title="Return to the live match (End)">
          Live
        </Button>
      </div>
      <div className="scrub">
        <Button id="play" aria-label="Play match" title="Play or pause (Space)" disabled>
          <PlaybackIcon />
        </Button>
        <Button id="reset" title="Restart match (R)" aria-label="Restart match">
          <Restart />
        </Button>
        <div id="status">
          <b id="action">Preload</b>
          <span id="detail"></span>
        </div>
        <Rate />
      </div>
    </div>
  )
}
function Guide() {
  return (
    <dialog id="setup">
      <div className="heading">
        <h1>Driving Atoll</h1>
        <Button id="close" aria-label="Close">
          <Close />
        </Button>
      </div>
      <p>
        Atoll takes Coral off the carpet at the front, scores from its left side and climbs from the
        rear. In Live drive you steer. Hold G to fetch the nearest loose Coral. Hold X to line up on
        the nearest open Branch and score, or Z to line up and wait. With no Coral aboard, X takes
        the nearest Algae and then shoots it into the net or the processor, whichever is closer.
      </p>
      <p>
        With six robots, Auto runs by itself and Live drive starts at Teleop. Turn traffic off to
        drive from the first second. Every match at the same seed repeats exactly.
      </p>
      <Shortcuts />
    </dialog>
  )
}
export function Simulator() {
  return (
    <>
      <WorkspaceBar />
      <main>
        <div className="stage">
          <div id="scene" aria-label="Reefscape field">
            <div id="loading" role="status">
              <span></span>Loading Atoll and the field…
            </div>
            <div id="decisions" aria-hidden="true"></div>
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
      <Guide />
    </>
  )
}
