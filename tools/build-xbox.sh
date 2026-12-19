#!/bin/sh
# Build locally with the macOS Command Line Tools. No installation or login item.
set -eu
cd "$(dirname "$0")/.."
app="output/Carbon Xbox Rumble.app"
mkdir -p "$app/Contents/MacOS"
swiftc -O tools/xbox-rumble.swift -o "$app/Contents/MacOS/CarbonXboxRumble"
cat >"$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.ihot1414.carbon.rumble</string>
<key>CFBundleName</key><string>Carbon Xbox Rumble</string>
<key>CFBundleExecutable</key><string>CarbonXboxRumble</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
codesign --force --sign - "$app"
printf 'Built %s\n' "$app"
