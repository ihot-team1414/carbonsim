// The bench alone can combine fields, pieces and robots from different years.
import { season as powerUp } from '../2018/game'
import { season as deepSpace } from '../2019/game'
import { season as rapidReact } from '../2022/game'
import { reefStand } from '../2025/reef'
import { barge, bargeJoints, netSensors, processor, processorSensors } from '../2025/targets'
import { season as rebuilt } from '../2026/game'

export const seasonsByYear = {
  '2018': powerUp,
  '2019': deepSpace,
  '2022': rapidReact,
  '2026': rebuilt,
}

export const seasons = Object.values(seasonsByYear)

// Practice fixtures can use the same geometry without bringing a match clock
// or season rules into the bench.
export const practiceFields = {
  ...seasonsByYear,
  '2025': { name: 'Reef stand', field: reefStand },
  '2025-net': { name: 'Barge Net', field: barge, joints: bargeJoints, sensors: netSensors },
  '2025-processor': { name: 'Processor', field: processor, sensors: processorSensors },
}
