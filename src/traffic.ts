import { trafficRisk,routeTraffic, type Forecast, type Robot } from './avoidance'
import { FIELD_CENTER_X } from './fieldLayout'
import {idOf,type Match} from './match'
import { plan, type Plan, type Request, type Pose } from './motion'
import { zebraMatches } from './zebra'

export type Recording=typeof zebraMatches[number]
export type Team=Recording['teams'][number]
export const matchLabel=(m:Recording)=>'Einstein '+m.match.split('_sf')[1].split('m')[0]

// Keep 1414 on the teaching field's blue end. For a red substitution,
// reflect the entire recording in the centre line and swap both colours.
// No simulator state can change an individual robot's position or clock.
export function replay(match:Recording,replace:number){
  const slot=match.teams.findIndex(t=>t.team===replace)
  if(slot<0)throw Error('Team is not in the selected match.')
  const mirror=match.teams[slot].alliance==='red'
  const indices=match.teams.map((_,i)=>i).filter(i=>i!==slot)
  const teams:Team[]=indices.map(i=>{
    const {team,alliance}=match.teams[i]
    return {team,alliance:mirror?(alliance==='blue'?'red':'blue'):alliance}
  })
  const at:Forecast=seconds=>indices.map(i=>{
    const p=match.pose(i,seconds)
    return mirror?{...p,x:2*FIELD_CENTER_X-p.x,vx:-p.vx,yaw:Math.PI-p.yaw}:p
  })
  return {match,replace,teams,mirror,at}
}
// Preserve the unfinished stow during an optional wait at the grid.
export function yieldBrake(hold:Request['brake'],q:Pose,yaw:number,end:number){
 const stop=hold?.final??q
 const phase={name:'Yield',loaded:false,start:0,end,peak:hold?.phase.peak??0,
   at:(t:number)=>hold&&t<hold.phase.end?hold.phase.at(t):stop,yaw:()=>yaw,speed:()=>0}
 return {phase,final:stop,vx:0,vz:0,omega:0}
}

// Start each recording in a clear feeding window. Every robot shares one
// epoch. The mirrored SF6 loading zone is occupied at the blue opening.
const openings: Record<string,number> = {
  '2023cmptx_sf4m1':60.5, '2023cmptx_sf5m1':49.25, '2023cmptx_sf8m1':51,
  '2023cmptx_sf9m1':77.25, '2023cmptx_sf10m1':67.25, '2023cmptx_sf12m1':71, '2023cmptx_sf13m1':43.75
}
export class Traffic{
 now:number
 private epoch:number
 private peers?:Robot[]
 readonly replay:ReturnType<typeof replay>
 constructor(readonly enabled=false,match=zebraMatches[0],replace=match.teams[0].team){
   this.replay=replay(match,replace)
   this.epoch=this.now=openings[match.match]??(this.replay.mirror?25.75:7.5)
 }
 start(p:Plan,cursor=0,auto?:Match){
  if(!this.enabled)return p
  const epoch=this.now-cursor
  const predict:Forecast=t=>this.replay.at(epoch+t)
  const coordinate=routeTraffic(predict,cursor)
  // Retain the exact prefix of an active detour when changing replays.
  const previous=cursor>0?p.req.coordinate:undefined
  let next=plan(p.c,{...p.req,predict,coordinate:previous?(leg,c,clear,rest)=>
    coordinate(leg.start<cursor?previous(leg,c,clear,rest):leg,c,clear,rest):coordinate})
  if(!cursor){
    let gap=pathGap(next,this.replay.at,epoch)
    if(gap.min<.022 || (p.c.passage==='auto' && next.total-p.total>2.4)){
      const tried=new Set<string>()
      for(let i=0;i<6;i++){
        const slowest=next.phases.filter(s=>s.avoidance).sort((a,b)=>b.avoidance!.delay-a.avoidance!.delay)[0]
        const name=gap.min<.022?(gap.time<next.grab?'To pickup':'Drive'):slowest?.name
        if(!name)break
        const lane=[1,2,3].find(n=>!tried.has(name+n))
        if(!lane)break
        tried.add(name+lane)
        try {
          const candidate=plan(p.c,{...p.req,predict,coordinate,lanes:{...next.req.lanes,[name]:lane}})
          const score=pathGap(candidate,this.replay.at,epoch)
          if(score.min>=.022 ? gap.min<.022||candidate.total<next.total : score.min>gap.min){
            next=candidate;gap=score
          }
          if(gap.min>=.022 && next.total-p.total<2.4)break
        }catch { /* a guard may rule out the centre corridor */ }
      }
    }
    // An Auto driver can change the goal when a partner is scoring
    // there. Explicit driver requests always retain their intended node.
    if(auto && (gap.min<.015 || next.total-p.total>3.5)){
      const {q,yaw}=p.sample(0)
      const choices=auto.choices(p.c,{x:q[3],z:q[4],yaw})
      let value=gap.min<.015?-Infinity:auto.gain(next.c).total/next.settled
      const tested=new Set([idOf(p.c)])
      for(const option of choices){
        if(option.rate<value*.9 || tested.size>10)break
        const id=idOf(option.config)
        if(tested.has(id))continue
        tested.add(id)
        try{
          const other=plan(option.config,{...p.req,predict,coordinate})
          const score=pathGap(other,this.replay.at,epoch)
          const rate=option.gain.total/other.settled
          if(score.min>=.015 && rate>value){
            value=rate;next=other;gap=score
            if(other.total<p.total+2.4)break
          }
        }catch {continue}
      }
    }
    if(gap.min<.015 && p.req.mode==='cycle' && p.phases.some(s=>s.name==='To pickup')){
      // An early arrival at the station can put the loaded robot into
      // oncoming traffic. Try a different approach and release window.
      for(const delay of [.36,.88,1.65,2.75,4.4]){
        try{
          const other=plan(p.c,{...p.req,predict,coordinate:routeTraffic(predict,0,delay)})
          const score=pathGap(other,this.replay.at,epoch)
          if(score.min>gap.min){gap=score;next=other}
          if(gap.min>=.015)break
        }catch{continue}
      }
    }
    if(gap.min<.015 && auto){
      // A partner may be crossing both the intended node and its exit
      // lane. Try the other passages to the scoring end for a new target.
      const {q,yaw}=p.sample(0)
      for(const option of auto.choices(p.c,{x:q[3],z:q[4],yaw}).slice(0,5)){
        for(const lane of [1,2,3])try{
          const other=plan(option.config,{...p.req,predict,lanes:{Drive:lane,'To pickup':lane},coordinate})
          const score=pathGap(other,this.replay.at,epoch)
          if(score.min>gap.min){gap=score;next=other}
          if(gap.min>=.015)break
        }catch{continue}
        if(gap.min>=.015)break
      }
    }
    // Test alternate openings before committing to a blocked lane.
    // The recording continues at its original speed during a hold.
    if(gap.min<.015&&p.req.mode==='cycle' && (!p.req.brake||p.req.brake.phase.name==='Retract')){
      const {q,yaw}=p.sample(0)
      const base={x:q[3],z:q[4],yaw}
      for(let j=1;j<=9;j++){
        const wait=.62*j
        let open=true
        for(let d=wait-.62;d<=wait+.01;d+=.05)
          if(trafficRisk(base,this.replay.at(epoch+d))<.03)open=false
        if(!open)break
        const hold=p.req.brake
        const brake=yieldBrake(hold,q,yaw,wait+(hold?.phase.end??0))
        try{
          const other=plan(p.c,{...p.req,predict,brake,coordinate})
          const score=pathGap(other,this.replay.at,epoch)
          if(score.min>gap.min){gap=score;next=other}
          if(gap.min>=.015)break
        }catch{continue}
      }
    }
  }
  this.epoch=epoch
  return next
 }
 timeAt(t:number){return this.epoch+t}
 // Called only after verifying the prepared plan starts at this replay time.
 startPrepared(){this.epoch=this.now}
 sample(t:number){
  if(!this.enabled)return
  this.now=this.timeAt(t)
  return this.peers=this.replay.at(this.now)
 }
 predict:Forecast=t=>this.replay.at(this.now+t)
 advance(dt:number){
  if(!this.enabled)return
  this.now+=dt
  return this.peers=this.predict(0)
 }
 get poses(){return this.enabled?this.peers:undefined}
}

export function pathGap(p:Plan,at:Forecast,epoch:number){
  let min=1,time=0
  for(let t=0;t<=Math.max(p.total,Number.isFinite(p.settled)?p.settled+1.28:0);t+=.02){
    const {q,yaw}=p.sample(t)
    const g=trafficRisk({x:q[3],z:q[4],yaw},at(epoch+t))
    if(g<min){min=g;time=t}
  }
  return {min,time}
}
