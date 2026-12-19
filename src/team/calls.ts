// Each clip stands alone so an urgent correction can replace a stale call.
export const lines: Record<string, string> = {
  go: "Preload up! Let's go!",
  center: 'Middle bay!',
  left: 'Left bay!',
  right: 'Right bay!',
  link: "That's a link. Finish it!",
  home: 'Hustle back! Go, go!',
  square: 'Square up!',
  slideLeft: 'Slide left!',
  slideRight: 'Slide right!',
  back: 'Back it up!',
  closer: 'Closer!',
  align: 'Right bumper! Line up!',
  quiet: 'Off the sticks!',
  stop: 'Stop! Hold!',
  place: 'Place it now!',
  high: 'Arm high!',
  mid: 'Arm mid!',
  stow: 'Stow it!',
  switchCone: 'Switch to cone!',
  switchCube: 'Switch to cube!',
  release: 'Left bumper! Score!',
  pickupCone: 'Get that cone!',
  pickupCube: 'Get that cube!',
  doubleCone: 'Cone! Double station, inside!',
  doubleCube: 'Cube! Double station, outside!',
  single: 'Cone at the single!',
  intake: 'Straight in!',
  gotCone: 'Cone in! Go!',
  gotCube: 'Cube in! Go!',
  clear: 'Clear the grid!',
  good: "It's in! Move!",
  next: 'Scored! Go, go!',
  miss: 'Missed it! Reset!',
  blocked: 'Grid blocked! Check your options!',
  endgame: 'Thirty seconds! Finish this cycle!',
  return: 'Back to the ramp! Now!',
  dock: 'Hold X! Stay on it!',
  dockKeys: 'Hold Z! Stay on it!',
  dockPS: 'Hold square! Stay on it!',
  approach: 'Make room! Here we go!',
  climb: "We're up! Stay on it!",
  balance: 'Let it level!',
  stable: 'Balanced! Hold!',
  keep: 'Stay right there!',
  late: 'Five seconds! Hold!',
  hurry: 'Five seconds! Get up there!',
  time: 'Ten seconds!',
  coming: 'One more trip! Hustle!',
  easy: 'Ramp ahead!',
  pass: 'Traffic! Watch it!',
  bump: 'Cable bump!',
  finish: 'Last piece! Make it count!',
  straight: 'Lined up! Hold!',
  keys: 'Hold shift! Line up!',
  got: "Got it! Let's move!",
  caught: 'Turn and burn!',
  final: 'Ramp, now!',
  low: 'Keep it low!',
  changed: 'New target!',
  pickupLeft: 'Piece on your left!',
  pickupRight: 'Piece on your right!',
  ahead: 'Straight ahead!',
  behind: 'Turn back for it!',
  nextSingle: 'Next cone, single station!',
  nextDoubleCone: 'Next cone, double station!',
  nextDoubleCube: 'Next cube, double station!',
}
for (const piece of ['Cone', 'Cube']) {
  for (const [zone, location] of [
    ['Near', 'near side'],
    ['Mid', 'midfield'],
    ['Far', 'far side'],
  ]) {
    for (const lane of ['Left', 'Center', 'Right']) {
      lines['next' + piece + zone + lane] =
        'Next ' + piece.toLowerCase() + '! ' + location + ', ' + lane.toLowerCase() + '!'
    }
  }
}
for (const [index, row] of ['high', 'mid', 'hybrid'].entries()) {
  for (let n = 1; n <= 9; n++) {
    const piece = index === 2 ? '' : n % 3 === 2 ? 'Cube, ' : 'Cone, '
    lines['node' + (index * 9 + n)] = piece + 'column ' + n + ', ' + row + '!'
  }
}
