# __GAME__ __YEAR__: where to start

Everything here runs from the first minute with a made-up field and an example robot. Replace the made-up parts in this order.

1. **Field.** Put the real sizes in [field.json](../../tools/__YEAR__/field.json): metres, x from the blue wall to the red wall, z toward the scoring table. The simulator, the pictures and the piece test all read it. `bun run dev`, then open `/__YEAR__/`.
2. **Rules.** Put this season's weight, height, perimeter and reach limits in `rules` in [design.json](../../tools/__YEAR__/design.json).
3. **Game piece.** Weigh and measure a real one, then run `physics/piece.py` to see what a bumper does to it.
4. **Brief.** Agree on [brief.md](brief.md). For a design made without outside help, start with `tools/setup/design-session.sh __YEAR__`.
5. **Mechanisms.** Copy `cad/example.py` for the first one, add it to `cad/robot.py`, describe how it moves under `joints` and its positions under `poses`, then delete the example.
6. **Game.** Teach `src/__YEAR__` the real scoring and the real mechanism, and swap out the placeholder intake in `robot.ts`.
7. **Publish.** The page already joins `bun run build`. To add it to the start screen, the offline copies and the source download, follow how 2025 appears in `shared/ui/Launch.tsx`, `tools/portable.mjs` and `tools/package.py`.

## How the made-up game works

- A goal with a `height` above 0 is a solid box, and a robot scores against its side. A goal with `height` 0 is a zone on the carpet, and a robot scores inside it.
- A scored piece goes back to its start after 5 seconds, standing in for a human player.
- Any driving key or stick takes 1414 over from the autopilot.
- The motors use the simulator's default current limits. Put your own in `drivetrain.ts` before trusting acceleration.

## Commands

Run from `tools/__YEAR__/cad` with `../../../.venv/bin/python`:

| Command | Answers |
| --- | --- |
| `robot.py` | Builds everything into `output/__YEAR__`: STEP for Onshape, parts, DXF, BOM, weights. `--quick` skips STEP |
| `clash.py static`, `clash.py motion` | Do parts collide, at rest or between poses? |
| `loose.py` | Is every part attached to something? |
| `supports.py` | Is every shaft held at both ends? |
| `gears.py` | Do the gears mesh? |
| `legal.py` | Is it inside the size and weight limits in every pose? |
| `../physics/tip.py` | When do wheels lift? |
| `../physics/piece.py` | Where does a game piece go when it is hit? |

Pictures: `blender -b -P tools/__YEAR__/render/picture.py -- studio`, or `field`, or `spin`.

Worked examples of the harder parts are in the 2025 season: a full intake study in `tools/2025/physics`, strength checks in `tools/2025/cad/loads.py`, and the reveal film in `tools/2025/reveal`.
