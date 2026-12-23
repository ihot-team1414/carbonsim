// How to turn a STEP assembly into a robot's mesh. Each robot's data file
// exports one of these beside its RobotSpec, and tools/robots/pack.py reads
// both. Nothing here reaches the browser.
//
// Patterns are regular expressions over a part's product names, joined by
// ' / ' from the outermost assembly inward.
type Axis = '+x' | '-x' | '+y' | '-y' | '+z' | '-z'

export type CadSource = {
  /** STEP file, relative to the repository. */
  file: string
  /** Which way the CAD points. */
  front: Axis
  up: Axis
  /** Bounds of these parts centre the robot. They also set its footprint. */
  bumpers: string
  /** The lowest point of these parts rests on the floor. */
  treads: string
  /**
   * `[pattern, link]`. The first match wins. Anything left over is 'base'. Add a
   * sphere, `[x, y, z, radius]` in robot axes and metres, to match only parts
   * centred inside it, for the same part used at two joints.
   */
  links?: readonly (readonly [
    pattern: string,
    link: string,
    inside?: readonly [number, number, number, number],
  ])[]
  /**
   * The same assembly exported in a second pose. Each part joins the link that
   * moves the way it did, so no `links` are needed. Values are driven joints.
   */
  moved?: { file: string; pose: readonly number[] }
  /** Hidden parts, fasteners the packer does not know, and unused versions. */
  drop?: string
  /**
   * Parts to split into the separate bodies they are made of, named `part / 1`,
   * `part / 2` and so on, for the other rules to tell apart.
   */
  solids?: string
  /**
   * `[pattern, finish]`, where a finish is `surface#colour`. Leave the colour
   * empty to keep the CAD's. A pattern containing a # is matched against the
   * names followed by the part's CAD colour. Surfaces: metal, painted, plastic,
   * carbon, rubber, clear, light and bumper. Bumpers take the alliance colour.
   */
  finishes?: readonly (readonly [pattern: string, finish: string])[]
  /** Packed electronics and gearing, simplified harder than the mechanism. */
  inner?: string
  /** Copy parts across a plane, for a half that was left out of the export. */
  mirror?: { parts: string; axis: 'x' | 'y' | 'z'; at: number }
  /** Leave out parts that lie entirely below this height in the CAD, mm. */
  below?: number
  /** Largest dimension of parts too small to see, millimetres. 14 if left out. */
  smallest?: number
  /** Triangle budget. 58000 if left out. */
  triangles?: number
}
