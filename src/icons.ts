import Cube from '@phosphor-icons/core/assets/regular/cube.svg?raw'
import VectorThree from '@phosphor-icons/core/assets/regular/vector-three.svg?raw'
import Path from '@phosphor-icons/core/assets/regular/path.svg?raw'
import Pulse from '@phosphor-icons/core/assets/regular/pulse.svg?raw'
import Keyboard from '@phosphor-icons/core/assets/regular/keyboard.svg?raw'
import GameController from '@phosphor-icons/core/assets/regular/game-controller.svg?raw'
import SidebarSimple from '@phosphor-icons/core/assets/regular/sidebar-simple.svg?raw'
import CrosshairSimple from '@phosphor-icons/core/assets/regular/crosshair-simple.svg?raw'
import CaretDoubleDown from '@phosphor-icons/core/assets/regular/caret-double-down.svg?raw'
import CaretDoubleUp from '@phosphor-icons/core/assets/regular/caret-double-up.svg?raw'
import ArrowRight from '@phosphor-icons/core/assets/regular/arrow-right.svg?raw'
import ArrowLeft from '@phosphor-icons/core/assets/regular/arrow-left.svg?raw'
import ArrowUp from '@phosphor-icons/core/assets/regular/arrow-up.svg?raw'
import ArrowDown from '@phosphor-icons/core/assets/regular/arrow-down.svg?raw'
import CaretDown from '@phosphor-icons/core/assets/regular/caret-down.svg?raw'
import ArrowsOutSimple from '@phosphor-icons/core/assets/regular/arrows-out-simple.svg?raw'
import Minus from '@phosphor-icons/core/assets/regular/minus.svg?raw'
import Plus from '@phosphor-icons/core/assets/regular/plus.svg?raw'
import Play from '@phosphor-icons/core/assets/fill/play-fill.svg?raw'
import Pause from '@phosphor-icons/core/assets/fill/pause-fill.svg?raw'
import Repeat from '@phosphor-icons/core/assets/regular/repeat.svg?raw'
import ArrowCounterClockwise from '@phosphor-icons/core/assets/regular/arrow-counter-clockwise.svg?raw'
import ArrowClockwise from '@phosphor-icons/core/assets/regular/arrow-clockwise.svg?raw'
import FrameCorners from '@phosphor-icons/core/assets/regular/frame-corners.svg?raw'
import BookOpenText from '@phosphor-icons/core/assets/regular/book-open-text.svg?raw'
import X from '@phosphor-icons/core/assets/regular/x.svg?raw'
import SlidersHorizontal from '@phosphor-icons/core/assets/regular/sliders-horizontal.svg?raw'
import Perspective from '@phosphor-icons/core/assets/regular/perspective.svg?raw'
import StackSimple from '@phosphor-icons/core/assets/regular/stack-simple.svg?raw'
import Speedometer from '@phosphor-icons/core/assets/regular/speedometer.svg?raw'
import SquaresFour from '@phosphor-icons/core/assets/regular/squares-four.svg?raw'
const icons = {
  Cube,
  VectorThree,
  Path,
  Pulse,
  Keyboard,
  GameController,
  SidebarSimple,
  CrosshairSimple,
  CaretDoubleDown,
  CaretDoubleUp,
  ArrowRight,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  CaretDown,
  ArrowsOutSimple,
  Minus,
  Plus,
  Play,
  Pause,
  Repeat,
  ArrowCounterClockwise,
  ArrowClockwise,
  FrameCorners,
  BookOpenText,
  X,
  Perspective,
  SlidersHorizontal,
  StackSimple,
  Speedometer,
  SquaresFour,
}
export type IconName = keyof typeof icons
export const icon = (id: IconName) =>
  icons[id].replace('<svg ', '<svg class="icon" aria-hidden="true" ')
