"""Encode rendered frames with a clock and score track.

python cut.py frames_dir out.mp4 [fps] [title]
"""

import json
import subprocess
import sys
from pathlib import Path

src, out = Path(sys.argv[1]), Path(sys.argv[2])
fps = int(sys.argv[3]) if len(sys.argv) > 3 else 30
first = sorted(src.glob("*.png"))[0].stem
cap = src / "captions.json"
filters = ["format=yuv420p"]
if cap.exists():
    rows = json.loads(cap.read_text())
    stamp = lambda f: f"{int(f / fps // 3600)}:{int(f / fps // 60 % 60):02d}:{f / fps % 60:05.2f}"

    def text(r):
        t = r["t"]
        clock = f"AUTO  0:{max(0, 15 - int(t)):02d}" if t < 15 else "" if t < 18 else f"TELEOP  {max(0, 153 - int(t)) // 60}:{max(0, 153 - int(t)) % 60:02d}"
        slow = "" if r["speed"] >= 0.99 else f"   {r['speed']:g}x"
        return f"{clock}{slow}\\N{{\\\\c&HE08A3C&}}{r['score'][0]}{{\\\\c&HFFFFFF&}}  :  {{\\\\c&H4B4BE8&}}{r['score'][1]}"

    lines, start = [], 0
    for i in range(1, len(rows) + 1):
        if i == len(rows) or text(rows[i]) != text(rows[start]):
            lines.append(f"Dialogue: 0,{stamp(start)},{stamp(i)},S,,0,0,0,,{text(rows[start])}")
            start = i
    ass = src / "score.ass"
    ass.write_text("[Script Info]\nPlayResX: 1920\nPlayResY: 1080\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\n"
                   "Style: S,Helvetica Neue,44,&H00FFFFFF,&H64000000,&H64000000,1,1,2,1,7,60,60,46\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" + "\n".join(lines))
    filters.insert(0, f"ass={ass}")
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(fps), "-start_number", first, "-i", str(src / f"%0{len(first)}d.png"),
                "-vf", ",".join(filters), "-c:v", "libx264", "-crf", "17", "-preset", "slow", "-movflags", "+faststart", str(out)], check=True)
print(out, f"{out.stat().st_size / 1e6:.1f} MB")
