import { cubeContact } from './cubeContact'
import { coneContact } from './coneContact'
import { clamp, CUBE_FEED, feedLength, objectRoll, ROLLER_RADIUS, smooth, type Piece } from './kinematics'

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

type Goal={x:number;y:number;rest:number}
export function releaseMotion(piece:Piece,row:number,goal:Goal,grip:{x:number;y:number;pitch:number},exitSpeed=piece==='cube'?.72:.65) {
  const roll=objectRoll(piece,grip.pitch)
  const dx=sin(roll),dy=-cos(roll)
  const input={row,gridX:goal.x-[1.009,.577,.205][row],x:grip.x,y:grip.y,roll,vx:dx*exitSpeed,vy:dy*exitSpeed,omega:0,goalX:goal.x,goalY:goal.y,rest:goal.rest}
  const contact=(piece==='cube'?cubeContact:coneContact)(input)
  const length=feedLength(piece)
  // During withdrawal the wrist follows its axial quintic. Let the rollers
  // lag slightly, then drive through the last part of the stroke. This term
  // is zero at both endpoints with derivative v_exit at separation. The
  // outgoing velocity is continuous even though the wrist comes to rest.
  function eject(elapsed:number,seconds:number) {
    const u=clamp(elapsed/seconds,0,1)
    const lag=exitSpeed*seconds*u**4*(1-u)
    const travel=length*smooth(u)-lag
    // After separation the rollers coast down smoothly over 80 ms.
    const coast=.08, a=clamp((elapsed-seconds)/coast,0,1)
    const runout=coast*exitSpeed*(a-a**3+.5*a**4)
    const body=elapsed<seconds?{x:grip.x-dx*lag,y:grip.y-dy*lag,roll}:contact.at(elapsed-seconds>=contact.duration-1e-9?contact.duration:elapsed-seconds)
    return {...body,insertion:clamp(1-travel/length,0,1),angle:(travel+runout)/ROLLER_RADIUS}
  }
  return {...contact,eject,exitSpeed}
}
