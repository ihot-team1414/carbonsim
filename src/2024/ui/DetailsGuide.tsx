import {
  Button,
  NativeSelect,
  NativeSelectOption,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  Kbd,
} from '../../../shared/ui/components'
import { useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { Close } from '../../../shared/ui/icons'
import { defaultLimits } from '../../../shared/physics'
import { clockText } from '../../../shared/ui'
import { store } from '../../../shared/ui/store'
import { SHOOTER } from '../notes'
import type { Frame } from '../replay'
import { counter } from '../scout'
import { roleName, strategies, strategyNames } from '../strategy'
import { FieldDiagram } from './FieldDiagram'
import { describe, lineup, policies, trialDownload } from './details'

const topics = ['Match', 'Policies', 'Vision', 'Physics', 'Rules', 'Results'] as const
const snapshot = store<{ frame: Frame; reviewing: boolean } | null>(null)
export function showFrame(frame: Frame, reviewing: boolean) {
  // Populate the modal before showModal chooses its initial focus.
  flushSync(() => snapshot.publish({ frame, reviewing }))
}

export function DetailsGuide() {
  const content = useSyncExternalStore(snapshot.subscribe, snapshot.read)
  const [topic, choose] = useState<(typeof topics)[number]>('Match')
  const [filter, setFilter] = useState('all')
  const body = useRef<HTMLDivElement>(null)
  const select = (next: typeof topic) => {
    choose(next)
    if (body.current) body.current.scrollTop = 0
  }
  const frame = content?.frame
  const description = frame && describe(frame)
  return (
    <dialog
      id="simulationGuide"

      aria-labelledby="guideTitle"
      onClose={() => select('Match')}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const { left, top, right, bottom } = e.currentTarget.getBoundingClientRect()
        if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom)
          e.currentTarget.close()
      }}
    >
      <div className="guideHead">
        <h1 id="guideTitle">Simulation details</h1>
        <span id="guideTime">
          {content &&
            `${content.reviewing ? 'Replay' : 'Match'} ${content.frame.matchNumber} · ${clockText(Math.floor(content.frame.time + 1e-8))}`}
        </span>
        <Button
          id="guideClose"
          aria-label="Close simulation details"
          onClick={(e) => e.currentTarget.closest('dialog')?.close()}
        >
          <Close />
        </Button>
      </div>
      <div className="guideTopics" role="group" aria-label="Simulation topics">
        {topics.map((name) => (
          <Button
            key={name}
            autoFocus={name === 'Match'}
            aria-controls={'guide' + name}
            aria-pressed={name === topic}
            onClick={() => select(name)}
          >
            {name === 'Vision' ? 'Sensing' : name}
          </Button>
        ))}
      </div>
      <div
        ref={body}
        className="guideBody"
        tabIndex={0}
        role="region"
        aria-label="Simulation topic"
      >
        <section id="guideMatch" hidden={topic !== 'Match'}>
          {frame && <FieldDiagram frame={frame} />}
          <div className="guideRead">
            <h2 id="guideJob">
              {frame &&
                `1414 · ${frame.liveDrive ? 'Live drive' : roleName(frame.home.tactic, frame.home.role)}`}
            </h2>
            <p id="guideChoice">{description?.choice}</p>
            <p id="guideScout">{description?.scout}</p>
          </div>
          <p id="guideConfig">{description?.config}</p>
          <p className="guideCaption">
            The map shows actual positions. The robots plan from their own observations and team
            calls.
          </p>
        </section>
        <section id="guidePolicies" hidden={topic !== 'Policies'}>
          <h2>How the alliance chooses a play</h2>
          <p>
            A policy tells a robot what to do with the information it has. The lineup assigns jobs.
            Each robot then decides whether to collect, pass, shoot or defend.
          </p>
          <div id="guideCounters">
            {strategies.map((key) => (
              <div key={key}>
                <h3>{strategyNames[key]}</h3>
                <p>{lineup[key]}</p>
                <small>
                  Preferred against {strategyNames[strategies.find((s) => counter[s] === key)!]}
                </small>
              </div>
            ))}
          </div>
          <h3>When to switch</h3>
          <p>
            Adaptive starts with two passers. The scout looks for repeat trips, loaded runners and a
            guard on the rail. It gives the relay until 44 seconds elapsed to start a burst. Three
            or four goals can earn another attempt if the team is within 18 points.
          </p>
          <p>
            A switch waits for a fresh read, a team call and a safe handoff. The scout compares Note
            points over time and can try another lineup if scoring stalls. Live drive holds the
            lineup. At 123 seconds the team commits to the finish. The rival keeps its opening
            strategy throughout.
          </p>
          <h3>Who takes a loose Note?</h3>
          <p>
            Across all three strategies, an empty robot can chase a visible delivery. It weighs turn
            time, speed toward the Note, who can get there first, the trip home and the value of
            denying an amplified shot. A guard with an active mark stays on defense. A stalled chase
            expires.
          </p>
          <p>
            If the rail stays clear for 1.65 seconds, either alliance’s guard can make a supply run.
            A runner heading into the gap calls the guard back before midfield. Once across, the
            guard finishes the trip, passes home and returns to the rail.
          </p>
          <p>
            In our Double passing relay, the receiver can request the clearer side of midfield or
            ask the passer to carry the Note past a crowd. If deliveries dry up, cleanup searches
            farther out and can cycle to the Source. A robot can plan its next pickup before it
            finishes the first one, but it can only hold one Note at a time.
          </p>
          <h3>When to spend the charge</h3>
          <p>
            With passers assigned, our scorer wants one clean shot loaded and three more Notes near
            the Speaker. An incoming pass counts if it should land there within two seconds. Seeing
            the same Note on the floor only counts once.
          </p>
          <p>
            If no supply appears within 1.7 seconds and more than 19 seconds remain, the scorer can
            shoot for two points, save the charge and find a replacement. The first clean look
            starts a timer. After eight seconds with two suppliers or twelve with one, the next
            ready shot starts the burst. With less than 14 seconds left, the scorer can activate
            immediately. For manual timing, press <Kbd>B</Kbd>.
          </p>
          <h3>How we tuned the roles</h3>
          <p>
            In offline self-play, we changed one job at a time while keeping the other robots’
            settings fixed. We tested three variations per job on both colors against the other two
            lineups. We ranked them by points earned before foul awards minus the rival’s final
            score. The simulated pilots can switch tactics during play. Their underlying settings
            stay fixed.
          </p>
        </section>
        <section id="guideVision" hidden={topic !== 'Vision'}>
          <h2>What the robots know</h2>
          <p id="guideSensors">{description?.sensors}</p>
          <h3>Camera and odometry</h3>
          <p>
            A standard camera covers 7.5 m, captures 20 frames per second and delivers each frame 80
            ms later. A pilot knows its own motion and bumper contact locally. It estimates where
            other robots are going from recent sightings. The fading bands show predicted space for
            the full bumper width.
          </p>
          <h3>Reading a pass</h3>
          <p>
            1414 uses two consecutive 3D sightings to estimate velocity. It accounts for gravity,
            bounce and roll to time the approach with its front intake. A floor sighting replaces
            the prediction. A deflection can send the Note somewhere else.
          </p>
          <p id="guideForecast">{description?.forecast}</p>
          <h3>Team calls</h3>
          <p>
            <b>Noisy</b> sends up to five reports per second per channel. One in ten drops on
            average. Delivery takes 180–480 ms and reported locations can drift by 15 cm per axis. A
            call expires after 900 ms. Two teammates can choose the same Note before they hear each
            other.
          </p>
          <p>
            <b>Instant</b> removes radio delay and error. <b>Classic</b> keeps the earlier
            coordination where dedicated passers leave cleanup to spot deliveries on camera. The
            scoreboard, charge and referee signals are public.
          </p>
          <h3>Drives and aim</h3>
          <p>
            1414 and P1 use the reference drivetrain. P2 has smaller motors, geared down, and its
            software aims less precisely. All three rivals have taller gearing and aim more
            precisely. Every robot has the same shooter. Standard rivals use the selected call mode.
            Overpowered rivals get instant calls and current field-wide motion and possession at
            each decision. They still have to drive, collect and score.
          </p>
        </section>
        <section id="guidePhysics" hidden={topic !== 'Physics'}>
          <h2>From a plan to a physical result</h2>
          <div className="guideMeasures">
            <div>
              <strong>30 Hz</strong>Decisions
            </div>
            <div>
              <strong>120 Hz</strong>Physics
            </div>
            <div>
              <strong id="guideSpeed">{defaultLimits.maxSpeed} m/s</strong>Drive limit
            </div>
          </div>
          <h3>Driving through a pickup</h3>
          <p>
            The planner fits a cubic B-spline through clear lanes and budgets speed for curvature,
            acceleration and braking. The drive follows the planned velocity and corrects position
            errors. When the curve cannot clear the field, it uses waypoints. Local steering aligns
            the intake or finishes a dock.
          </p>
          <h3>Swerve and contact</h3>
          <p>
            Motor torque, battery voltage, the grip of each tyre, walls and other bumpers determine
            actual movement. A robot can lean, tip and fall. The home offense can change lanes
            before a predicted block or break away after a hit. It can feint along the rail, cut
            underneath the Stage or roll around a moving guard.
          </p>
          <p>
            High wheel torque with little forward motion builds a stall timer. After 0.34 s of
            sustained load the pilot can back out toward free space. Statistics shows the simulated
            wheel current and torque for each robot.
          </p>
          <h3>Shooting on the move</h3>
          <p>
            Encore intakes at the front and shoots from the rear. Rollers fold the soft Note up into
            the shooter, and four spinning shafts throw it. How it leaves depends on how it sat. The
            robot only predicts that. Its solver accounts for chassis velocity, rotation, the feed
            delay, drag and gravity. It checks eight variations before committing. Seven or eight
            clear paths give a Clear look, five or six give Tight, and fewer give Risky. The preview
            shows the intended flight.
          </p>
          <h3>Measured geometry and estimates</h3>
          <p>
            The robot mesh, wheel positions and sector-gear pivot come from Team 1414’s CAD. Field
            dimensions and truss locations come from FIRST drawings. Simplified collision shapes
            keep the simulation fast. Bumper padding, mass, grip, foam stiffness, motors, gearing,
            the claws on the hook and the shape of a loaded chain are estimates.
          </p>
          <p id="guideMechanism">{`A pickup takes about ${SHOOTER.intakeSeconds * 1000} ms and a feed about ${SHOOTER.feedSeconds * 1000} ms, measured in the engine. The flywheels run at up to ${SHOOTER.maxSpeed} m/s, and a Note leaves at no more than 12 m/s. The robot steers the shooter by turning its chassis and tilting the arm about the sector gear.`}</p>
          <a
            href="https://firstfrc.blob.core.windows.net/frc2024/FieldAssets/2024FieldDrawings.pdf"
            target="_blank"
            rel="noopener"
          >
            FIRST field drawings ↗
          </a>
        </section>
        <section id="guideRules" hidden={topic !== 'Rules'}>
          <h2>Scoring a 150-second match</h2>
          <p>
            Auto runs for 15 seconds, then Teleop runs for 135. The last 20 seconds are endgame.
            Each alliance has its own score, Amp charge and clock for amplification.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Goal</TableHead>
                <TableHead>Auto</TableHead>
                <TableHead>Teleop</TableHead>
                <TableHead>Amplified</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableHead>Speaker</TableHead>
                <TableCell>5</TableCell>
                <TableCell>2</TableCell>
                <TableCell>5</TableCell>
              </TableRow>
              <TableRow>
                <TableHead>Amp</TableHead>
                <TableCell>2</TableCell>
                <TableCell>1</TableCell>
                <TableCell>1</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <p>
            Two Amp goals bank a charge. In Teleop, activation lasts ten seconds or four Speaker
            goals, whichever comes first. A Speaker goal counts once all of the Note is through the
            opening, and an Amp goal once it lies in the pocket. Amp goals during a burst earn
            points without charging the next one.
          </p>
          <h3>Where the Notes come from</h3>
          <p>
            Each Source has a chute with three bays in the diagonal wall. In Teleop a human player
            lets go of a Note as a robot approaches, and it slides down onto the carpet. If a robot
            or a Note is in the way, the player waits or uses another bay. A Source shares 45 Notes
            with at least 1.5 seconds between them. Scored Notes take about 12 seconds to return.
          </p>
          <h3>Three zones</h3>
          <p>
            <b>Home Wing and midfield.</b> In Teleop either permits a shot or pass home. In Auto
            keep some bumper in your Wing to send a Note back into it. Crossing fully beyond center
            and touching a rival or its staged Wing Note risks a penalty.
          </p>
          <p>
            <b>Opponent Wing.</b> With any bumper inside, carry out or make a short pass to
            midfield. A legal second touch can send it home. An illegal transfer costs two points,
            then seven per repeat by that robot. The referee tracks actual releases, floor rolls and
            pushes.
          </p>
          <h3>Defense and protected space</h3>
          <p>
            Contact at the opposing Amp or Source costs five points. The opponent’s Podium is
            protected before endgame. Protect elevated opponents on their Stage and avoid contact in
            their entire Stage during endgame. A Stage violation costs ten. Pinning beyond five
            seconds draws a penalty. A guard must give space to reset the count.
          </p>
          <h3>Finish and limitations</h3>
          <p>
            Leaving the starting area in Auto earns two points. At the horn a park earns one and a
            climb earns three while the chain alone carries the robot. Encore hooks the chain and
            its shooter motors pull it up. The simulator omits Trap, Harmony, Spotlight,
            Coopertition, ranking points, cards and subjective intent or damage calls.
          </p>
          <a
            href="https://firstfrc.blob.core.windows.net/frc2024/Manual/2024GameManual.pdf"
            target="_blank"
            rel="noopener"
          >
            FIRST game manual ↗
          </a>
        </section>
        <section id="guideResults" hidden={topic !== 'Results'}>
          <h2>How do pass forecasts affect scoring?</h2>
          <p>
            We ran 48 starting setups under four policies for a total of 192 simulated games. Each
            setup kept the same seed, alliance color, starting job and rival strategy. Scores
            include penalties, with 1414’s alliance first. These runs used the older model with
            scripted intakes and a much faster shooter. Scores are lower on the physics engine, and
            nobody has rerun the comparison.
          </p>
          <div className="heading">
            <h3>Matched starts</h3>
            <NativeSelect
              id="trialFilter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              aria-label="Results by opponent"
            >
              <NativeSelectOption value="all">All opponents</NativeSelectOption>
              {strategies.map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {strategyNames[k]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Policy</TableHead>
                <TableHead>Wins</TableHead>
                <TableHead>Mean score</TableHead>
                <TableHead>Full boosts</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              id="guideTrials"
              data-highlight={frame?.passVision === 'area' ? 'area' : 'adapt'}
            >
              {policies(filter).map((row) => (
                <TableRow key={row.key} data-policy={row.key}>
                  <TableCell>{row.label}</TableCell>
                  <TableCell>{row.wins}</TableCell>
                  <TableCell>{row.score}</TableCell>
                  <TableCell>{row.boosts}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="guideCaption">
            A full boost means four amplified Speaker goals. Each row uses the same starts.
          </p>
          <h3>Only 1414 can time the catch</h3>
          <p>
            The last two rows use the same adjusted relay. In the final row, all five other robots
            only get the approximate landing area. Across 48 starts our average margin rose by 9.0
            points. We won three more games against Single + defense and four fewer against Note
            stealing. Our team intercepted 24 of 1,557 passes, down from 47 of 1,550.
          </p>
          <h3>Why the handoff matters</h3>
          <p>
            The adjusted relay lets our receiver request a safer drop or a carry. Across all 48
            starts, it recovered six wins compared with steals alone. It helped most against two
            passers and cost us two wins against Single + defense.
          </p>
          <h3>Where the relay breaks down</h3>
          <p>
            Using the previous forecasts and adjusted relay, opponents took 583 of the 2,178 passes
            we launched from the opponent Wing (26.8%) and 118 of 1,950 elsewhere (6.1%). They
            eventually scored 655 of the 699 distinct Notes they took from our passes.
          </p>
          <h3>How to read the numbers</h3>
          <p>
            1414 started Adaptive with Noisy calls. Cleanup openings faced Overpowered vision and
            the two passer openings faced Standard. The rivals kept their opening plays. Colors
            share seeds and the results informed tuning. These results apply to these simulated
            matchups.
          </p>
          <p>
            Match traffic comes from six simulated pilots. We used public match video and scorecards
            to study real cycling patterns. Individual passes and paths here are generated during
            play.
          </p>
          <a id="guideDownload" href={trialDownload} download="interceptions2024.csv">
            Download all 192 games (CSV)
          </a>
          <a
            href="https://www.thebluealliance.com/match/2024cmptx_f1m2"
            target="_blank"
            rel="noopener"
          >
            Einstein Final 2 video and scorecard ↗
          </a>
        </section>
      </div>
    </dialog>
  )
}
