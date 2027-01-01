import { zebraMatches } from '../../src/2023/zebra'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz } from '../../src/2023/fieldLayout'
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024 } from '../../src/2024/game'
import { LENGTH, WIDTH } from '../../src/2024/field'
// Where robots drive: recorded 2023 matches and simulated 2024 ones.
import { writeFileSync } from 'node:fs'
await loadPhysics()
const r = (v: number) => Math.round(v * 1000) / 1000
const a: number[][] = []
for (const m of zebraMatches)
  for (let i = 0; i < 6; i++) {
    const path: number[] = []
    for (let t = 0; t < m.period / 2; t += 0.02) {
      const p = m.pose(i, t)
      path.push(r(p.x - cx), r(p.z - cz), r(p.yaw))
    }
    a.push(path)
  }
writeFileSync('tracks-2023.json', JSON.stringify(a))
const b: number[][] = []
for (const seed of [3, 11, 27, 51, 77]) {
  const g = new Game2024({ seed })
  const paths: number[][] = [[], [], [], [], [], []]
  for (let t = 0; t < 135; t += 0.02) {
    g.step(0.02)
    ;[g.robot, ...g.peers]
      .slice(0, 6)
      .forEach((p: any, i) => paths[i].push(r(p.x - LENGTH / 2), r(p.z - WIDTH / 2), r(p.yaw)))
  }
  b.push(...paths)
}
writeFileSync('tracks-2024.json', JSON.stringify(b))
console.log(a.length, a[0].length / 3, b.length, b[0].length / 3)
