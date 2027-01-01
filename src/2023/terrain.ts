import { stations } from './fieldLayout'
export { stations }
import { cos, sin } from '../../shared/physics/rigid/math'
import { modules, wheelbase, wheelRadius } from './physics'

const { abs, max, min, sqrt, PI } = Math
const rad = PI / 180

// GE-23321 deck, GE-23347 guards and GE-23341 feet in the field STEP, in metres.
export const deckHalf = 0.6096
export const halfWidth = 1.2192
export const deckHeight = 0.23335
export const maxTilt = 15 * rad
export const levelLimit = 2.5 * rad
// FE-00302 and GE-23501 share the same black HDPE cross-section.
export const cable = {
  minZ: 1.2602 - 3.984776,
  seamZ: 1.2602 - 2.765576,
  maxZ: 1.2602 - 2.332976,
  halfWidth: 0.0889,
  crown: 0.06985,
  height: 0.021831,
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

// The double hinge rocks about the pin on the loaded side. This raises
// the middle as well as moving it sideways, unlike a centre axle.
export function stationProfile(angle: number) {
  const tilt = max(-maxTilt, min(maxTilt, angle))
  const c = cos(tilt),
    s = sin(tilt)
  const pin = -Math.sign(tilt) * 0.06731
  const x = pin * (1 - c) - 0.0679 * s
  const y = deckHeight - pin * s - 0.0679 * (1 - c)
  function ramp(side: number) {
    const edgeX = x + side * deckHalf * c
    const edgeY = y + side * deckHalf * s
    // Sliding feet. Fit the horizontal projection to manual figs 5-9/10
    // at the two stops and level, including the hinge gap in the skin.
    const t = (side * tilt) / maxTilt
    const angle = (34.25 + 30.25 * t + 7 * t * t) * rad
    const run = 0.015 + 0.384175 * cos(angle)
    return { side, edgeX, edgeY, run, toeX: edgeX + side * run }
  }
  return { x, y, tilt, left: ramp(-1), right: ramp(1) }
}

type Profile = ReturnType<typeof stationProfile>
const level = stationProfile(0)

// Highest hub position required by a straight surface segment, less the
// tire radius. At a crest the contact rolls around the end of the segment.
function contact(x: number, length: number, y: number, slope: number, r: number) {
  const u = min(length, max(0, x + (r * slope) / Math.hypot(1, slope)))
  const dx = x - u
  if (abs(dx) > r) return 0
  return y + slope * u + sqrt(max(0, r * r - dx * dx)) - r
}

function stationHeight(p: Profile, dx: number, r: number) {
  const ramp = dx < p.x ? p.left : p.right
  const u = (dx - ramp.edgeX) * ramp.side
  if (u > ramp.run + r) return 0
  const slope = Math.tan(p.tilt) * ramp.side
  if (u < -r) return ramp.edgeY + slope * u + r * (Math.hypot(1, slope) - 1)
  return max(
    0,
    contact(u + deckHalf, deckHalf, ramp.edgeY - slope * deckHalf, slope, r),
    contact(u, ramp.run, ramp.edgeY, -ramp.edgeY / ramp.run, r),
  )
}

function cableHeight(dx: number, r: number) {
  const u = abs(dx) - cable.crown
  if (u <= 0) return cable.height
  const run = cable.halfWidth - cable.crown
  return max(0, contact(u, run, cable.height, -cable.height / run, r))
}

export function terrainHeight(x: number, z: number, tilts: number[] = []) {
  for (const [i, station] of stations.entries()) {
    const dx = x - station.x
    if (abs(dx) > 1.1) continue
    if (abs(z - station.z) <= halfWidth)
      return stationHeight(tilts[i] ? stationProfile(tilts[i]) : level, dx, 0)
    if (z >= cable.minZ && z <= cable.maxZ) return cableHeight(dx, 0)
  }
  return 0
}

function wheelFootprint(x: number, z: number, yaw: number, station: (typeof stations)[number]) {
  const c = cos(yaw),
    s = sin(yaw)
  const dx = x - station.x
  return modules.map(([a, b]) => {
    const u = dx + c * a - s * b
    const v = z + s * a + c * b
    const deck = smooth((halfWidth - abs(v - station.z) + 0.017) / 0.034)
    const bump = smooth((min(v - cable.minZ, cable.maxZ - v) + 0.017) / 0.034)
    return { a, b, u, deck, bump }
  })
}

function loadMoment(wheels: ReturnType<typeof wheelFootprint>) {
  // Quasi-static restoring torque. Each module carries a quarter load;
  // on a lead-in ramp the sliding foot takes part of that load. Use the
  // unloaded footprint so identical poses always give identical angles.
  let moment = 0
  for (const { u, deck } of wheels) {
    const load = smooth((level.right.toeX - abs(u)) / level.right.run)
    moment += (deck * load * max(-deckHalf, min(deckHalf, u))) / 4
  }
  return moment
}

function tiltFor(moment: number) {
  // Effective restoring stiffness is estimated. Ease into the hard stops.
  return -maxTilt * sin((PI / 2) * min(1, max(-1, moment / 0.145)))
}

// Sum the wheel moments before applying the nonlinear spring and stops.
// Normalize to one typical robot so two opposite loads can level the deck.
export function stationTilts(
  robots: readonly { x: number; z: number; yaw: number; mass: number }[],
) {
  return stations.map((s) => {
    let moment = 0
    for (const b of robots) {
      if (abs(b.x - s.x) < 1.6 && abs(b.z - s.z) < halfWidth + 0.5)
        moment += (loadMoment(wheelFootprint(b.x, b.z, b.yaw, s)) * b.mass) / 52
    }
    return tiltFor(moment)
  })
}

export function terrainPose(x: number, z: number, yaw: number, shared?: number[]) {
  const tilts = shared ?? stations.map(() => 0)
  const flat = { height: 0, pitch: 0, roll: 0, tilts, surface: 'carpet' }
  const index = stations.findIndex((station) => abs(x - station.x) < 1.6)
  if (index < 0) return flat
  const station = stations[index]
  const c = cos(yaw),
    s = sin(yaw)
  const wheels = wheelFootprint(x, z, yaw, station)
  if (!shared) tilts[index] = tiltFor(loadMoment(wheels))
  const p = tilts[index] ? stationProfile(tilts[index]) : level
  let pitch = 0,
    roll = 0,
    height = 0,
    surface = 'carpet'
  // Reproject the axle centres after fitting pitch and roll. This accounts
  // for foreshortening on a climb. Three.js rotation order YZX (-yaw,pitch,roll).
  for (let pass = 0; pass < 3; pass++) {
    const cp = cos(pitch),
      sp = sin(pitch),
      cr = cos(roll),
      sr = sin(roll)
    let fore = 0,
      across = 0,
      sum = 0,
      twist = 0
    surface = 'carpet'
    for (const { a, b, u, deck, bump } of wheels) {
      const wx =
        u +
        c * (a * (cp - 1) + sp * (b * sr - wheelRadius * cr)) -
        s * (b * (cr - 1) + wheelRadius * sr)
      const h = deck ? deck * stationHeight(p, wx, wheelRadius) : 0
      const k = bump ? bump * cableHeight(wx, wheelRadius) : 0
      if (h > 0) surface = 'charge station'
      else if (k > 0 && surface === 'carpet') surface = 'cable bump'
      const y = max(h, k)
      sum += y
      fore += Math.sign(a) * y
      across += Math.sign(b) * y
      twist += Math.sign(a * b) * y
    }
    if (!sum) return flat
    // The higher diagonal supports a rigid chassis on a twisted surface.
    height = (sum + abs(twist)) / 4 + wheelRadius * (1 - cp * cr)
    pitch = Math.asin(fore / (4 * wheelbase))
    roll = -Math.asin(across / (4 * wheelbase * cos(pitch)))
  }
  return { height, pitch, roll, tilts, surface }
}

/** Whether a wheel would stand on a charge station. No hand goes out from there. */
export const onStation = (x: number, z: number, yaw: number) =>
  terrainPose(x, z, yaw).surface === 'charge station'
