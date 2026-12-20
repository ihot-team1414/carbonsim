import { Button, Kbd } from '../../../shared/ui/components'
import { useSyncExternalStore } from 'react'
import { Gamepad2, Play, Camera, X } from 'lucide-react'
import { store } from '../../../shared/ui/store'
import { L1, L2, H, DRIVE_SPEED } from '../motion'

const icons = { GameController: Gamepad2, Play, Camera }
const num = (v: number) => v.toFixed(2)
const speedLabel = num(DRIVE_SPEED) + ' m/s'
const guide = store({ title: 'Using Arm Lab', message: '' })
export const setGuide = (title: string, message = '') => guide.publish({ title, message })
const shortcuts: [string, keyof typeof icons, [string, string][]][] = [
  [
    'Live drive',
    'GameController',
    [
      ['Drive relative to the field', 'W A S D'],
      ['Rotate', 'Q E'],
      ['Hold for precision', 'Shift'],
      ['Preload or unload', 'P'],
      ['Change game piece', 'C'],
      ['Change pickup source', 'X'],
      ['Intake or score', 'Space'],
      ['Hybrid, middle or high', '1 2 3'],
      ['Toggle auto snap', 'G'],
      ['Cycle preferred routes', '4'],
      ['Toggle match traffic', '5'],
      ['Toggle passing assist', '9'],
      ['Toggle traffic predictions', '0'],
      ['Offset one feed or center it', '7'],
      ['Collect nearest dropped piece in Live', '8'],
      ['Aim at a node', '← ↑ ↓ →'],
      ['Run pickup and scoring', 'Enter'],
      ['Switch live drive and auto cycle', 'M'],
      ['Reset setup', 'R'],
      ['Cycle workspaces', 'Z'],
      ['Show or hide controls', '\\'],
      ['Move focus forward or back', 'Tab Shift+Tab'],
      ['Use a focused control', 'Enter'],
    ],
  ],
  [
    'Playback',
    'Play',
    [
      ['Play or pause', 'Space'],
      ['Step 0.1 seconds', '← →'],
      ['Step one second', '↓ ↑'],
      ['Slower or faster', '[ ]'],
      ['Loop auto cycle', 'L'],
      ['Rewind', 'R'],
      ['Previous Auto cycle', 'Shift+R'],
    ],
  ],
  [
    'Camera and layers',
    'Camera',
    [
      ['Cycle camera tracking', '6'],
      ['Cycle cameras', 'V'],
      ['Intake or grid view', 'I Y'],
      ['Reset view', 'H'],
      ['Zoom', '+ −'],
      ['Orbit, hold Shift to pan', 'J K U O'],
      ['Toggle joint labels', 'B'],
      ['Toggle game piece path', 'T'],
      ['Toggle drivetrain path', 'N'],
      ['Fullscreen', 'F'],
      ['Shortcuts or close', '? Esc'],
    ],
  ],
]

function Shortcuts() {
  return (
    <>
      {shortcuts.map(([title, symbol, rows]) => {
        const Icon = icons[symbol]
        return (
          <div className="shortcutGroup" key={title}>
            <h3>
              <Icon className="icon" />
              {title}
            </h3>
            {rows.map(([text, keys]) => (
              <div className="shortcut" key={text}>
                <span>{text}</span>
                <div className="keys">
                  {keys.split(' ').map((k, i) => (
                    <Kbd key={i}>{k}</Kbd>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      })}
    </>
  )
}
function Teaching() {
  return (
    <>
      <p>
        Auto cycle opens with a slow orbit. Click the sidebar icon or press <b>Backslash</b> for
        playback, scoring and driver controls. Tap the field or press <b>Space</b> to pause or play
        and <b>M</b> to take the controls in Live drive. Adjusting the camera suspends the orbit.
        Press <b>H</b> to follow the robot again. With reduced motion enabled, the demo starts
        paused and the camera stays steady.
      </p>
      <p>
        Drive with <b>WASD</b>, turn with <b>Q/E</b>, and hold Shift for fine adjustments. Choose
        Intake for a guided pickup, then drive with the piece folded inside the bumpers. Select a
        scoring location in the scene or the sidebar. If empty, selecting a node runs pickup and
        scoring together. Auto cycle starts from the current pose and works through the nodes
        available to 1414, choosing a new target after each score. Choose a preferred pickup with{' '}
        <b>X</b> or the source buttons. Auto ranks open nodes by points per estimated second,
        including travel, pickup and placement. Using TELEOP values, high, middle and hybrid score
        5, 3 and 2 points. Three consecutive nodes on a row make a 5-point link. Each piece can
        count once. A piece in the rollers is scored before changing sources. Press L to stop
        repeating after a lap.
      </p>
      <p>
        Auto tries your preferred pickup first. Passing assist can choose another approach to a
        blocked station. <b>Using</b> shows a temporary change. A low cube call always requests a
        throw. Picking a grid node fixes the destination and leaves the pickup open. In Live, you
        choose the pickup.
      </p>
      <h3>Read the scoreboard</h3>
      <p>
        With Match traffic and <b>Teammate scoring</b> both on, each team gets all three rows in
        three adjacent columns before play. Visits in earlier semifinals guide the assignment, with
        a fixed order to break ties. Press <b>Y</b> to see the team numbers above the grid. Only
        1414’s columns are selectable in Auto and Live. If you change Replay, Replace or either
        switch during a delivery, the next attempt uses the new plan. Scored pieces stay put.
      </p>
      <p>
        <b>Alliance grid</b> combines all three robots’ points and links. Partner scores are
        estimates. After a pickup and a sustained stop in the partner’s own column, the field
        chooses the compatible open node worth the most points, including any new link. Tracking
        data cannot confirm the piece or the score. This estimate can appear while a partner is
        outside 1414’s view. The driver still steers with delayed camera observations. Turn off
        Teammate scoring to use any column.
      </p>
      <p>
        <b>1414 scored</b> counts only our settled pieces in the current 135-second period. Avg and
        Last measure time between our scores, including retries. After two scores, Pace predicts our
        period total. When all nine nodes now assigned to 1414 hold settled pieces, the next Auto
        loop clears the grid. Without assignments, all 27 must be full. The clock and our count
        carry over. After the horn, a new period starts on the same grid. In Live or with Loop off,
        a full grid stays in place. Use <b>Shift + R</b> or Previous cycle to step back through up
        to six recent Auto plans, including retries. Reset setup clears the grid and restarts the
        clock.
      </p>
      <p>
        Drag to orbit, scroll to zoom, and right-drag to pan. The far end has a double substation
        with a cone and cube on separate shelves. The low chute is on the long side wall. In Live
        drive, approach either charge station end-on to climb. The black cable protector beside it
        lifts each axle in turn. Press <b>4</b> to cycle through Auto, Bump side, Clear side and
        Over station. The chosen route applies to trips across the blue community. Traffic can still
        force a detour. Choose a piece with <b>C</b>. The shoulder can unfold on a clear approach.
        It waits until the rear wheels leave the charge station. If another robot closes in, the arm
        can pull back while the chassis keeps steering. Overhead arm transfers are locked out.
      </p>
      <p>
        Match traffic starts on. Press <b>5</b> to toggle it. Open Camera to follow a team, park the
        camera or roam across the field. Pin to a driver station or a human player at either
        substation. Zoom changes the field of view while pinned. Press <b>6</b> to cycle through
        tracking options or <b>H</b> to return to 1414. Choose a 2023 championship match and a team
        to replace in the driver station. Selecting a red team mirrors the field so 1414 keeps its
        familiar controls. The other robots have estimated headings and representative mechanisms.
        Their tracks run forward and backward in a loop. Passing assist estimates positions and
        velocities from delayed, noisy camera frames. It checks possible paths and speeds every
        tenth of a second. With the route set to Auto, a blocked lane can send 1414 through a
        different passage. Press <b>0</b> to toggle the fading bumper tracks showing where nearby
        robots may turn or travel over the next 1.6 seconds. Turns, blind spots and unexpected stops
        can fool it. The five replay robots follow their recorded routes. Bumper contact can push
        both robots off course and make them spin. With the arm tucked, the driver can roll away
        from sustained side contact. The wheels can keep driving while the robot corrects its
        heading. In Live, <b>Q/E</b> overrides that correction. The robot checks alignment before
        gripping or scoring. Press <b>9</b> to turn off passing assist. In Live this gives you
        direct control. Auto finishes the current maneuver from its measured position and still
        responds to physical impacts. The nearest bumper gap appears below the grid.
      </p>
      <h3>1. Pick a target</h3>
      <p>
        The high and middle rows have cone poles on both sides and a cube shelf in the center.
        Either piece fits a hybrid bay. When traffic blocks a scoring route in Auto, 1414 can change
        its destination while carrying the piece. It weighs the drive, clearance, link bonus and the
        next trip out. A node you select stays fixed.
      </p>
      <p>
        In Auto with traffic, the ribbon behind the wheels shows where 1414 drove. The fading tip
        previews up to 0.4 seconds of steering. A change of passage or scoring node can redraw a
        longer stretch ahead. The 3D trail follows the piece from feed to settlement and the empty
        intake between feeds. Both use color to show speed, from cyan at rest toward red at{' '}
        {speedLabel}. Press N for the drivetrain path and T for the game piece path.
      </p>
      <p>
        In Auto cycle, open Camera and select Top. Press <b>0</b> to toggle traffic predictions.
        Each fading band shows the next 1.6 seconds of estimated motion. The band changes width as
        the chassis rotates relative to its direction of travel. Blind spots can hide a robot
        entirely. Pause and scrub to compare a prediction with what happened next.
      </p>
      <p>
        There are 27 scoring locations across the three sections. G toggles automatic selection of
        the closest compatible lane. Press 3 for high, 2 for mid or 1 for hybrid. P preloads a
        piece. I follows the intake, Y frames all nine columns and H restores the camera. Press ?
        for all shortcuts.
      </p>
      <h3>2. Try the equations</h3>
      <p>
        In Kinematics, start with forward kinematics. Add up the joint angles to find tool pitch.
        Then switch to inverse kinematics and ask for a grip point. What would happen to stability
        if we took the other elbow solution?
      </p>
      <p>
        Lengths from the STEP assembly are {num(L1)} m and {num(L2)} m. The shoulder sits{' '}
        {H.toFixed(3)} m above the carpet. X runs toward the grid, Y is up and Z crosses the lanes.
        Positive angles turn counterclockwise in side view.
      </p>
      <h3>3. Plan a route</h3>
      <p>
        Swerve follows a continuous spline. The planner rounds the route around the field barriers
        and minimizes acceleration between samples. It tests different timings for the chassis turn
        while driving. A wide bend can keep full speed. A tight bend needs sideways acceleration
        equal to speed squared divided by radius, so the robot can use less acceleration to speed
        up. Inspect the speed chart in Dynamics and compare it with real match tracking. The planner
        slows the drive to respect speed, acceleration and motor limits. A pure sideways correction
        stays straight. The shoulder can start opening several metres before the stop. As the
        chassis turns and slows, the wrist can reach farther beyond the bumpers. The arm waits for
        all four wheels to clear the ramps. The controller checks the projected path of the gripper
        and piece against the field and nearby robots. It can brake and fold back if the gap closes.
        It also checks motor loads and wheel support. The base stops for pickup contact and scoring.
        Small setbacks are preserved. If the pose is unreachable the chassis moves closer. Planning
        compares different wrist pitches and checks between poses. If a transfer is blocked,
        weighted A* searches nearby joint angles. The planner trims extra turns and rounds clear
        corners with cubic splines. Direct arm moves use smooth acceleration and braking ramps with
        a steady speed in between. It compares the time and joint travel needed to reach, place,
        release and fold. Once the rollers clear, the base can leave while the arm finishes folding.
        Points count when the piece settles. For floor pickups, drive around the piece and press
        Space. The closest point on the pickup circle gives the approach heading. Swerve turns on
        the way and makes space if a corner would hit the piece. Find best pickup distance compares
        reaches at 1 cm intervals. It estimates arm time under load and adds a small penalty for
        total joint travel. This is a local search over candidate poses.
      </p>
      <h3>4. Follow the throw</h3>
      <p>
        Cones arrive tip-first at the low chute. For a low cube pickup, the player throws downfield
        as soon as the pass is called. The cube can bounce and settle before 1414 gets there. The
        robot adjusts its approach as it observes the landing. If a pass is blocked or missed and
        cannot be recovered, the player throws a fresh cube. Earlier cubes that stayed in bounds
        remain on the carpet. Any robot can knock them away, even after they stop. In Live, nudge a
        floor cube with the bumper. Let it settle and press Space to collect it. Open Feed alignment
        and use Replay seed to repeat the run or Shuffle run to start a new one.
      </p>
      <p>
        Press 7 to offset a feed by 32 cm. Once contact begins, this applies to the next piece. Use
        Feed alignment for smaller offsets. The roller model checks overlap, compression and
        traction. If a cone falls to the carpet, Auto can replan from its resting position. In Live,
        press Space to retrieve it.
      </p>
      <p>
        Try a loaded reversal in Live drive. Press <b>P</b> to preload, drive sideways, then brake.
        Watch the elbow keep moving and swing back. Compare this with a cable crossing. In Auto,
        slow the replay to ¼× and watch the joint angles as the chassis stops.
      </p>
      <h3>5. Follow a release</h3>
      <p>
        In Dynamics, select Cone or Cube, then Replay release. Change exit speed while keeping the
        arm motion fixed. A cube can bounce and roll along a shelf. A cone can catch one edge of the
        pole, spin around the cap, or miss it. Drag the vertical speed chart to step through the
        collision. Look for a change of sign when the cube rebounds.
      </p>
      <h3>6. Take it to code</h3>
      <p>
        Ask your coding agent to implement forward kinematics with SI units, then test the inverse
        by sending its answer back through the forward function. Include both elbow solutions and
        unreachable targets. On hardware, use measured encoder offsets, closed-loop control and
        tested velocity, acceleration and current limits.
      </p>
      <h3>Model limits</h3>
      <p>
        Five damped springs respond to drive acceleration, steering, bumps and payload. Each joint
        can flex up to 2°. The mount can sway up to 1.45° and twist up to 1.05°. Flex fades during
        pickup and release. The spring rates, friction, roller slip, masses and gear reductions are
        estimates.
      </p>
      <p>
        Incoming cubes tumble in three dimensions and can hit the guardrail and simplified replay
        robots. The light cube has no effect on their paths. Seed zero keeps the fixed overhead
        launch for classroom comparisons. A missed throw can keep bouncing. Drops from the shelf,
        missed chute cones and scoring releases use planar contacts. The simulator assumes no wheel
        slip and omits contact between neighboring pieces, electrical transients, motion after wheel
        lift and full game rules. The height setting applies to the robot. The lab can show invalid
        poses for discussion. Never send these samples directly to motors.
      </p>
      <p>
        Based on the supplied Final Robot Assembly and FIRST’s{' '}
        <a
          href="https://www.firstinspires.org/resource-library/frc/archived-game-documentation#2023"
          target="_blank"
          rel="noreferrer"
        >
          2023 field CAD
        </a>{' '}
        and{' '}
        <a
          href="https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf#page=26"
          target="_blank"
          rel="noreferrer"
        >
          game manual
        </a>
        . Each grid has nine columns at a 22″ pitch. The charge stations tilt with the position of
        the wheels using an estimated restoring force. The low chute feeds the cone down a 35° ramp
        into a waiting intake. On a shelf or the floor, the intake moves over the upright cone. The
        cone enters tip-first, flattens between the rollers and turns with the wrist. A cube feeds
        into the side pocket between a front roller and a rear roller. The chassis turns to keep the
        same intake face toward the piece. Intake view follows compression and release. The elastic
        response is illustrative.
      </p>
    </>
  )
}
export function Guide() {
  const { title, message } = useSyncExternalStore(guide.subscribe, guide.read)
  return (
    <dialog
      id="manual"
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close()
      }}
    >
      <div className="heading">
        <h1>{title}</h1>
        <Button
          aria-label="Close guide"
          id="close"
          onClick={(e) => e.currentTarget.closest('dialog')?.close()}
        >
          <X className="icon" />
        </Button>
      </div>
      <div id="article">
        {message ? <p>{message}</p> : title === 'Keyboard shortcuts' ? <Shortcuts /> : <Teaching />}
      </div>
    </dialog>
  )
}
