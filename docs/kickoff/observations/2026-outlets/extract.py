"""Verify the two centre tables from locally supplied silent match files.

No downloads, no image exports. Use the 1080p60 video-only source starting
at frame 0, saved as <video id>.mp4, one file for each of O, A and T.
"""

import argparse
import csv
import json
from pathlib import Path
import subprocess

import cv2 as cv
import numpy as np

cv.setNumThreads(1)
HERE = Path(__file__).resolve().parent
SOURCE = {"O": "O5U5A4eB5A4", "A": "cvB1j6Y15Nk", "T": "9BncilY0BfM"}
CROPS = {
    "O": [(602, 128, 865, 480), (1075, 141, 1325, 498)],
    "A": [(647, 438, 847, 686), (1055, 438, 1256, 686)],
    "T": [(632, 272, 844, 565), (1100, 272, 1300, 565),
          (445, 876, 624, 1079), (1405, 876, 1583, 1079)],
}


def read_csv(name):
    with (HERE / name).open(newline="") as f:
        return list(csv.DictReader(f))


def frames(path, wanted):
    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries",
        "stream=codec_type,width,height,start_time,avg_frame_rate", "-of", "json", str(path)
    ])
    streams = json.loads(probe)["streams"]
    if len(streams) != 1 or streams[0]["codec_type"] != "video":
        raise ValueError(f"Expected a video-only file at {path}")
    s = streams[0]
    if (s["width"], s["height"], s["avg_frame_rate"], float(s["start_time"])) != (
        1920, 1080, "60/1", 0
    ):
        raise ValueError(f"Check the frame grid for {path}")
    c = cv.VideoCapture(str(path), cv.CAP_FFMPEG, [cv.CAP_PROP_N_THREADS, 1])
    try:
        prev = -1
        for f in sorted(wanted):
            if f - prev > 130:
                c.set(cv.CAP_PROP_POS_FRAMES, f)
            else:
                for _ in range(f - prev - 1):
                    c.grab()
            ok, frame = c.read()
            if not ok or int(c.get(cv.CAP_PROP_POS_FRAMES)) != f + 1:
                raise IOError(f"Could not decode {path} frame {f}")
            prev = f
            yield f, frame
    finally:
        c.release()


def components(frame, box, key):
    x, y, right, bottom = box
    crop = frame[y:bottom, x:right]
    lower = (14, 80, 126) if key == "O" else (15, 64, 115)
    mask = cv.inRange(cv.cvtColor(crop, cv.COLOR_BGR2HSV), lower, (41, 255, 255))
    blue, green, red = cv.split(crop)
    strength = np.minimum(red, green).astype("float32") - blue
    mask = np.uint8((mask > 0) & (strength > 55))
    n, labels, stats, _ = cv.connectedComponentsWithStats(mask, 8)
    for j in range(1, n):
        left, top, width, height, area = stats[j]
        if not (26 <= area <= 700 and 4 <= width < 27 and 4 <= height < 24):
            continue
        rows, cols = np.where(labels[top:top + height, left:left + width] == j)
        u, v = cols + left, rows + top
        weights = np.maximum(strength[v, u] - 30, 0)
        yield (round(x + np.average(u, weights=weights), 2),
               round(y + np.average(v, weights=weights), 2))


def selected(window, detections):
    anchors = np.array([x.split() for x in window["anchors"].split("|")], float)
    side = int(window["side"])
    skip = set()
    for pair in window["drop"].split():
        a, b = map(int, pair.split("-"))
        skip.update(range(a, b + 1))
    groups = []
    for f in range(int(window["low"]), int(window["high"]) + 1):
        if f in skip or not detections[f, side]:
            continue
        options = np.array(detections[f, side])
        guess = [np.interp(f, anchors[:, 0], anchors[:, j]) for j in (1, 2)]
        distances = np.linalg.norm(options - guess, axis=1)
        if min(distances) > 10:
            continue
        point = options[np.argmin(distances)]
        if (groups and f == groups[-1][-1][0] + 1 and
                np.linalg.norm(groups[-1][-1][1] - point) < 1.8):
            groups[-1].append((f, point))
        else:
            groups.append([(f, point)])
    for group in groups:
        u, v = np.round(np.mean([p for _, p in group], axis=0), 3)
        yield (window["track"], group[0][0], group[-1][0], u, v)


def verify(root):
    prefixes = ("", "inset_")
    windows = {prefix: read_csv(prefix + "windows.csv") for prefix in prefixes}
    collected = {prefix: [] for prefix in prefixes}
    for key in sorted(SOURCE):
        wanted = {}
        for group in windows.values():
            for w in group:
                if w["key"] == key:
                    for f in range(int(w["low"]), int(w["high"]) + 1):
                        wanted.setdefault(f, set()).add(int(w["side"]))
        detections = {}
        for f, frame in frames(root / (SOURCE[key] + ".mp4"), wanted):
            for side in wanted[f]:
                detections[f, side] = list(components(frame, CROPS[key][side], key))
        for prefix in prefixes:
            for w in windows[prefix]:
                if w["key"] == key:
                    collected[prefix].extend(selected(w, detections))
    for prefix, table in collected.items():
        name = prefix + "centres.csv"
        expected = read_csv(name)
        if len(expected) != len(table):
            raise ValueError(f"{name} expected {len(expected)} observations, found {len(table)}")
        for row, (track, start, stop, u, v) in zip(expected, table):
            if ((row["track"], int(row["frame_first"]), int(row["frame_last"])) !=
                    (track, start, stop) or abs(float(row["u_px"]) - u) > .0011 or
                    abs(float(row["v_px"]) - v) > .0011):
                raise ValueError(f"{name} mismatch at {track} {start}–{stop}, check encoding")
        print(name, len(table), "observations match")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    verify(parser.parse_args().directory)
