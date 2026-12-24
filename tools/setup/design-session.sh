#!/bin/bash
# Start Claude Code with no way to look things up, so a design can only learn from approved references.
#
#   tools/setup/design-session.sh 2027
#
# Web tools, connectors and network commands are off. Team code folders and Downloads cannot be read.
# Approved robots go in cad-files/references. What the model remembers from training cannot be switched off:
# only a game released after its training is a clean test.
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 1
YEAR=${1:?which season? For example: tools/setup/design-session.sh 2027}
[ -f "docs/$YEAR/brief.md" ] || { echo "No docs/$YEAR/brief.md. Run bun tools/setup/new-season.ts $YEAR \"GAME NAME\" first."; exit 1; }
FILES=$(cd "${IHOT_FILES:-../cad-files}" 2> /dev/null && pwd)
exec claude --settings tools/setup/sealed.json --strict-mcp-config ${FILES:+--add-dir "$FILES"} --append-system-prompt "Follow docs/$YEAR/brief.md. Use only the $YEAR manual, the official field files and the approved references it names. Do not cite or copy robots you remember from the $YEAR season, and say so whenever a design choice comes from memory instead of a source or a calculation." "${@:2}"
