#!/bin/bash
# Set up a computer to design, simulate, render and play 1414's robots. Safe to run again at any time.
#
#   ./setup.sh                                   install what is missing, then check that everything works
#   ./setup.sh --from user@othermac:path/cad-files   also copy the private CAD files from another computer
#   ./setup.sh --check                           only check
#
# Private files live in ../cad-files (or $IHOT_FILES). Nothing here needs an administrator password.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")" || exit 1
ROOT=$PWD FILES=${IHOT_FILES:-$ROOT/../cad-files} FROM="" CHECK=0
while [ $# -gt 0 ]; do
  case $1 in
    --from) FROM=${2:?--from needs a folder, such as me@mac.local:Documents/cad-files}; shift ;;
    --check) CHECK=1 ;;
    *) sed -n '2,9p' "$0" | cut -c3-; exit 1 ;;
  esac
  shift
done
export PATH="$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export UV_PROJECT_ENVIRONMENT=$ROOT/.venv
OS=$(uname -s) ARCH=$(uname -m) LOG=$ROOT/output/setup.log PY=$ROOT/.venv/bin/python
mkdir -p output; : > "$LOG"
have() { command -v "$1" > /dev/null 2>&1; }
say() { printf '\n%s\n' "$*"; }
quiet() { echo "+ $*" >> "$LOG"; "$@" >> "$LOG" 2>&1; }
stop() { echo "  $*"; echo "  Details: $LOG"; exit 1; }
sum() { if have shasum; then shasum -a 256 "$1"; else sha256sum "$1"; fi | cut -d' ' -f1; }

BLENDER=4.5.3
blender_ok() { have blender && blender --version 2> /dev/null | grep -q "^Blender 4\.5"; }
get_blender() {
  local name want tmp app
  case $OS-$ARCH in
    Darwin-arm64) name=macos-arm64.dmg want=73ea841053b55404bb3a71a9a22366f1f8821787fe5c899f8b55a7fff929d01b ;;
    Darwin-x86_64) name=macos-x64.dmg want=c1fd8f30eef1b37918659ad65c504d30cebd3e5bac74dd54f7df1a311aeebe18 ;;
    Linux-x86_64) name=linux-x64.tar.xz want=975c58fcb244273838534bba771e64ad87739216b0f9b39a888531a49a72d845 ;;
    *) stop "Blender $BLENDER has no build for $OS $ARCH." ;;
  esac
  tmp=$(mktemp -d)
  quiet curl -fL --retry 3 -o "$tmp/$name" "https://download.blender.org/release/Blender4.5/blender-$BLENDER-$name" || stop "Could not download Blender."
  [ "$(sum "$tmp/$name")" = "$want" ] || stop "The Blender download is damaged or changed. Run this again."
  mkdir -p "$HOME/.local/bin"
  if [ "$OS" = Darwin ]; then
    app="$HOME/Applications/Blender $BLENDER.app"
    mkdir -p "$HOME/Applications" "$tmp/disk"
    quiet hdiutil attach -nobrowse -readonly -mountpoint "$tmp/disk" "$tmp/$name" || stop "Could not open the Blender disk image."
    quiet ditto "$tmp/disk/Blender.app" "$app"; local ok=$?
    quiet hdiutil detach "$tmp/disk"
    [ $ok = 0 ] || stop "Could not copy Blender to $app."
    printf '#!/bin/sh\nexec "%s/Contents/MacOS/Blender" "$@"\n' "$app" > "$HOME/.local/bin/blender"
  else
    mkdir -p "$HOME/.local/opt/blender-$BLENDER"
    quiet tar -xJf "$tmp/$name" -C "$HOME/.local/opt/blender-$BLENDER" --strip-components=1 || stop "Could not unpack Blender."
    printf '#!/bin/sh\nexec "%s" "$@"\n' "$HOME/.local/opt/blender-$BLENDER/blender" > "$HOME/.local/bin/blender"
  fi
  chmod +x "$HOME/.local/bin/blender"
  rm -rf "$tmp"
}

node_ok() { have node && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)'; }
need() { # name, how to test it, how to get it
  if eval "$2"; then echo "  $1: already here"; else echo "  $1: installing"; eval "$3" || stop "Could not install $1."; fi
}
brew_get() {
  have brew || stop "Install Homebrew from https://brew.sh first, then run this again. (On Linux, install $1 with your package manager.)"
  HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_UPGRADE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 quiet brew install "$1"
}

if [ $CHECK = 0 ]; then
  say "1. Programs"
  need git "have git" "stop 'Install git first.'"
  need Bun "have bun" "brew_get oven-sh/bun/bun"
  need "Node 22.12 or newer" node_ok "brew_get node"
  need uv "have uv" "brew_get uv"
  need ffmpeg "have ffmpeg" "brew_get ffmpeg"
  need "Blender $BLENDER (about 1 GB)" blender_ok get_blender

  say "2. Code libraries"
  quiet bun install --frozen-lockfile || stop "bun install failed."
  echo "  JavaScript: ready"
  quiet uv sync --project tools/setup --locked --python 3.12 || stop "uv sync failed."
  echo "  Python 3.12 with CAD and physics: ready"

  say "3. Private CAD files"
  if [ -n "$FROM" ]; then
    mkdir -p "$FILES"
    echo "  copying from $FROM"
    quiet rsync -a "${FROM%/}/" "$FILES/" || stop "Could not copy from $FROM."
  fi
fi

# Check each private file and link it into place
$( have node && echo node || echo bun ) - "$FILES" <<'JS'
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const base = path.resolve(process.argv[2])
let missing = 0
for (const f of JSON.parse(fs.readFileSync('tools/setup/files.json')).files) {
  const from = path.join(base, f.file)
  const ok = fs.existsSync(from) && fs.statSync(from).size === f.bytes && crypto.createHash('sha256').update(fs.readFileSync(from)).digest('hex') === f.sha256
  if (ok && f.to && !fs.existsSync(f.to)) {
    fs.mkdirSync(path.dirname(f.to), { recursive: true })
    fs.copyFileSync(from, f.to, fs.constants.COPYFILE_FICLONE)
  }
  if (!ok) {
    if (f.required) missing++
    console.log(`  ${fs.existsSync(from) ? 'different from the list' : 'missing'}: ${f.file} (${f.what}. From: ${f.source})`)
  }
}
console.log(missing ? `  ${missing} needed files are not in ${base}. The web simulator works without them. CAD and renders do not.` : `  all needed files are in ${base}`)
JS

say "$([ $CHECK = 1 ] && echo Checks || echo '4. Checks')"
BAD=0
check() { # label, command
  local t=$SECONDS
  if eval "$2" >> "$LOG" 2>&1; then printf '  ok       %s (%s s)\n' "$1" $((SECONDS - t)); else printf '  FAILED   %s\n' "$1"; BAD=$((BAD + 1)); fi
}
optional() { if eval "$2" >> "$LOG" 2>&1; then printf '  ok       %s\n' "$1"; else printf '  not set  %s\n' "$1: $3"; fi; }
check "code types" "bun run typecheck"
check "one simulated match" "bun tools/2025/match.ts 1 --traffic=0 | tee /dev/stderr 2>> '$LOG' | grep -q 'Deep climbs: 1 of 1'"
check "Python CAD and physics libraries" "'$PY' -c 'import OCP.BRep, mujoco, fcl, shapely, ezdxf, trimesh, numba, scipy, PIL'"
if [ -f output/2025/cots/A.step ] && [ -f output/2025/cots/x60.brep ]; then
  check "whole robot built from CAD source" "(cd tools/2025/cad && '$PY' supports.py | tee /dev/stderr 2>> '$LOG' | grep -q 'unsupported shafts: 0')"
else
  echo "  skipped  whole robot built from CAD source: needs the private CAD files"
fi
check "Blender renders a picture" "blender -b --python-exit-code 1 -P tools/setup/render_check.py -- output/setup-render.png"
check "ffmpeg writes video" "ffmpeg -v error -y -f lavfi -i testsrc=d=0.2:s=64x64 -pix_fmt yuv420p output/setup-check.mp4"
optional "team font" "'$PY' -c \"import sys;sys.path.insert(0,'tools');from fonts import face;sys.exit('Waldenburg' not in face())\"" "renders will use DIN Condensed. Add the font files to cad-files/fonts"
optional "Modal, for cloud renders" "[ -n \"\${MODAL_TOKEN_ID:-}\" ] || [ -s ~/.modal.toml ]" "run 'uvx modal token new' and sign in. This computer can render by itself, only slower"
optional "GitHub, for pushing" "gh api user" "run 'gh auth login'"
rm -f output/setup-check.mp4
case ":$(PATH=/usr/bin:/bin ${SHELL:-/bin/zsh} -lc 'echo $PATH' 2> /dev/null):" in *":$HOME/.local/bin:"*) ;; *) echo "  note     add ~/.local/bin to your PATH so 'blender' is found" ;; esac
if [ $BAD = 0 ]; then say "Ready. Start with: bun run dev"; else say "$BAD checks failed. Details: $LOG"; exit 1; fi
