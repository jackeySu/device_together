#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
. ./host/config.sh
cd client
export CGO_ENABLED=0
out=../dist
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"
cert=$(base64 < "${DT_HOME:-$HOME/DeviceTogether}/Private/cert.pem" | tr -d '\n')
flags="-s -w -X main.certB64=$cert -X main.address=$DT_IP:$DT_PORT"
app="$tmp/Device Together.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Device Together</string>
<key>CFBundleIdentifier</key><string>local.devicetogether.client</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleExecutable</key><string>DeviceTogether</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSLocalNetworkUsageDescription</key><string>发现并连接你批准的 Device Together 主机。</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
for arch in arm64 amd64; do
 GOOS=darwin GOARCH=$arch go build -trimpath -ldflags "$flags" -o "$tmp/$arch" .
done
lipo -create "$tmp/arm64" "$tmp/amd64" -output "$app/Contents/MacOS/DeviceTogether"
codesign -s - --force "$app"
codesign --verify --strict "$app"
ditto -c -k --keepParent "$app" "$tmp/DeviceTogether-Mac.zip"
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-H=windowsgui $flags" -o "$tmp/DeviceTogether-Windows-x64.exe" .
mv "$tmp/DeviceTogether-Mac.zip" "$tmp/DeviceTogether-Windows-x64.exe" "$out/"
