import { test, expect } from 'bun:test'
import { Driver } from '../src/2023/drive'
import { fieldClear } from '../src/2023/navigation'
import { BUMPER, GRID, defaults, extent, laneZ, plan } from '../src/2023/motion'
import { stations, terrainPose } from '../src/2023/terrain'

test('the cable lane crosses the protector in both directions and clears the station guards', () => {
  for(const source of ['low','high','floor'] as const)
    for (let i=0;i<9;i++){
      const section=Math.floor(i/3)-1,col=i%3
      const piece=col===1?'cube':'cone'
      const c={...defaults,source,section,col,piece,passage:'bump'} as const
      const p=plan(c,{mode:'cycle',x:GRID-BUMPER,z:laneZ(section,col),yaw:0})
      const hits=new Set<string>()
      for(let t=0;t<=p.total;t+=.01){
        const {q,yaw,speed}=p.sample(t)
        if(!fieldClear(q[3],q[4],extent(yaw)))throw Error('Station guard in route '+i)
        const pose=terrainPose(q[3],q[4],yaw)
        if(pose.surface==='cable bump'){
          expect(speed).toBeGreaterThan(0)
          hits.add(t<p.grab?'out':'back')
        }
        expect(pose.surface).not.toBe('charge station')
      }
      expect(hits.size).toBe(2)
      expect(p.flight.scored).toBe(true)
    }
})
test('Live drive can cross both protectors, lifting each axle in order',()=>{
  for(const {x} of stations){
    const robot=new Driver()
    robot.pose={x:x-1.3,z:-2,yaw:0}
    const keys=new Set(['KeyD'])
    let up=false,down=false
    for(let i=0;i<120 && robot.pose.x<x+1;i++){
      robot.step(defaults,keys,1/120)
      const pose=terrainPose(robot.pose.x,robot.pose.z,robot.pose.yaw)
      if(pose.pitch>.02)up=true
      if(up&&pose.pitch<-.02)down=true
    }
    expect(down).toBe(true)
    expect(robot.pose.x).toBeGreaterThan(x+.8)
    expect(terrainPose(robot.pose.x,robot.pose.z,0).height).toBe(0)
  }
})
