#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
. ./host/config.sh
out="dist/Device Together Host.app"
mkdir -p "$out/Contents/MacOS"
cat > "$out/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Device Together Host</string>
<key>CFBundleIdentifier</key><string>local.devicetogether.host</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleExecutable</key><string>DeviceTogetherHost</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
info="$out/Contents/Info.plist"
plutil -insert DTRoot -string "$PWD" "$info"
plutil -insert DTNode -string "$(command -v node)" "$info"
plutil -insert DTAddress -string "$DT_IP" "$info"
plutil -insert DTPort -string "$DT_PORT" "$info"
plutil -insert DTData -string "${DT_HOME:-$HOME/DeviceTogether}" "$info"
swiftc -module-cache-path "${TMPDIR:-/tmp}/dt-swift-cache" -O host/main.swift -o "$out/Contents/MacOS/DeviceTogetherHost"
codesign -s - --force "$out"
