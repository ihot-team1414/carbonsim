// Lines are performed as whole sentences. The caller rotates alternatives
// between cycles, and uses redirections only when a plan actually changes.
export const lines: Record<string, string> = {
  square: 'Square up a little.',
  slideLeft: 'Little bit left.',
  slideRight: 'Just a touch right.',
  back: 'Back it up a hair.',
  closer: 'A little closer.',
  align: 'Right bumper will line you up.',
  keys: 'Shift to line up.',
  quiet: 'Ease off, the arm’s got it.',
  stop: 'You can stop there.',
  place: 'You’re good to score.',
  high: 'Arm up high.',
  mid: 'Set the arm to mid.',
  stow: 'Let’s stow first.',
  switchCone: 'Switch to cone mode.',
  switchCube: 'Switch to cube mode.',
  release: 'Left bumper to score.',
  pickupCone: 'That cone’s lined up.',
  pickupCube: 'That cube’s right there.',
  intake: 'Straight in from here.',
  single: 'A cone from the single works.',
  good: 'That was clean.',
  nice: 'Nice one, bro.',
  next: 'Yep, that’s in.',
  yes: 'Perfect.',
  miss: 'Ah, just missed. You’re fine.',
  reset: 'No worries, let’s reset.',
  blocked: 'No open spot for that one. You can drop it.',
  full: 'Grid’s full. Let’s stay out of their way.',
  endgame: 'Thirty seconds. Keep an eye on the ramp.',
  return: 'Let’s head back to balance.',
  dock: 'Hold X to balance.',
  dockKeys: 'Hold Z to balance.',
  dockPS: 'Hold square to balance.',
  approach: 'You’ve got room on the ramp.',
  climb: 'Easy up the ramp.',
  balance: 'Let it settle.',
  stable: 'We’re level. Nice.',
  keep: 'Right there is good.',
  late: 'Five seconds. Just hold.',
  hurry: 'Five seconds left.',
  time: 'Ten seconds.',
  easy: 'Ease up for the ramp.',
  bump: 'Little bump coming up.',
  finish: 'Let’s score this one and head back.',
  straight: 'Hold there while the arm comes up.',
  pickupLeft: 'Look just to your left.',
  pickupRight: 'Just off to your right.',
  ahead: 'Straight ahead of you.',
  behind: 'It’s behind you now.',
  nextSingle: 'Let’s get a cone at the single.',
  nextDoubleCone: 'Cone at the double, inside.',
  nextDoubleCube: 'Cube at the double, outside.',
  altSingle: 'Single station’s good for a cone.',
  altDoubleCone: 'Inside shelf for a cone.',
  altDoubleCube: 'Outside shelf for a cube.',
  changeSingle: 'Wait, let’s grab a cone from the single.',
  changeDoubleCone: 'Actually, take the inside cone at the double.',
  changeDoubleCube: 'Wait, grab the outside cube at the double.',
  wrongCone: 'Hang on, we need a cone for that link.',
  wrongCube: 'Wait, a cube finishes that link.',
  againCone: 'I’d drop it and grab the cone.',
  againCube: 'I’d swap that out for a cube.',
  insistCone: 'I’d still go for the cone.',
  insistCube: 'I’d stick with the cube.',
  wantCone: 'One cone closes that link.',
  wantCube: 'Just a cube left for that link.',
  stickCone: 'Let’s stay on the cone.',
  stickCube: 'Let’s stick with the cube.',
  acceptCone: 'Yeah, we can work with the cone.',
  acceptCube: 'Okay, keep the cube. That works.',
  agreeCone: 'Oh, the cone gets us a link too.',
  agreeCube: 'Actually, that cube makes a link too.',
  link: 'That’ll finish the link.',
  linkClose: 'Those five points would put us ahead.',
  madeLink: 'There’s our link. Nice.',
  linked: 'That’s five more for the link.',
  watchWall: 'You’re on the wall. Give it a little room.',
  waitCross: 'Let them through, then go behind.',
  cross: 'Wait a sec, they’re cutting across.',
  aroundLeft: 'Wait, go around on the left.',
  aroundRight: 'Actually, you’ve got room on the right.',
  slipLeft: 'Left side’s open now.',
  slipRight: 'There’s a gap on the right.',
  boxed: 'Both sides are tight. Hang back a sec.',
  open: 'Okay, you’re clear now.',
  gone: 'They moved. Go straight through.',
  clearLane: 'Wait, take the clear lane by the loading zone.',
  cableLane: 'Let’s go around over the cable.',
  deckLane: 'Actually, the ramp’s open. Take it slow.',
  waitGrid: 'That spot’s busy. Give them a second.',
  straighten: 'Try backing off and coming in straight.',
  clearance: 'Back up a little, then line up again.',
}
for (const piece of ['Cone', 'Cube']) {
  for (const [zone, location] of [
    ['Near', 'near side'],
    ['Mid', 'midfield'],
    ['Far', 'far side'],
  ]) {
    for (const lane of ['Left', 'Center', 'Right']) {
      const key = piece + zone + lane
      const where = location + ', ' + lane.toLowerCase()
      lines['next' + key] = piece + ', ' + where + '.'
      lines['alt' + key] = where + ', for a ' + piece.toLowerCase() + '.'
      lines['change' + key] = 'Wait, try the ' + piece.toLowerCase() + ', ' + where + '.'
    }
  }
}
for (const [index, row] of ['high', 'mid', 'low'].entries()) {
  for (let n = 1; n <= 9; n++) {
    const id = index * 9 + n
    const piece = index === 2 ? '' : n % 3 === 2 ? 'Cube, ' : 'Cone, '
    lines['node' + id] = piece + 'column ' + n + ', ' + row + '.'
    lines['direct' + id] = 'Let’s go ' + row + ', column ' + n + '.'
    lines['redirect' + id] = 'Wait, try column ' + n + ', ' + row + ' instead.'
  }
}
