# Field light and textures

These scripts make the pictures in `shared/view/photo` and `src/<year>/renderer/photo`. The app never runs them. Run them again when a fixture on the field moves, because its light and shadow are baked into the carpet.

You need Blender 4.5, Google Chrome and a Python environment with `numpy`, `opencv-python-headless` and `OpenEXR`. From the repository root:

```sh
mkdir -p output/look && cd output/look
sh ../../tools/look/fetch.sh                      # CC0 photographs
python ../../tools/look/hall.py                   # roof panorama
node ../../tools/look/export.mjs                  # static field geometry
SAMPLES=1024 blender -b -P ../../tools/look/bake.py -- 2023 -5.3226 1.2602
SAMPLES=1024 blender -b -P ../../tools/look/bake.py -- 2024 8.27053 4.10562
blender -b -P ../../tools/look/drape.py
bun ../../tools/look/tracks.ts                    # where robots drive
python ../../tools/look/wear.py 2023 && python ../../tools/look/wear.py 2024
python ../../tools/look/station.py                # rubber on the charge station
python ../../tools/look/pack.py                   # encode and copy into the source tree
```

The numbers after `--` are the field centre in metres. The white spots in `bake.py` must match [rig.ts](../../shared/view/rig.ts), and the coloured ones the fixtures in [venue.ts](../../shared/view/venue.ts). `pack.py` scales the light so the open middle of the field is 1.
