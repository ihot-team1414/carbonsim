#!/bin/sh
# CC0 sources. Credits are in public/NOTICES.txt.
set -e
mkdir -p sources/hangar_concrete_floor && cd sources
curl -fsSL -o hangar_interior.hdr https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/4k/hangar_interior_4k.hdr
for map in diff rough; do
  name=$([ $map = diff ] && echo Diffuse || echo Rough)
  curl -fsSL -o hangar_concrete_floor/$name.jpg \
    https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/hangar_concrete_floor/hangar_concrete_floor_${map}_2k.jpg
done
for id in Carpet012 Scratches001 Scratches002 Scratches003 Smear001 Metal009 DiamondPlate008C; do
  mkdir -p $id
  curl -fsSL -o $id/$id.zip "https://ambientcg.com/get?file=${id}_1K-JPG.zip"
  unzip -qo $id/$id.zip -d $id
done
