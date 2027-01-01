# Soft contacts in live play and replay

In a seeded [match](../../shared/game/session.ts), watch the gap between two
bumpers as they close on a loose ball or crate. The contact solver sets the
shortening. The viewer draws it on top of that specimen's [unloaded size](specimens.md).
On release the piece returns to its own size, including after a rewind.

## Read a contact

With `world.spec.reactions` enabled, [pressurePatches()](../../shared/physics/rigid/world.ts)
returns indentations by piece ID. Each patch has a world point in metres, an
outward unit normal and the depth in metres assigned to this piece. Opposed
plates supply the travel on each side. A compliant wheel or another soft piece
takes its own share of the overlap. The viewer applies no impulse and makes
no per-piece `contacts(id)` queries.

The [pressure reader](../../shared/physics/rigid/pressure.ts) takes the deepest
external dent and the largest opposing dent projected onto its axis. Opposing
normals must have a dot product below −0.9. Ten samples on one face still
describe one indentation. The display threshold is the smaller of 1 mm and
5% of the skin's firming depth. A finger pushing out inside a bore is excluded.
Flexible chains keep their recorded segment poses.

For an unloaded span *L* along the normal, the two depths add to a closure
*d*, bounded by the [plate stroke](../../shared/physics/rigid/squeeze.ts).
The tracker uses the sampled geometry, including rotation and part offsets.
The frame's optional `piece.strain` has three fields.

| Field | Meaning |
| --- | --- |
| `axis` | World direction of shortening. A ball can spin under stationary plates. |
| `compression` | Fraction *d / L*. A 150 mm ball with 6 mm give on both sides spans 138 mm. |
| `shift` | Signed displacement of the drawn centre in metres along the axis. With a 12 mm dent on only one side, the centre moves 6 mm away and the far side stays put. |

## Record and draw

[Track](../../shared/physics/rigid/track.ts) keeps the ordinary eight pose and
holder values, optional bend values and one permanent scale per specimen.
An extra lane appears only on a loaded piece. Each row holds a float64 time
in seconds and five float32 values for the axis, compression and shift.
The axis signs agree across adjacent samples, and the depth interpolates
independently of direction. A steady grip needs only its endpoints. Zero
samples bracket each loaded interval so a brief contact stays brief.

`MatchSession` collects one sparse reading per physics tick and shares it with
the live frame. It saves those readings at the next regular 30 Hz pose sample
or pause. Seeking reads the saved strains, even for a one-tick load between
pose samples. Body and robot poses still interpolate at their ordinary cadence.
For a standalone recording, call `track.record(world)` after each step.
Worlds without reactions skip pressure collection. Older recordings have no
strain lane and can resume recording with one.

The [instanced viewer](../../shared/view/gameBatches.ts) applies the same
affine transform to all parts of a piece, including webbing, trim and stitching.
For centred balls the [vertex shader](../../shared/view/piecePressure.ts) also
flattens the loaded caps in the colour and shadow passes. Seams follow the
unloaded material coordinates. The split of travel between bulk and cover
(one half each) and lateral ratio (0.35 on the bulk part) are estimates from
the [compression model](compression.md). This approximation resolves one
dominant axis. It does not resolve separate grooves from several rollers,
permanent damage or an independent recovery time.

## Check the result

Run `bun test --timeout 100000 tests/rigid/trackPressure.test.ts` from the root.
The tests press the 2018, 2019, 2022 and 2026 stock between real robot faces,
check a compliant tread, separate bore and rim loads on a Hatch Panel, turn
an offset compound, seek, cut and resume, and move a loaded ball between
slots in a batch of 504.

One Bun 1.3.14 run on Apple silicon used 2026 autonomous seed 37 for five
seconds at 60 Hz. Of 504 balls, 134 acquired a lane and at most 48 were loaded
in one tick. The 3,137 pressure rows took 87,836 bytes in packed numeric
buffers. Recording every ball at all 300 ticks would take 4,233,600 bytes for
the same fields. The 512-slot ball batch used one instanced mesh and an 8 KiB
cap attribute. Timings below cover CPU work after a one-second warmup.

| Operation | Median | 95th percentile |
| --- | ---: | ---: |
| Read patches and compute strains, 240 ticks | 0.071 ms | 0.440 ms |
| Prepare all instance matrices and caps, 240 frames | 0.056 ms | 0.194 ms |

For a repeat, step `season.create({ seed: 37, auto: true })` with `neutral`.
Time `pressureFrame(world)` after each step, pass each pair of readings to
`track.record(world, readings)`, and time `batches.show(frame.pieces)` on
`track.live(world, reading)`. Sum `times.byteLength + rows.byteLength` for
the optional strain lanes in `track.pack().pieces`. Counts depend on the
contact solver and driving policy. These timings exclude GPU drawing.

In a separate six-second run of each game with the same seed and input,
the world hash and score matched an unrecorded match at every one-second
check. Seeking to each tick reproduced the same 7,301 loaded piece samples
across the four games. The largest absolute difference in any recorded
component was below 4 × 10⁻⁸. The 2019 opening had no loads above threshold,
so the plate test exercises its Cargo directly.
