"""Path-trace the reveal on Modal GPUs. Run from any folder, with $REVEAL holding the scene and logs.

uvx modal run cloud.py --mode test --frames 60,300 --res 960x540 --samples 32 --out look
uvx modal run cloud.py --mode full --res 3840x2160 --samples 64 --out final
"""

import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import modal

R = "/repo"
ROOT = Path(__file__).resolve().parents[3] if modal.is_local() else Path(R)
H = os.environ.get("REVEAL", str(ROOT / "output/2025/reveal"))
DRV = "620.70.10"
URL = "https://download.blender.org/release/Blender4.5/blender-4.5.3-linux-x64.tar.xz"
image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("curl", "xz-utils", "libx11-6", "libxi6", "libxxf86vm1", "libxfixes3", "libxrender1", "libxkbcommon0", "libsm6", "libice6", "libgl1", "libegl1", "libgomp1", "kmod")
    .run_commands(f"mkdir -p /opt/blender && curl -sSL {URL} | tar -xJ -C /opt/blender --strip-components=1", "/opt/blender/blender --version")
    .run_commands(  # Modal mounts CUDA but not OptiX, so take NVIDIA's own copy for the same driver version
        f"curl -sSL -o /tmp/d.run https://us.download.nvidia.com/tesla/{DRV}/NVIDIA-Linux-x86_64-{DRV}.run && sh /tmp/d.run -x --target /tmp/d > /dev/null"
        f" && mkdir -p /opt/optix /usr/share/nvidia && cp /tmp/d/libnvoptix.so.{DRV} /tmp/d/libnvidia-rtcore.so.{DRV} /opt/optix/ && cp /tmp/d/nvoptix.bin /usr/share/nvidia/"
        f" && ln -s libnvoptix.so.{DRV} /opt/optix/libnvoptix.so.1 && rm -rf /tmp/d /tmp/d.run && ls -la /opt/optix"
    )
    .env({"NVIDIA_DRIVER_CAPABILITIES": "all"})
    .env({"REVEAL": "/data"})
)
if modal.is_local():
    image = image.add_local_file(f"{H}/reveal.blend", "/data/reveal.blend")
    for n in ("solo.json", "traffic.json"):
        image = image.add_local_file(f"{H}/{n}", f"/data/{n}")
    for n in ("speeds", "crooked", "driving", "handover", "slow", "algae", "latch"):
        image = image.add_local_file(ROOT / f"output/2025/runs/{n}.json", f"/data/runs/{n}.json")
    image = image.add_local_file(ROOT / "tools/fonts.py", f"{R}/tools/fonts.py")
    for n in ("design.json", "render/scene.py", "render/rig.py", "reveal/look.py", "reveal/film.py"):
        image = image.add_local_file(ROOT / f"tools/2025/{n}", f"{R}/tools/2025/{n}")
app = modal.App("atoll-reveal", image=image)


@app.function(gpu="L40S", max_containers=10, cpu=4, memory=24576, timeout=3600, retries=2, scaledown_window=20)
def work(mode, spec, opts, procs=1):
    out = Path("/tmp/out")
    subprocess.run(["rm", "-rf", str(out)])
    t = time.time()
    drv = subprocess.run("nvidia-smi --query-gpu=driver_version --format=csv,noheader", shell=True, capture_output=True, text=True).stdout.strip()
    env = {**os.environ, "LD_LIBRARY_PATH": "/opt/optix:" + os.environ.get("LD_LIBRARY_PATH", "")} if drv == DRV else dict(os.environ)
    if mode == "range" and procs > 1:  # several Blenders share the GPU, so it stays busy while each prepares its next frame
        a, b = int(spec[0]), int(spec[1])
        cut = [a + (b + 1 - a) * k // procs for k in range(procs + 1)]
        parts = [(cut[k], cut[k + 1] - 1) for k in range(procs)]
    elif mode == "still" and procs > 1:
        parts = [spec[k::procs] for k in range(procs) if spec[k::procs]]
    else:
        parts = [spec]
    ps = [subprocess.Popen(["/opt/blender/blender", "-b", "-P", f"{R}/tools/2025/reveal/film.py", "--", mode, str(out), *[str(x) for x in q], *opts], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env) for q in parts]
    with ThreadPoolExecutor() as pool:
        text = "".join(pool.map(lambda q: q.communicate()[0], ps))
    log = [f"DRIVER {drv}"] + [l for l in text.splitlines() if l.startswith(("DEVICE", "BUILT", "FRAME", "DONE", "Traceback", "  File")) or "rror" in l]
    return {f.name: f.read_bytes() for f in sorted(out.glob("*"))}, log[-40:], time.time() - t


@app.local_entrypoint()
def main(mode: str = "test", frames: str = "60", samples: int = 64, chunk: int = 60, out: str = "test", procs: int = 1, res: str = "1920x1080", thr: float = 0.015, first: int = 0, last: int = -1, split: int = 1, step: int = 1):
    import json

    opts = [f"--samples={samples}", f"--res={res}", f"--thr={thr}"]
    total = sum(q["frames"] for q in json.loads((Path(H) / "shots.json").read_text()))
    last = total - 1 if last < 0 else last
    d = Path(H) / out
    d.mkdir(exist_ok=True)
    t = time.time()
    if mode == "test":
        spec = [int(f) for f in frames.split(",")] if step == 1 else list(range(first, last + 1, step))
        jobs = [("still", spec[k::split], opts, procs) for k in range(split) if spec[k::split]]
    else:
        jobs = [("range", (a, min(last, a + chunk - 1)), opts, procs) for a in range(first, last + 1, chunk) if any(not (d / f"{n:05d}.jpg").exists() for n in range(a, min(last, a + chunk - 1) + 1))]
    print("JOBS", len(jobs), flush=True)
    busy = done = 0
    for files, log, sec in work.starmap(jobs, order_outputs=False):
        for k, v in files.items():
            (d / k).write_bytes(v)
        busy += sec
        done += len(files)
        if mode == "test":
            print("\n".join(log))
        print(f"GOT {done} frames, {busy / 3600:.2f} GPU h, {time.time() - t:.0f} s | {log[-1]}", flush=True)
    print("ALL DONE", len(list(d.glob("*.jpg"))), flush=True)
