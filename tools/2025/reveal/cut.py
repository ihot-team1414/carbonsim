"""Grade the frames, add captions and sound, and encode.

uv run --no-project --with pillow python cut.py FRAMES score.wav OUT.mp4 [--size=3840x2160] [--codec=hevc|h264] [--crf=18] [--still=f,f,...]
"""

import json
import os
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from fonts import face

HERE = Path(os.environ.get("REVEAL", ROOT / "output/2025/reveal"))
a = [x for x in sys.argv[1:] if not x.startswith("--")]
o = dict(x[2:].split("=") for x in sys.argv[1:] if x.startswith("--"))
SRC, WAV, OUT = Path(a[0]), a[1], a[2]
W, H = map(int, o.get("size", "3840x2160").split("x"))
K = W / 3840
FPS = 30
SHOTS = {q["name"]: q for q in json.loads((HERE / "shots.json").read_text())}
TOTAL = max(q["start"] + q["frames"] for q in SHOTS.values())
INK = (244, 246, 246)


@lru_cache(None)
def font(name, size):
    return ImageFont.truetype(face(name), round(size * K))


def at(name, off=0):
    return SHOTS[name]["start"] + off


def end(name):
    return SHOTS[name]["start"] + SHOTS[name]["frames"]


# (first frame, last frame, text). Every number is from docs/2025/design.md or the match log on screen.
CAPS = [
    (at("charge", 6), end("charge"), "15 ft/s"),
    (at("caged", 14), end("caged"), "Caged 0.1 s after touch"),
    (at("folded", 6), end("folded"), "Floor to arm in 0.75 s"),
    (at("45 deg", 2), end("45 deg"), "45° crooked"),
    (at("end on", 2), end("end on"), "End-on"),
    (at("6 in off", 2), end("6 in off"), "6 in off center"),
    (at("spin", 2), end("spin"), "Mid-spin"),
    (at("rise", 8), end("rise"), "4 coral in auto"),
    (at("algae", 8), end("algae"), "Algae"),
    (at("processor", 14), end("processor"), "Processor"),
    (at("net", 14), end("net"), "Net"),
    (at("match 1", 6), end("match 1"), "Six-robot match"),
    (at("ears", 37), end("ears"), "Cage latched"),
    (at("lift", 14), end("lift"), "Deep climb"),
]
LOG = json.loads((HERE / "solo.json").read_text())
MADE = [(q["time"], q["kind"]) for q in LOG["actions"] if q["made"]]
LAPSE = (15.0, 145.4)


def ease(k):
    k = min(1.0, max(0.0, k))
    return 1 - (1 - k) ** 3


def shade(im, box, power):
    """Soft dark patch so white type reads over bright metal."""
    s = 16
    q = Image.new("L", (W // s, H // s), 0)
    ImageDraw.Draw(q).rounded_rectangle([v / s for v in box], 60 * K / s * 4, fill=int(255 * power))
    q = q.filter(ImageFilter.GaussianBlur(170 * K / s)).resize((W, H), Image.BICUBIC)
    im.paste(Image.new("RGBA", (W, H), (4, 6, 9, 255)), (0, 0), q)


@lru_cache(8)
def line(text, name, size):
    f = font(name, size)
    b = f.getbbox(text, anchor="ls")
    im = Image.new("RGBA", (b[2] + round(20 * K), round(size * 1.3 * K)))
    ImageDraw.Draw(im).text((0, round(size * K)), text, font=f, fill=INK, anchor="ls")
    return im


def put(im, layer, x, base, size, k):
    """Type rises out of its own baseline: k 0 hidden, 1 in place."""
    if k <= 0:
        return
    top = round(base - size * K)
    dy = round((1 - k) * size * 1.15 * K)
    h = layer.height - dy
    if h > 0:
        im.alpha_composite(layer.crop((0, 0, layer.width, h)), (round(x), top + dy))


def digits(im, x, base, text, name, size, k=1.0):
    """Figures on a fixed pitch, so a running clock stands still."""
    f = font(name, size)
    adv = max(f.getlength(c) for c in "0123456789")
    d = ImageDraw.Draw(im)
    for c in text:
        w = adv if c.isdigit() else f.getlength(c)
        d.text((x + w / 2, base), c, font=f, fill=(*INK, int(255 * k)), anchor="ms")
        x += w
    return x


def overlay(n):
    im = Image.new("RGBA", (W, H))
    X, B = 200 * K, H - 190 * K
    for f0, f1, text in CAPS:
        if f0 <= n < f1:
            k = min(ease((n - f0 + 1) / 6), ease((f1 - n) / 3) if f1 - f0 > 40 else 1)
            layer = line(text, "CondensedBold", 210)
            shade(im, (0, B - 190 * K, X + layer.width, H), 0.42 * min(1, (n - f0 + 1) / 4))
            put(im, layer, X, B, 210, k)
    q = SHOTS["whole match"]
    if q["start"] <= n < q["start"] + q["frames"]:
        t = LAPSE[0] + (LAPSE[1] - LAPSE[0]) * (n - q["start"]) / q["frames"]
        left = max(0, 153 - int(t))
        shade(im, (0, B - 330 * K, 1500 * K, H), 0.5)
        digits(im, X, B, f"{left // 60}:{left % 60:02d}", "CondensedBold", 330)
        x = X + 640 * K
        for word, kind, base in (("coral", ("coral",), B - 128 * K), ("algae", ("net", "processor"), B)):
            c = sum(1 for m, kk in MADE if m <= t and kk in kind)
            x2 = digits(im, x + (0 if c > 9 else 62 * K), base, str(c), "CondensedBold", 140)
            ImageDraw.Draw(im).text((x + 150 * K, base), word, font=font("CondensedMedium", 140), fill=INK, anchor="ls")
    q = SHOTS["portrait"]
    f0, f1 = q["start"] + 46, q["start"] + q["frames"] - 16
    if f0 <= n < f1:
        out = min(1, (f1 - n) / 8)
        layer = Image.new("RGBA", (W, H))
        x, y = 1960 * K, 1100 * K
        put(layer, line("1414", "CondensedBold", 760), x - 14 * K, y, 760, ease((n - f0) / 10))
        put(layer, line("IHOT, REEFSCAPE 2025", "CondensedMedium", 176), x, y + 230 * K, 176, ease((n - f0 - 6) / 9))
        if n >= f0 + 20:
            k = min(1, (n - f0 - 20) / 10)
            d = ImageDraw.Draw(layer)
            for i, t in enumerate(("Rendered from CAD. Match play and pickups come from", "simulation. Not built yet.")):
                d.text((x, y + (372 + 78 * i) * K), t, font=font("CondensedMedium", 62), fill=(*INK, int(175 * k)), anchor="ls")
        if out < 1:
            layer.putalpha(layer.getchannel("A").point(lambda v: int(v * out)))
        im.alpha_composite(layer)
    return im


b = W // 8
graph = (  # bloom from the brightest parts with a warm halation ring, filmic contrast, cool shadows, falloff, fine grain
    f"[0:v]scale={W}:{H}:flags=lanczos,format=gbrp,split=3[a][b][c];"
    f"[b]scale={b}:-2,lutrgb=r='max(val-188,0)*3.2':g='max(val-188,0)*3.2':b='max(val-188,0)*3.4',gblur=sigma={W / 8 / 480 * 9:.2f}:steps=2,scale={W}:{H}:flags=bicubic[g];"
    f"[c]scale={b}:-2,lutrgb=r='max(val-214,0)*4.5':g='max(val-214,0)*1.5':b='max(val-214,0)*0.7',gblur=sigma={W / 8 / 480 * 3:.2f}:steps=2,scale={W}:{H}:flags=bicubic[r];"
    "[a][g]blend=all_mode=screen:all_opacity=0.34[x];[x][r]blend=all_mode=screen:all_opacity=0.26,"
    "curves=all='0/0 0.10/0.052 0.28/0.225 0.5/0.505 0.78/0.835 1/1',colorbalance=rs=-0.030:gs=0.004:bs=0.030:rh=0.018:bh=-0.012,eq=saturation=1.14,"
    "vignette=angle=PI/6.2[v];"
    f"[v][1:v]overlay=format=auto,noise=alls={o.get('grain', '5')}:allf=t,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[o]"
)
if "still" in o:
    d = Path(OUT)
    d.mkdir(exist_ok=True)
    for n in map(int, o["still"].split(",")):
        overlay(n).save(d / "over.png")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(SRC / f"{n:05d}.jpg"), "-i", str(d / "over.png"), "-filter_complex", graph.replace("format=yuv420p[o]", "format=yuv444p[o]"), "-map", "[o]", "-frames:v", "1", str(d / f"{n:05d}.png")], check=True)
    sys.exit(0)
codec = {"hevc": ["-c:v", "libx265", "-preset", "medium", "-crf", o.get("crf", "19"), "-tag:v", "hvc1", "-x265-params", "log-level=error"], "h264": ["-c:v", "libx264", "-preset", "slow", "-crf", o.get("crf", "18"), "-profile:v", "high"]}[o.get("codec", "h264")]
cmd = ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-start_number", "0", "-i", str(SRC / "%05d.jpg"), "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-i", WAV,
       "-filter_complex", graph, "-map", "[o]", "-map", "2:a", "-frames:v", str(TOTAL), *codec, "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart", OUT]
p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
blank = bytes(W * H * 4)
busy = [(f0, f1) for f0, f1, _ in CAPS] + [(at("whole match"), end("whole match")), (at("portrait"), end("portrait"))]
for n in range(TOTAL):
    try:
        p.stdin.write(overlay(n).tobytes() if any(f0 <= n < f1 for f0, f1 in busy) else blank)
    except BrokenPipeError:
        break
p.stdin.close()
p.wait()
print(OUT, round(Path(OUT).stat().st_size / 1e6, 1), "MB", p.returncode)
