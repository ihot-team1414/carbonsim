"""Create fresh portable, static and source archives after running the production build."""

import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


years = [str(s['year']) for s in json.loads(Path('shared/ui/seasons.json').read_text()) if s['year'] != 2023]


def offline():
    root = Path("output")
    paths = ["Arm Lab.html", "Arm Lab Bench.html", *(f"Arm Lab {y}.html" for y in years)]
    # Bundle exactly the files linked by the season picker. Other experiments
    # under output/ may contain local data or old versions of the game.
    files = [root / name for name in paths]
    for item in files:
        if not item.is_file() or not item.stat().st_size:
            raise FileNotFoundError(f"Missing {item}. Run bun run build first.")
    output = root / "Arm Lab - Offline.zip"
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=7) as bundle:
        for item in files:
            bundle.write(item, item.name)
    with ZipFile(output) as bundle:
        assert bundle.testzip() is None
        assert bundle.namelist() == paths
        print(output, len(paths), "files", output.stat().st_size, "bytes")


def archive(name, files, base):
    output = Path("output") / ("Arm Lab - " + name + ".zip")
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=7) as bundle:
        for item in sorted(files):
            if item.is_file():
                bundle.write(item, item.relative_to(base))
    with ZipFile(output) as bundle:
        assert bundle.testzip() is None
        entries = set(bundle.namelist())
        assert {"index.html", "bench/index.html", *(f"{y}/index.html" for y in years)} <= entries
        if name == "source":
            assert {
                "shared/package.json",
                "src/2024/game.ts",
                "src/2024/ui/entry.tsx",
                "src/2023/ui/entry.tsx",
                "AGENTS.md",
                "api/matches.ts",
                "server/validate.ts",
                "public/2024/robot.bin",
                "public/robots/atoll.bin",
                "shared/ui/seasons.json",
                "shared/cad/step.py",
            } <= entries
        else:
            assert {"assembly.bin", "2024/robot.bin"} <= entries
        # The licensed website faces are only for Carbon's domain.
        assert not any("kmrwaldenburg-" in p.lower() for p in entries)
        assert not any(
            p.lower().endswith((".step", ".pkl", ".stp")) for p in bundle.namelist()
        )
        print(output, len(bundle.namelist()), "files", output.stat().st_size, "bytes")


if __name__ == "__main__":
    offline()
    site = (p for p in Path("dist").rglob("*") if not p.is_relative_to("dist/fonts"))
    archive("static site", site, "dist")
    source = [
        Path(p)
        for p in (
            "index.html",
            "package.json",
            "components.json",
            "bun.lock",
            "bunfig.toml",
            "tsconfig.json",
            "vite.config.ts",
            "README.md",
            "AGENTS.md",
            "TEACHING.md",
            ".gitignore",
            ".vercelignore",
            "vercel.json",
        )
    ]
    for folder in [*years, "bench", "public", "src", "tests", "tools", "api", "server", "shared", "docs"]:
        source.extend(
            p
            for p in Path(folder).rglob("*")
            if p.suffix
            in {
                ".md",
                ".csv",
                ".html",
                ".json",
                ".ts",
                ".tsx",
                ".webp",
                ".wav",
                ".mp3",
                ".svg",
                ".css",
                ".txt",
                ".png",
                ".bin",
                ".mjs",
                ".py",
                ".swift",
                ".sh",
            }
        )
    archive("source", source, ".")
