"""Turn rendered frames into captioned films. Needs ffmpeg.

python compose.py [name ...]     writes output/2025/films/*.mp4
"""

import json
import math
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
FRAMES, OUT, RUNS = ROOT / "output/2025/frames", ROOT / "output/2025/films", ROOT / "output/2025/runs"
sys.path.insert(0, str(ROOT / "tools"))
from fonts import face

FONT = "/System/Library/Fonts/SFNS.ttf" if Path("/System/Library/Fonts/SFNS.ttf").exists() else face()
W, H = 1920, 1080


def font(size, weight="Semibold"):
    f = ImageFont.truetype(FONT, size)
    try:
        f.set_variation_by_name(weight)
    except (OSError, ValueError):
        pass
    return f


def pill(im, xy, text, size=34, fill=(12, 14, 19, 190), ink=(255, 255, 255), dot=None, anchor="l"):
    """Caption on a dark rounded plate."""
    d = ImageDraw.Draw(im, "RGBA")
    f = font(size)
    w = d.textlength(text, font=f)
    p = size * 0.5
    x, y = xy
    extra = size * 0.75 if dot else 0
    if anchor == "r":
        x -= w + 2 * p + extra
    if anchor == "m":
        x -= (w + 2 * p + extra) / 2
    x, y, wide, tall = round(x), round(y), math.ceil(w + 2 * p + extra), math.ceil(size * 1.62)
    plate = Image.new("L", (wide * 3, tall * 3), 0)
    ImageDraw.Draw(plate).rounded_rectangle((0, 0, wide * 3 - 1, tall * 3 - 1), size * 1.26, fill=fill[3])
    im.paste(Image.new("RGB", (wide, tall), fill[:3]), (x, y), plate.resize((wide, tall), Image.LANCZOS))
    if dot:
        r = size * 0.2
        cy = y + size * 0.81
        d.ellipse((x + p, cy - r, x + p + 2 * r, cy + r), fill=dot)
    d.text((x + p + extra, y + size * 0.81), text, font=f, fill=ink, anchor="lm")
    return w + 2 * p + extra


GOOD, BAD = (72, 214, 128), (255, 92, 82)


class Film:
    def __init__(self, name, fps, size=(W, H)):
        OUT.mkdir(parents=True, exist_ok=True)
        self.path, self.size, self.n, self.fps = OUT / f"{name}.mp4", size, 0, fps
        self.p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{size[0]}x{size[1]}", "-r", str(fps), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "19", "-preset", "slow", "-movflags", "+faststart", str(self.path)], stdin=subprocess.PIPE)

    def put(self, im, times=1):
        b = im.convert("RGB").tobytes()
        for _ in range(times):
            self.p.stdin.write(b)
            self.n += 1

    def close(self):
        self.p.stdin.close()
        self.p.wait()
        print(self.path, f"{self.n / self.fps:.1f} s", f"{self.path.stat().st_size / 1e6:.1f} MB", flush=True)


class Clip:
    def __init__(self, name, tag):
        self.dir = FRAMES / name / tag
        self.meta = json.loads((self.dir / "meta.json").read_text())
        self.n = len(list(self.dir.glob("*.png")))
        self.cache = (-1, None)

    def __getitem__(self, i):
        i = max(0, min(self.n - 1, i))
        if self.cache[0] != i:
            self.cache = (i, Image.open(self.dir / f"{i:04d}.png").convert("RGB"))
        return self.cache[1].copy()


def side_by_side(name, clips, labels, fps, note, hold=0.8, out=None, verdict=True, repeat=1):
    f = Film(out or name, fps)
    n = max(c.n for c in clips)
    w = W // len(clips)
    for _ in range(repeat):
        for i in range(n + int(hold * fps)):
            im = Image.new("RGB", (W, H), (6, 7, 10))
            for k, (c, l) in enumerate(zip(clips, labels)):
                q = c[i]
                if q.size != (w, H):
                    s = max(w / q.width, H / q.height)
                    q = q.resize((round(q.width * s), round(q.height * s)), Image.LANCZOS)
                    q = q.crop(((q.width - w) // 2, (q.height - H) // 2, (q.width - w) // 2 + w, (q.height - H) // 2 + H))
                im.paste(q, (k * w, 0))
                done = i >= c.n - 1
                ok = c.meta["result"].get("held", True)
                pill(im, (k * w + 28, 28), l, 38, dot=(GOOD if ok else BAD) if verdict and done else None)
                if verdict and done:
                    pill(im, (k * w + 28, 104), "Held" if ok else "Lost", 32, ink=GOOD if ok else BAD)
            d = ImageDraw.Draw(im)
            for k in range(1, len(clips)):
                d.line((k * w, 0, k * w, H), fill=(6, 7, 10), width=6)
            pill(im, (W - 28, H - 82), note, 28, anchor="r")
            f.put(im)
    f.close()


def single(name, tag, fps, notes, out=None, hold=0.8, film=None):
    """notes: (seconds of film, text) in order; the last one that has started shows."""
    c = Clip(name, tag)
    f = film or Film(out or name, fps)
    for i in range(c.n + int(hold * fps)):
        im = c[i]
        for t, text in reversed(notes):
            if i / fps >= t:
                pill(im, (40, H - 100), text, 36)
                break
        f.put(im)
    if not film:
        f.close()


def marks(run):
    return run["result"]["marks"]


def runs(name):
    return json.loads((RUNS / f"{name}.json").read_text())


def grid(f, ims, cols, w, h, labels, dots, note):
    im = Image.new("RGB", (W, H), (6, 7, 10))
    for k, (q, l, dot) in enumerate(zip(ims, labels, dots)):
        x, y = (k % cols) * w, (k // cols) * h
        im.paste(q, (x, y))
        pill(im, (x + 22, y + 20), l, 30, dot=dot)
    d = ImageDraw.Draw(im)
    for k in range(1, cols):
        d.line((k * w, 0, k * w, H), fill=(6, 7, 10), width=6)
    for k in range(1, H // h):
        d.line((0, k * h, W, k * h), fill=(6, 7, 10), width=6)
    pill(im, (W - 28, H - 72), note, 26, anchor="r")
    f.put(im)


def speeds():
    side_by_side("1 floor pickup at 5, 10 and 15 ft per s", [Clip("speeds", str(i)) for i in range(3)], ["5 ft/s", "10 ft/s", "15 ft/s"], 30, "Slowed 7 times. Tape lines are 1 ft apart.")


def side():
    m, k = marks(runs("slow")[0]), 12
    t = lambda s: max(0.05, (s - 0.03) * k)
    single("side", "0", 30, [(0, "Cutaway, slowed 12 times. 10 ft/s"), (t(m["touch"]), "Both rollers pull. The coral cannot sit still between them"), (t(m["owned"] - 0.02), f"Caged {1000 * (m['owned'] - m['touch']):.0f} ms after first touch: rollers, back plate and hood close it in"), (t(m["owned"] + 0.10), "The whole intake folds. Nothing else has to move the coral"), (t(m["feed"] - 0.06), "The end effector comes down as a lid"), (t(m["feed"]), "The same two rollers feed it up"), (t(m["press"]), "Pressed home between the wheels"), (t(m["lift"]), "Lift")], out="2 inside the intake")


def crooked():
    q, c = runs("crooked"), [Clip("crooked", str(i)) for i in range(6)]
    f = Film("3 crooked, end-on and off centre", 30)
    n = max(x.n for x in c)
    for i in range(n + 24):
        ok = [GOOD if x.meta["result"]["held"] else BAD for x in c]
        grid(f, [x[i] for x in c], 3, 640, 540, [x.meta["title"] for x in c], [o if i >= x.n - 1 else None for o, x in zip(ok, c)], "8 ft/s, slowed 6 times")
    f.close()


def handover():
    m = marks(runs("handover")[0])
    t0 = m["owned"] + 0.12
    a, b = Clip("handover", "side"), Clip("handover", "front")
    f = Film("4 handover", 30)
    notes = [(0, "Folding with the coral held"), (m["feed"] - 0.08, "End effector comes down as a lid"), (m["feed"], "Rollers feed the coral up"), (m["press"], "Elevator presses the wheels over it"), (m["grip"], "Two rollers below, four wheels around it"), (m["lift"], "Lift. The wheels roll it onto centre")]
    for i in range(a.n + 25):
        im = Image.new("RGB", (W, H))
        im.paste(a[i], (0, 0))
        im.paste(b[i], (960, 0))
        ImageDraw.Draw(im).line((960, 0, 960, H), fill=(6, 7, 10), width=6)
        t = t0 + i / 30 / 9
        pill(im, (28, 28), "Side, cut away", 32)
        pill(im, (988, 28), "Front", 32)
        pill(im, (W / 2, H - 104), [x for s, x in notes if t >= s][-1], 38, anchor="m")
        pill(im, (W - 28, 28), "Slowed 9 times", 28, anchor="r")
        f.put(im)
    f.close()


def driving():
    f = Film("5 driving hard from first touch", 30)
    for k, r in enumerate(runs("driving")):
        a, b, m = Clip("driving", f"{k}-out"), Clip("driving", f"{k}-cut"), marks(r)
        for i in range(a.n + 18):
            im = Image.new("RGB", (W, H))
            im.paste(a[i], (0, 0))
            im.paste(b[i], (960, 0))
            ImageDraw.Draw(im).line((960, 0, 960, H), fill=(6, 7, 10), width=6)
            t = 0.10 + i / 30 / 5
            pill(im, (28, 28), f"{r['title']} at {r['setup']['speed']:g} ft/s", 38)
            at = lambda n: t >= m.get(n, 99)
            stage = "Held" if r["result"]["held"] and t >= m.get("lift", 99) + 0.05 else "Handing over" if at("feed") else "Caged, folding" if at("owned") else "Coming in"
            pill(im, (988, 28), stage, 34, dot=GOOD if stage == "Held" else (250, 180, 40))
            pill(im, (W - 28, H - 76), "The move starts 0.05 s after first touch. About 1 g. Slowed 5 times", 26, anchor="r")
            f.put(im)
    f.close()


def cycle():
    f = Film("6 pickup to reef on the field", 60)
    single("cycle", "real", 60, [(0, "Real time. 12 ft/s, coral 25 deg crooked, turn, stop at the branch")], film=f, hold=0.6)
    c, m = Clip("cycle", "slow"), marks(runs("cycle")[0])
    for i in range(c.n + 20):
        im = c[i]
        t = 0.12 + i / 30 / 4
        text = "Coral meets the rollers" if t < m["owned"] else "Turning at full effort while the intake folds" if t < m["feed"] else "Handed over on the move" if t < m["lift"] else "Lift to L3 on the way in"
        pill(im, (40, H - 100), text, 36)
        pill(im, (W - 40, H - 92), "Slowed 4 times", 28, anchor="r")
        f.put(im, 2)
    f.close()


def random():
    r = runs("random")
    c = [Clip("random", f"{i:02d}") for i in range(40)]
    f = Film("7 forty random pickups", 30)
    n = max(x.n for x in c)
    for i in range(n + 60):
        im = Image.new("RGB", (W, H))
        d = ImageDraw.Draw(im, "RGBA")
        good = bad = 0
        for k, x in enumerate(c):
            X, Y = (k % 8) * 240, (k // 8) * 216
            im.paste(x[i], (X, Y))
            t = 0.10 + i / 30 / 2.5
            ok, end = r[k]["result"]["held"], marks(r[k]).get("lift", 1.2) + 0.12
            if t >= end or i >= n:
                good, bad = good + ok, bad + (not ok)
                d.rectangle((X + 2, Y + 2, X + 237, Y + 213), outline=(GOOD if ok else BAD) + (255,), width=4)
            pill(im, (X + 8, Y + 8), f"{r[k]['setup']['speed']:.0f} ft/s, {abs(r[k]['setup']['yaw']):.0f} deg", 16)
        pill(im, (W / 2, H - 78), f"Held {good}   Lost {bad}   of 40.  4 to 15 ft/s, up to 5 in off and 40 deg crooked, full-effort driving from first touch", 27, anchor="m")
        f.put(im)
    f.close()


def algae():
    r = runs("algae")[0]
    c, F_ = Clip("algae", "0"), r["frames"]
    f = Film("8 algae off the reef", 30)
    near = max(x["hand"][1] for x in F_) - 0.02
    t1 = next(x["t"] for x in F_ if x["hand"][1] >= near)
    t2 = next(x["t"] for x in F_ if x["t"] > t1 + 0.05 and x["hand"][1] < near - 0.5)
    t3 = next(x["t"] for x in F_ if x["tilt"] > 1)
    for i in range(c.n + 20):
        im = c[i]
        t = 0.12 + i / 30 / 2.0
        text = "Wheels spinning in, jaws closed" if t < t1 - 0.12 else "The ball spreads the sprung jaws. Pulling it in also pulls them shut" if t < t2 else "Up and out along the branches" if t < t3 else "Held through 1.8 s of 1 g jerks, then thrown"
        pill(im, (40, H - 100), text, 36)
        pill(im, (W - 40, H - 92), "Slowed 2 times", 28, anchor="r")
        f.put(im)
    f.close()


def latch():
    f = Film("9 how the climber grabs and lifts", 30)
    for k, title in ((0, "Straight in"), (1, "1 in off centre, 4 deg crooked")):
        a, b, q = Clip("latch", f"{k}-wide"), Clip("latch", f"{k}-top"), runs("latch")[k]["frames"]
        for i in range(a.n):
            im = Image.new("RGB", (W, H))
            im.paste(a[i], (0, 0))
            im.paste(b[i], (960, 0))
            ImageDraw.Draw(im).line((960, 0, 960, H), fill=(6, 7, 10), width=6)
            t = 0.35 + i / 30 / 3.5
            g = min(q, key=lambda x: abs(x["t"] - t))
            seen = max((max(x["gate"]) for x in q if x["t"] <= t), default=0)
            text = "Backing into the hanging cage" if seen < 8 else "Pipes push the two ears aside" if max(g["gate"]) > 14 else "Ears shut. Pulling away drags the cage along"
            pill(im, (28, 28), title, 36)
            pill(im, (988, 28), "From above, cut away", 32)
            pill(im, (W / 2, H - 104), text, 38, anchor="m")
            pill(im, (W - 28, 28), "Slowed 3.5 times", 26, anchor="r")
            f.put(im)
    c = Clip("latch", "0-pull")
    for i in range(c.n):
        im = c[i]
        pill(im, (W / 2, H - 104), "The arms pull in, the cage leans over the saddle and the robot hangs under the chain", 36, anchor="m")
        pill(im, (W - 28, 28), "From the statics, not the contact model", 26, anchor="r")
        f.put(im)
    f.close()


ALL = dict(speeds=speeds, side=side, crooked=crooked, handover=handover, driving=driving, cycle=cycle, random=random, algae=algae, latch=latch)
if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if x in ALL]
    for n in a or ALL:
        ALL[n]()
