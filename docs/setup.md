# Set up a computer

```sh
git clone https://github.com/ihot-team1414/carbonsim && cd carbonsim
./setup.sh --from user@othermac:Documents/Codes/IHOT/cad-files
```

`setup.sh` installs what is missing, then proves it works: it plays a simulated match, builds the whole 2025 robot from its CAD source and renders a picture. It needs no administrator password and is safe to run again. `./setup.sh --check` only checks. On a Mac it needs [Homebrew](https://brew.sh). It is tested on Apple silicon Macs only.

| It installs | For |
| --- | --- |
| Bun, Node 22.12 or newer | The simulators |
| uv, then Python 3.12 with the exact versions in [uv.lock](../tools/setup/uv.lock) | CAD, checks and contact physics |
| Blender 4.5.3, in your own Applications folder | Pictures and films |
| ffmpeg | Films |

## Private files

This repository is public. Vendor CAD, 1414's robot CAD and the licensed typeface stay in a `cad-files` folder beside it, never in Git. [files.json](../tools/setup/files.json) lists what belongs there, where it came from and its checksum. Without it the web simulators still run, but CAD and renders do not. Copy the folder from another computer with `--from`, or by hand. Set `IHOT_FILES` to keep it somewhere else.

## Sign in yourself

- **GitHub**, to push: `gh auth login`
- **Modal**, only for rendering films on rented GPUs: `uvx modal token new`. Any Mac can render by itself, more slowly.
- **Claude Code**, to design with AI: `claude`

## Start a new season

```sh
bun tools/setup/new-season.ts 2027 "GAME NAME"
```

You get a page at `/2027/` with a robot you can drive on a made-up field, a rolling chassis in CAD with one example arm, all the CAD checks, a game-piece test and pictures. Then follow `docs/2027/start.md`. The real field, rules, pieces and mechanisms are yours to fill in.

`tools/setup/design-session.sh 2027` opens Claude Code with web search, connectors and network commands off, and team code folders out of reach, so a design can only learn from the manual and the robots in `cad-files/references`. It cannot remove what a model remembers from training. Only a game released after that training is a clean test.
