import type { RobotSpec } from '../../../shared/robot'
import { team125 } from './team125'
import { team695 } from './team695'
import { team971 } from './team971'
import { team1561 } from './team1561'
import { team1727 } from './team1727'
import { team2614 } from './team2614'
import { team2910 } from './team2910'
import { team2930 } from './team2930'
import { team3494 } from './team3494'
import { team6036 } from './team6036'

export const robots: Readonly<Record<string, RobotSpec>> = {
  125: team125,
  695: team695,
  971: team971,
  1561: team1561,
  1727: team1727,
  2614: team2614,
  2910: team2910,
  2930: team2930,
  3494: team3494,
  6036: team6036,
}
