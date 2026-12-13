import { cubeContact } from './cubeContact'
import { coneContact } from './coneContact'
import {
  clamp,
  CONE_HEIGHT,
  CUBE_FEED,
  CUBE_GAP,
  feedLength,
  objectRoll,
  ROLLER_RADIUS,
  smooth,
  type Piece,
} from './kinematics'
import { draw } from './variation'

const gravity = 9.80665
const {sin,cos, min, max} = Math

// The cube enters perpendicular to the plane of the wrist. The front and rear
// rollers pull in the same direction at the two patches. Symmetric loads leave
// one free coordinate until lift. Integrate in the field frame so the support
// can push up on the shell while the intake is still descending.
export function cubePickup(seconds:number,mass:number,traction=1) {
  const n=Math.ceil(seconds*1000)
  const dt=seconds/n
  const samples=[{lift:0,travel:0,force:0}]
  let lift=0, speed=0,travel=0
  const gap=(u:number)=>CUBE_FEED*(1-smooth(u))
  // A speed-controlled roller spins up before the rounded shoulders touch.
  // Wheel travel includes slip. It is independent of the measured grip depth.
  const run=(u:number)=>.94*smooth(clamp(u/.23,0,1))*smooth(clamp((1-u)/.32,0,1))
  for(let i=1;i<=n;i++) {
    const u=i/n, before=gap((i-1)/n), after=gap(u)
    const wristSpeed=(after-before)/dt
    const surface=run((i-.5)/n)
    travel+=surface*dt
    // The first 24 mm approach the free skin. Approximate both roller
    // normals with a compliant spring, capped as the air redistributes.
    const squeeze=clamp(CUBE_FEED-before+lift-.024,0,.032)
    const limit=traction*300*squeeze
    const slip=surface+wristSpeed-speed
    const force=clamp(mass*slip/dt,-limit,limit)
    speed+=(force/mass-gravity)*dt
    lift+=speed*dt
    // Unilateral constraints at the floor/shelf and the end of the pocket.
    if(lift<=0){lift=0;speed=max(0,speed)}
    if(lift>=after){lift=after;speed=min(speed,wristSpeed)}
    samples.push({lift,travel,force})
  }
  return (time:number)=>{
    const f=clamp(time/dt,0,n),i=Math.min(Math.floor(f),n-1),u=f-i
    const a=samples[i],b=samples[i+1]
    return {lift:a.lift+(b.lift-a.lift)*u,travel:a.travel+(b.travel-a.travel)*u,force:a.force+(b.force-a.force)*u}
  }
}

type Goal = { x: number; y: number; rest: number }

function rollerRelease(
  piece: Piece,
  row: number,
  roll: number,
  requested: number | undefined,
  seed: number,
) {
  const nominal = piece === 'cube' ? 0.72 : 0.65
  if (!seed || requested !== undefined)
    return { speed: requested ?? nominal, omega: 0, travelRatio: 1 }

  // For the shallow high post approach, tighten the feed as the projected
  // opening narrows. Reserve a wall thickness beyond the post (coneContact).
  const highPost = piece === 'cone' && row === 0
  const margin = highPost ? clamp((0.073 * cos(roll) - 0.022 - 0.004) / 0.012, 0, 1) : 1
  // Estimate slip independently at the two patches. Compensate the tread
  // speed for the average loss across deliveries.
  const loss = margin * (piece === 'cube' ? 0.22 : highPost ? 0.12 : 0.18) // m/s per patch
  const a = draw(seed, 300),
    b = draw(seed, 301)
  const tread = nominal + loss / 2
  const speed = tread - (loss * (a + b)) / 2
  // Differential feed turns the cube across the width of the pocket.
  // The compliant cone tip transmits less spin, especially on the high post.
  const spin = piece === 'cube' ? loss / CUBE_GAP : margin * (highPost ? 0.1 : 0.7)
  return { speed, omega: (a - b) * spin, travelRatio: tread / speed }
}

export function releaseMotion(
  piece: Piece,
  row: number,
  goal: Goal,
  grip: { x: number; y: number; pitch: number },
  exitSpeed?: number,
  seed = 0,
) {
  const roll = objectRoll(piece, grip.pitch)
  const { speed, omega, travelRatio } = rollerRelease(piece, row, roll, exitSpeed, seed)
  const dx = sin(roll),
    dy = -cos(roll)
  const input = {
    row,
    gridX: goal.x - [1.009, 0.577, 0.205][row],
    x: grip.x,
    y: grip.y,
    roll,
    vx: dx * speed,
    vy: dy * speed,
    omega,
    goalX: goal.x,
    goalY: goal.y,
    rest: goal.rest,
  }
  // The cube center follows the pocket, the cone tip follows the shaft.
  // coneContact tracks the open base, so include its velocity about the tip.
  const pivot = piece === 'cone' ? CONE_HEIGHT : 0
  if (pivot && omega) {
    input.vx -= pivot * dy * omega
    input.vy += pivot * dx * omega
  }
  const contact = (piece === 'cube' ? cubeContact : coneContact)(input)
  const length = feedLength(piece)
  function eject(elapsed: number, seconds: number) {
    const u = clamp(elapsed / seconds, 0, 1)
    // The wrist withdraws along its quintic. Axial and angular lag both
    // vanish at each endpoint, with speed and omega at separation.
    const lag = speed * seconds * u ** 4 * (1 - u)
    const travel = length * smooth(u) - lag
    const insertion = clamp(1 - travel / length, 0, 1)
    // Include tread slip in wheel travel only. Coast down over 80 ms.
    const coast = 0.08,
      a = clamp((elapsed - seconds) / coast, 0, 1)
    const runout = coast * speed * (a - a ** 3 + 0.5 * a ** 4)
    const angle = ((travel + runout) * travelRatio) / ROLLER_RADIUS
    if (elapsed >= seconds) {
      const t = elapsed - seconds
      return {
        ...contact.at(t >= contact.duration - 1e-9 ? contact.duration : t),
        insertion,
        angle,
      }
    }
    const x = grip.x - dx * lag,
      y = grip.y - dy * lag
    if (!omega) return { x, y, roll, insertion, angle }
    const tilt = roll - omega * seconds * u ** 4 * (1 - u)
    return {
      x: x + pivot * (sin(tilt) - dx),
      y: y - pivot * (cos(tilt) + dy),
      roll: tilt,
      insertion,
      angle,
    }
  }
  return { ...contact, eject, exitSpeed: speed }
}
