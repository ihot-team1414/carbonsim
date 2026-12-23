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
FONT = "/System/Library/Fonts/SFNS.ttf"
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


def speeds():
    side_by_side("1 floor pickup at 5, 10 and 15 ft per s", [Clip("speeds", str(i)) for i in range(3)], ["5 ft/s", "10 ft/s", "15 ft/s"], 30, "Slowed 8 times. Tape lines are 1 ft apart.", repeat=1)


def mouth():
    """The two outer rollers up close, with what touches the coral and how fast it spins."""
    q = runs("mouth")
    c = [Clip("mouth", str(i)) for i in range(3)]
    f = Film("1b between the two outer rollers", 30)
    names = {"A": "front roller", "B": "upper roller", "C": "inner roller", "K1": "wall", "K2": "wall", "K3": "wall", "I1": "belts", "carpet": "carpet", "roll": "belts", "bumper": "bumper"}
    start = [next(x["t"] for x in r["frames"] if "A" in x["touch"]) for r in q]
    n = max(x.n for x in c)
    for i in range(n + 25):
        im = Image.new("RGB", (W, H), (6, 7, 10))
        for k, x in enumerate(c):
            g = x[i].resize((720, 1080), Image.LANCZOS).crop((40, 0, 680, 1080))
            im.paste(g, (k * 640, 0))
            t = start[k] - 0.03 + min(i, x.n - 1) / 30 / 20
            fr = min(q[k]["frames"], key=lambda z: abs(z["t"] - t))
            near = [z for z in q[k]["frames"] if abs(z["t"] - t) < 0.006]
            on = []
            for z in near:
                for w, lb in z["touch"].items():
                    if lb > 0.5 and names.get(w) and names[w] not in on:
                        on.append(names[w])
            pill(im, (k * 640 + 24, 24), q[k]["title"], 38)
            pill(im, (k * 640 + 24, 98), f"{max(0, 1000 * (t - start[k])):.0f} ms after touch", 26)
            pill(im, (k * 640 + 24, H - 148), f"Coral spin {abs(fr['spin'])} rpm", 28)
            pill(im, (k * 640 + 24, H - 86), "Touching: " + (", ".join(sorted(on, key=list(dict.fromkeys(names.values())).index)) or "nothing"), 26)
        d = ImageDraw.Draw(im)
        for k in (1, 2):
            d.line((k * 640, 0, k * 640, H), fill=(6, 7, 10), width=6)
        pill(im, (W - 24, 24), "Slowed 20 times", 26, anchor="r")
        f.put(im)
    f.close()


def side():
    m = marks(runs("slow")[0])
    k = 14
    t = lambda s: (s - 0.03) * k
    single("side", "0", 30, [(0, "Cutaway, slowed 14 times. 10 ft/s"), (t(0.12), "The front roller rides over the coral and presses it on the wall"), (t(m["aboard"] - 0.09), "The powered wall lifts it over the bumper"), (t(m["aboard"] + 0.03), "Belts below, rollers above: it cannot spin in place"), (t(m["docked"] - 0.05), "Seated on the pads. The intake stays down as a gate"), (t(m["grip"] - 0.03), "Wheels closed"), (t(m["lift"]), "Lift, and only now the intake folds")], out="2 inside the intake")


def crooked():
    q = runs("crooked")
    f = Film("3 off centre and crooked", 30)
    c = [Clip("crooked", str(i)) for i in range(4)]
    n = max(x.n for x in c)
    for i in range(n + 24):
        im = Image.new("RGB", (W, H))
        for k, x in enumerate(c):
            im.paste(x[i], ((k % 2) * 960, (k // 2) * 540))
            done = i >= x.n - 1
            pill(im, ((k % 2) * 960 + 24, (k // 2) * 540 + 22), f"{x.meta['title']}, {q[k]['setup']['speed']:g} ft/s", 32, dot=GOOD if done and x.meta["result"]["held"] else BAD if done else None)
        d = ImageDraw.Draw(im)
        d.line((960, 0, 960, H), fill=(6, 7, 10), width=6)
        d.line((0, 540, W, 540), fill=(6, 7, 10), width=6)
        pill(im, (W - 28, H - 76), "Slowed 7 times", 26, anchor="r")
        f.put(im)
    f.close()


def handoff():
    r = runs("handoff")[0]
    m = marks(r)
    t0 = m["docked"] - 0.16
    a, b = Clip("handoff", "side"), Clip("handoff", "front")
    f = Film("4 handoff", 30)
    notes = [(t0, "Settling against the pads"), (m["docked"], "Two sensors agree: seated. Tool comes down"), (m["grip"] - 0.05, "Last 3 in at 45 in/s: wheels close on the coral"), (m["grip"], "Wheels hold position for 0.06 s"), (m["lift"], "Lift. The wheels roll it onto centre")]
    for i in range(a.n + 25):
        im = Image.new("RGB", (W, H))
        im.paste(a[i], (0, 0))
        im.paste(b[i], (960, 0))
        ImageDraw.Draw(im).line((960, 0, 960, H), fill=(6, 7, 10), width=6)
        t = t0 + i / 30 / 9
        pill(im, (28, 28), "Side, cut away", 32)
        pill(im, (988, 28), "Front, cut away", 32)
        text = [x for s, x in notes if t >= s][-1]
        pill(im, (W / 2, H - 104), text, 38, anchor="m")
        pill(im, (W - 28, 28), "Slowed 9 times", 28, anchor="r")
        f.put(im)
    f.close()


def driving():
    q = runs("driving")
    f = Film("5 handoff while driving hard", 30)
    for k, r in enumerate(q):
        a, b = Clip("driving", f"{k}-out"), Clip("driving", f"{k}-cut")
        m = marks(r)
        for i in range(a.n + 18):
            im = Image.new("RGB", (W, H))
            im.paste(a[i], (0, 0))
            im.paste(b[i], (960, 0))
            ImageDraw.Draw(im).line((960, 0, 960, H), fill=(6, 7, 10), width=6)
            t = 0.10 + i / 30 / 5
            pill(im, (28, 28), f"{r['title']} at {r['setup']['speed']:g} ft/s", 38)
            stage = "Coming in" if t < m["aboard"] else "Indexing" if t < m["docked"] else "Seated" if t < m["grip"] else "Gripped" if t < m["lift"] + 0.05 else "Held"
            pill(im, (988, 28), stage, 34, dot=GOOD if stage == "Held" else (250, 180, 40))
            pill(im, (W - 28, H - 76), "About 1 g. Slowed 5 times", 26, anchor="r")
            f.put(im)
    f.close()


def cycle():
    f = Film("6 pickup to reef on the field", 60)
    single("cycle", "real", 60, [(0, "Real time. 12 ft/s, turn, stop at the branch")], film=f, hold=0.6)
    c = Clip("cycle", "slow")
    m = marks(runs("cycle")[0])
    for i in range(c.n + 20):
        im = c[i]
        t = 0.12 + i / 30 / 4
        text = "Coral meets the rollers" if t < m["aboard"] else "Turning at full effort while it indexes" if t < m["docked"] else "Seated and gripped on the move" if t < m["lift"] else "Lift to L3 on the way in"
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
            m = marks(r[k])
            ok, end = r[k]["result"]["held"], m.get("lift", 1.2) + 0.12
            if t >= end:
                good, bad = good + ok, bad + (not ok)
                d.rectangle((X + 2, Y + 2, X + 237, Y + 213), outline=(GOOD if ok else BAD) + (255,), width=4)
            pill(im, (X + 8, Y + 8), f"{r[k]['setup']['speed']:.0f} ft/s", 17)
        pill(im, (W / 2, H - 78), f"Held {good}   Lost {bad}   of 40.  5 to 15 ft/s, up to 3 in off, up to 20 deg crooked, full-effort driving", 28, anchor="m")
        f.put(im)
    f.close()


def fails():
    side_by_side("fails", [Clip("fails", str(i)) for i in range(2)], ["End-on coral", "60 deg crooked, 2 in off"], 30, "What still fails. Slowed 6 times.", out="8 what still fails")


def old():
    """The old frames come from a build of the first version: pass its frames folder after --old."""
    global FRAMES
    keep = FRAMES
    FRAMES = Path(sys.argv[sys.argv.index("--old") + 1]) if "--old" in sys.argv else keep
    a = Clip("old", "1")
    FRAMES = keep
    side_by_side("old", [a, Clip("new", "0")], ["Before: the intake I showed you, 10 ft/s", "Now, 10 ft/s"], 30, "Slowed 6 times", out="0 old intake against new")


def latch():
    f = Film("9 how the climber grabs", 30)
    for k, title in ((0, "Straight in"), (1, "3/4 in off centre, 3 deg crooked")):
        a, b = Clip("latch", f"{k}-wide"), Clip("latch", f"{k}-top")
        q = runs("latch")[k]["frames"]
        for i in range(a.n):
            im = Image.new("RGB", (W, H))
            im.paste(a[i], (0, 0))
            im.paste(b[i], (960, 0))
            ImageDraw.Draw(im).line((960, 0, 960, H), fill=(6, 7, 10), width=6)
            t = 0.35 + i / 30 / 3.5
            g = min(q, key=lambda x: abs(x["t"] - t))
            seen = max((max(x["gate"]) for x in q if x["t"] <= t), default=0)
            text = "Backing into the hanging cage" if seen < 8 else "Pipes push the gates open" if max(g["gate"]) > 12 else "Gates snap shut behind the pipes"
            pill(im, (28, 28), title, 36)
            pill(im, (988, 28), "From above, cut away", 32)
            pill(im, (W / 2, H - 104), text, 38, anchor="m")
            pill(im, (W - 28, 28), "Slowed 3.5 times", 26, anchor="r")
            f.put(im)
    f.close()


ALL = dict(old=old, speeds=speeds, mouth=mouth, side=side, crooked=crooked, handoff=handoff, driving=driving, cycle=cycle, random=random, fails=fails, latch=latch)
if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if x in ALL]
    for n in a or ALL:
        ALL[n]()
