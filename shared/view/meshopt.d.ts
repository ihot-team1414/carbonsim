// three ships this module without declarations.
declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    supported: boolean
    ready: Promise<void>
    generatePositionRemap(positions: Float32Array, positionStride: number): Uint32Array
    simplify(
      indices: Uint32Array,
      positions: Float32Array,
      positionStride: number,
      targetCount: number,
      targetError: number,
      flags: ('ErrorAbsolute' | 'Prune')[],
    ): [indices: Uint32Array, error: number]
    simplifyWithAttributes(
      indices: Uint32Array,
      positions: Float32Array,
      positionStride: number,
      attributes: Float32Array,
      attributeStride: number,
      weights: number[],
      locks: Uint8Array | null,
      targetCount: number,
      targetError: number,
      flags: 'ErrorAbsolute'[],
    ): [indices: Uint32Array, error: number]
  }
}
