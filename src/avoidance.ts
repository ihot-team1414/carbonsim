// Predict the clearance of two oriented square bumpers on all four separating
// axes. A negative value means overlap. Distances are in metres.
import { BUMPER, clamp, extent, smooth, type Pose } from './kinematics'
import { type Base, dynamics, type Twist } from './physics'
import {detours} from './trafficSpline'
import { fieldClear } from './navigation'
import type { Request, Phase } from './motion'

const { abs, cos, sin, hypot, min, max } = Math
export const otherHalf=.41
export type Robot=Base & {vx:number;vz:number}
export type Forecast=(seconds:number)=>Robot[]
export function clearance(a:Base,b:Base,half=BUMPER) {
 const dx=b.x-a.x,dz=b.z-a.z
 const overlap=abs(cos(a.yaw-b.yaw))+abs(sin(a.yaw-b.yaw))
 const axis=(yaw:number)=>max(abs(dx*cos(yaw)+dz*sin(yaw)),abs(dx*sin(yaw)-dz*cos(yaw)))
 return max(axis(a.yaw)-half-otherHalf*overlap,axis(b.yaw)-otherHalf-half*overlap)
}
export function trafficRisk(robot:Base,others:Base[]){
  let worst=1
  for(const b of others) {
    if(abs(robot.x-b.x)>2.3||abs(robot.z-b.z)>2.3)continue
    worst=min(worst,clearance(robot,b))
  }
  return worst
}
function deformation(leg:Phase,start:number,delay:number,bend:number,offset:number){
 const end=leg.end+delay,span=end-start
 const a=leg.at(start),b=leg.at(leg.end)
 const dx=b[3]-a[3],dz=b[4]-a[4],scale=bend/max(.001,hypot(dx,dz))
 // A degree-six offset and a quintic change of clock preserve pose, speed
 // and acceleration at both joins. Yaw follows its own planned swerve turn.
 const progress=(t:number)=>clamp((t-start)/span,0,1)
 const clock=(t:number)=>t-delay*smooth(progress(t))
 const at=(t:number):Pose=>{
   const u=progress(t),v=u+offset*u*(1-u)
   const d=scale*(4*v*(1-v))**3
   const q=leg.at(t-delay*smooth(u))
   return [q[0],q[1],q[2],q[3]-dz*d,q[4]+dx*d]
 }
 const speed=(t:number)=>{
   if(t<=start)return leg.speed(t)
   if(t>=end)return leg.speed(leg.end)
   const a=at(t-.0001),b=at(t+.0001)
   return hypot(b[3]-a[3],b[4]-a[4])/.0002
 }
 return {...leg,at,speed,end,yaw:(t:number)=>leg.yaw(clock(t)),avoidance:{bend,delay}}
}

export function routeTraffic(predict:Forecast,cursor=0,extra=0):NonNullable<Request['coordinate']>{
 return (leg,config,clear,rest)=>{
  const start=max(leg.start,cursor),span=leg.end-start
  if(span<.95 || !['To pickup','Drive','Return'].includes(leg.name))return leg
  const a=leg.at(start),b=leg.at(leg.end)
  if(hypot(a[3]-b[3],a[4]-b[4])<1.35)return leg
  const dt=.04
  const dwell=leg.name==='Drive'?2.48:config.source==='low'?config.piece==='cone'?2.25:2.58:config.source==='high'&&config.piece==='cone'?3.9:2.38
  const frames:Robot[][]=[]
  const frame=(i:number)=>frames[i]??=predict(start+i*dt)
  const target={x:b[3],z:b[4],yaw:leg.yaw(leg.end)}
  function dockGap(end:number){
    let gap=1
    for(let i=Math.round((end-start)/dt);i*dt<end-start+dwell;i+=2)gap=min(gap,trafficRisk(target,frame(i)))
    return gap
  }
  let closest=1,when=0
  function gap(path:Phase,cutoff:number){
    let result=1
    for(let i=0;start+i*dt<path.end;i++){
      const t=start+i*dt,q=path.at(t),yaw=path.yaw(t)
      if(path!==leg && !clear(q,yaw))return -Infinity
      const d=trafficRisk({x:q[3],z:q[4],yaw},frame(i))
      if(path===leg && d<closest){closest=d;when=i*dt/span}
      result=min(result,d)
      if(result<cutoff)return result
    }
    return result
  }
  const baseline=min(gap(leg,-Infinity),dockGap(leg.end))
  if(baseline>.11 && !(extra && leg.name==='To pickup'))return leg
  let best=leg,bestGap=extra&&leg.name==='To pickup'?-1:baseline
  function tryRoute(p:Phase,dock:number){
    const risk=min(dock,gap(p,bestGap))
    if(risk<=bestGap)return false
    let peak=0,margin=risk
    for(let t=start+.005;t<p.end;t+=.01){
      const q=p.at(t),yaw=p.yaw(t)
      if(!clear(q,yaw))return false
      const h=.005,lo=p.at(t-h),hi=p.at(t+h)
      if(hypot(hi[3]-2*q[3]+lo[3],hi[4]-2*q[4]+lo[4])>5.7*h*h)return false
      const left=p.yaw(t-h),right=p.yaw(t+h)
      const f=dynamics(config,leg.loaded,lo,q,hi,h,yaw,(right-left)/(2*h),(right+left-2*yaw)/(h*h))
      if(f.usage>.997||abs(right+left-2*yaw)>8.01*h*h)return false
      peak=max(peak,f.usage)
      margin=min(margin,trafficRisk({x:q[3],z:q[4],yaw},predict(t)))
    }
    if(margin>bestGap){best={...p,peak};bestGap=margin}
    return bestGap>=.042
  }
  // Test spatial alternatives at the original arrival time first. A
  // blocked destination also needs a later, clear manipulation window.
  const offset=clamp((.5-when)*3,-.75,.75)
  // Only when the through-route is blocked, check later departure
  // slots from a folded stop. Never insert a stop into moving traffic.
  function launch(){
    if(!rest||(cursor>0&&cursor>rest.start-.84))return false
    const q=rest.at(rest.start)
    const origin={x:q[3],z:q[4],yaw:rest.yaw(rest.start)}
    for(let i=0;i<65;i++){
      const delay=i*dt
      const t=rest.start+delay
      if(trafficRisk(origin,frame(i))<.05)break
      if(i%4||leg.name==='To pickup'&&delay<extra)continue
      const dock=dockGap(rest.end+delay)
      if(dock<.04)continue
      const base={...rest,end:rest.end+delay,at:(t:number)=>rest.at(t-delay),speed:(t:number)=>rest.speed(t-delay),yaw:(t:number)=>rest.yaw(t-delay)}
      for(const bend of [.45,-.45,.85,-.85,0]){
        const p=deformation(base,t,0,bend,0)
        if(tryRoute({...p,avoidance:{bend,delay:base.end-leg.end,fromRest:true}},dock))return true
      }
    }
    return false
  }
  for(const delay of [0,.18,.36,.59,.88,1.23,1.65,2.15,2.75,3.5,4.4]){
    if(delay===2.75&&launch())return best
    if(leg.name==='To pickup'&&delay<extra)continue
    const dock=dockGap(leg.end+delay)
    if(dock<=bestGap||dock<.035)continue
    if(delay<span*.65)for(const bend of [.42,-.42,.84,-.84,1.28,-1.28,1.7,-1.7,2.1,-2.1]){
      for(const skew of abs(offset)>.18?[0,offset]:[0]){
        if(tryRoute(deformation(leg,start,delay,bend,skew),dock))return best
      }
    }
    if(span+delay>1.8){
      const build=detours(leg,start,delay,predict,otherHalf)
      for(const bias of [0,1.55,-1.55,3,-3]){
        if(tryRoute(build(bias),dock))return best
      }
    }
    if(delay>0 && delay<span*.65 && tryRoute(deformation(leg,start,delay,0,0),dock))return best
  }
  // A corner may still graze the chosen curve in a narrow lane.
  // Refine locally in both field axes with zero derivatives at the joins.
  if(bestGap<.035 && bestGap>-.28){
    const initial=best,end=initial.end,dock=dockGap(end)
    let at=start,low=1
    for(let i=0;start+i*dt<end;i++){
      const t=start+i*dt,q=initial.at(t)
      const g=trafficRisk({x:q[3],z:q[4],yaw:initial.yaw(t)},frame(i))
      if(g<low){low=g;at=t}
    }
    if(dock>.015)for(const range of [1.35,.88,1.9]){
      const from=max(start,at-range),until=min(end,at+range)
      if(until-from<.65)continue
      for(let j=0;j<12;j++){
        const angle=Math.PI*j/6,ox=cos(angle),oz=sin(angle)
        for(const amount of [.07,.16,.29,.46]){
          const point=(t:number):Pose=>{
            const q=initial.at(t)
            if(t<=from||t>=until)return q
            const u=(t-from)/(until-from)
            const d=amount*(4*u*(1-u))**3
            return [q[0],q[1],q[2],q[3]+d*ox,q[4]+d*oz]
          }
          const speed=(t:number)=>{
            if(t<=from||t>=until)return initial.speed(t)
            const a=point(t-.0001),b=point(t+.0001)
            return hypot(b[3]-a[3],b[4]-a[4])/.0002
          }
          if(tryRoute({...initial,at:point,speed,avoidance:{bend:amount,delay:end-leg.end,...initial.avoidance}},dock))return best
        }
      }
    }
  }
  return best
 }
}

// Live steering assist chooses a nearby velocity, still subject to the
// driver model's current, acceleration and wall limits. Idle never creeps.
export function steer(robot:Base,twist:Twist,command:Twist,predict:Forecast):Twist {
  const v=hypot(command.vx,command.vz)
  if(!v)return command
  const future=Array.from({length:10},(_,i)=>predict(.1*(i+1)))
  let best=Infinity,out=command
  for(const scale of [1,.6,.22,0])for(const a of [0,.32,-.32,.66,-.66,1.08,-1.08,1.48,-1.48]){
    if(!scale&&a)break
    const vx=scale*(cos(a)*command.vx-sin(a)*command.vz)
    const vz=scale*(sin(a)*command.vx+cos(a)*command.vz)
    let penalty=(1-scale)**2+.55*a*a
    let {x,z,yaw}=robot,u=twist.vx,w=twist.vz
    for(const bots of future){
      const k=min(1,.54/max(.0001,hypot(vx-u,vz-w)))
      u+=(vx-u)*k;w+=(vz-w)*k
      x+=.1*u;z+=.1*w;yaw+=.1*command.omega
      const risk=max(0,.18-trafficRisk({x,z,yaw},bots))
      if((a||scale!==1)&&!fieldClear(x,z,extent(yaw)))penalty+=1
      penalty+=risk*risk*6
    }
    if(!penalty)return command
    if(penalty<best){best=penalty;out={vx,vz,omega:command.omega}}
  }
  return out
}
