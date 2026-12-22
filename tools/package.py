"""Create fresh static and source archives after running the production build."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def archive(name, files, base):
    output = Path("output") / ("Arm Lab - " + name + ".zip")
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=7) as bundle:
        for item in sorted(files):
            if item.is_file():
                bundle.write(item, item.relative_to(base))
    with ZipFile(output) as bundle:
        assert bundle.testzip() is None
        entries = set(bundle.namelist())
        assert {"index.html", "2024/index.html", "2025/index.html"} <= entries
        if name == "source":
            assert {
                "shared/package.json",
                "src/2024/game.ts",
                "src/2024/ui/entry.tsx",
                "src/2025/game.ts",
                "src/2025/ui/entry.tsx",
                "tools/2025/design.json",
                "src/2023/ui/entry.tsx",
                "AGENTS.md",
                "api/matches.ts",
                "server/validate.ts",
                "public/2024/robot.bin",
                "public/2025/robot.bin",
                "public/2025/field.bin",
                "shared/cad/step.py",
            } <= entries
        else:
            assert {
                "assembly.bin",
                "2024/robot.bin",
                "2025/robot.bin",
                "2025/field.bin",
            } <= entries
        # The licensed website faces are only for Carbon's domain.
        assert not any("kmrwaldenburg-" in p.lower() for p in entries)
        assert not any(
            p.lower().endswith((".step", ".pkl", ".stp")) for p in bundle.namelist()
        )
        print(output, len(bundle.namelist()), "files", output.stat().st_size, "bytes")


if __name__ == "__main__":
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
    for folder in ["2024", "2025", "public", "src", "tests", "tools", "api", "server", "shared", "docs"]:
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
