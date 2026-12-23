"""Turn a CC0 hangar panorama into the roof behind the drape. Writes hall.npy and hall.hdr."""
import cv2
import numpy as np

src = cv2.imread("sources/hangar_interior.hdr", cv2.IMREAD_UNCHANGED).astype(np.float32)
h, w = src.shape[:2]
# Mirror the half of the hall without the open door about its two ends.
centre, quarter = int(w * 60 / 360), w // 4
half = np.roll(src, -(centre - quarter), axis=1)[:, : w // 2]
hall = np.roll(np.concatenate([half, half[:, ::-1]], 1), quarter, axis=1)
# Keep only what is above the parked aircraft, stretched down to the horizon.
H = 1024
lat = 90 * (1 - (np.arange(H) + 0.5) / H)
seen = np.where(lat > 3, 17.5 + (lat - 3) * 72.5 / 87, 17.5 + (lat - 3) * 0.35)
u, v = np.meshgrid(np.arange(w, dtype=np.float32), ((0.5 - seen / 180) * h - 0.5).astype(np.float32))
hall = cv2.remap(hall, u, v, cv2.INTER_LINEAR)
luma = np.array([0.0722, 0.7152, 0.2126], np.float32)
hall /= np.median((hall @ luma)[H // 3 :])
grey = (hall @ luma)[..., None]
# Take most of the daylight colour off. The show is at night, so the skylights
# end up barely lighter than the roof around them.
out = (grey + (hall - grey) * 0.34) * np.array([1.07, 1.0, 0.95], np.float32)
bright = np.clip((grey - 4) / 8, 0, 1)
out = (out * (1 - bright) + 1.5 * bright) * 0.034
# Far walls fall away from the rig.
out *= 0.42 + 0.9 * np.clip((lat[:, None, None] - 6) / 50, 0, 1)
out = np.minimum(out, 0.45).astype(np.float32)
np.save("hall.npy", out)
cv2.imwrite("hall.hdr", np.concatenate([out, np.full_like(out, 0.02)], 0))
