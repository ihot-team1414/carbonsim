import {test, expect} from 'bun:test'
import {Match,idOf} from '../src/2023/match'
import {defaults,plan,ROLLER_RADIUS,sourcePoint} from '../src/2023/motion'
import {cubePickup} from '../src/2023/pieceMotion'

test('the powered rollers lift the cube off its support before the wrist reaches the pocket',()=>{
 const powered=cubePickup(.32,.071),idle=cubePickup(.32,.071,0)
 for(const t of [.13,.17,.20]) {
  expect(powered(t).lift).toBeGreaterThan(0)
  expect(idle(t).lift).toBe(0)
 }
 expect(powered(.2).lift).toBeGreaterThan(.02)
 expect(powered(.2).travel).toBeGreaterThan(.092)
 for(const source of ['low','high','floor'] as const){
   const p=plan({...defaults,piece:'cube',col:1,source})
   const y=sourcePoint(p.c)[1]
   const s=p.sample(p.intakeStart+.2)
   expect(s.cargo[1]).toBeGreaterThan(y+.02)
   expect(s.drawForce).toBeGreaterThan(0)
   expect(p.sample(p.capture!.contact).cargo[1]).toBeCloseTo(y, 8)
   expect(p.sample(p.grab).cargo[1]).toBeGreaterThan(y + 0.025)
   expect(p.sample(p.grab - 1e-5).cargo[1]).toBeCloseTo(p.sample(p.grab).cargo[1], 6)
   expect(p.sample(p.grab).insertion).toBe(1)
 }
})
test('launch velocity is continuous with roller feed and contacts retain the exact landing in match history',()=>{
 for(const piece of ['cone','cube'] as const)for(const row of [0,1,2]) {
   const p=plan({...defaults,piece,row,col:piece==='cone'?2:1})
   const dt=.00001,a=p.sample(p.free-dt),b=p.sample(p.free)
   const start=p.flight.at(0)
   expect((b.cargo[0]-a.cargo[0])/dt).toBeCloseTo(start.vx,3)
   expect((b.cargo[1]-a.cargo[1])/dt).toBeCloseTo(start.vy,3)
   expect((a.rollerAngle-b.rollerAngle)*ROLLER_RADIUS/dt).toBeCloseTo(p.flight.exitSpeed,3)
   for(let t=p.drop;t<p.free+.1;t+=.003)expect(p.forces(t).roller.usage).toBeLessThan(1)
   expect(p.flight.impacts).toBeGreaterThan(0)
   const m=new Match()
   m.record(p)
   const {cargo,roll}=p.sample(p.total)
   const landing=m.scores.get(idOf(p.c))!.landing!
   expect(landing).toEqual({cargo,roll,printFrame:p.printFrame})
   if (piece==='cube') expect(Math.hypot(...landing.printFrame!)).toBeCloseTo(1,8)
   expect(p.settled).toBeLessThanOrEqual(p.total)
   if(piece==='cube'&&row===0) {
     // The tuned launch is close to center but still records the actual rebound.
     expect(Math.abs(cargo[0]-p.goal.x)).toBeGreaterThan(.001)
     expect(Math.abs(cargo[0]-p.goal.x)).toBeLessThan(.01)
   }
 }
})
test('a speed experiment can miss and never earns points, while the standard plan compensates for a shallow launch',()=>{
 const miss=plan(defaults,{mode:'cycle',exitSpeed:0.3})
 const m=new Match()
 m.record(miss)
 expect(miss.flight.scored).toBeFalse()
 expect(m.points).toBe(0)
 expect(m.scores.size).toBe(0)
 const compensated=plan({...defaults,gap:.1524})
 expect(compensated.flight.scored).toBeTrue()
 expect(compensated.flight.at(0).x).toBeLessThan(compensated.goal.x)
})
