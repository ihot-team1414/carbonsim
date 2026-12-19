import {expect,test} from 'bun:test'
import { Match, endBase } from '../src/2023/match'
import {defaults,minReach,plan,startingBase} from '../src/2023/motion'
import {recoverPiece,resumeSource,retryCone} from '../src/2023/recovery'

for(const source of ['low','high','floor'] as const)for(const piece of ['cone','cube'] as const){
  test(`${source} ${piece} stays at the measured landing until recaptured and scores exactly once`,()=>{
    for (const feedError of [-.35,-.32,.32,.35]){
      const c={...defaults,source,piece,feedError,col:piece==='cone'?2:1,distance:minReach(piece)}
      const miss=plan(c,{mode:'cycle',...startingBase(c)})
      const m=new Match()
      expect(miss.missed).toBeTrue()
      expect(miss.total).toBeGreaterThanOrEqual(miss.capture!.settled)
      expect(miss.phases.some(ph=>ph.loaded || ph.name==='Release')).toBeFalse()
      for(let t=0;t<miss.total;t+=.02) {
        const s=miss.sample(t)
        expect(s.held).toBeFalse()
        expect(s.drawForce).toBe(0)
        expect([...s.cargo,...s.q,s.roll,s.cargoYaw].every(Number.isFinite)).toBeTrue()
      }
      m.record(miss)
      expect(m.points).toBe(0)
      const landing=miss.sample(miss.total)
      const goal=recoverPiece(miss)
      const recovery=piece==='cone'?retryCone(miss,goal):plan(goal,{mode:'cycle',...endBase(miss)})
      expect(recovery.c.loose).toBe(goal.loose)
      expect(recovery.missed).toBeFalse()
      for(const t of [0,recovery.intakeStart*.5,recovery.intakeStart]){
        const before=recovery.sample(t)
        for(let i=0;i<3;i++)expect(before.cargo[i]).toBeCloseTo(landing.cargo[i],6)
        expect(before.roll).toBeCloseTo(landing.roll,6)
        expect(before.cargoYaw).toBeCloseTo(landing.cargoYaw,6)
      }
      for(let i=0;i<5;i++)expect(recovery.sample(0).q[i]).toBeCloseTo(landing.q[i],7)
      expect(recovery.sample(recovery.grab).held).toBeTrue()
      expect(recovery.sample(recovery.free).held).toBeFalse()
      m.record(recovery)
      m.record(recovery)
      expect(m.points).toBe(5)
      const next=resumeSource(goal)
      expect(next.loose).toBeUndefined()
      expect(next.feedError).toBe(0)
      expect(next.source).toBe(c.source)
    }
  })
}
test('a reduced height limit does not cause a roller impulse at the shelf',()=>{
  const p=plan({...defaults,source:'high',limit:1.70})
  for(let t=p.intakeStart-.18;t<p.grab+.01;t+=.001)expect(p.forces(t).roller.usage).toBeLessThan(1)
})
