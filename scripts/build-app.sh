#!/usr/bin/env bash
set -euo pipefail

ROOT="/Users/zysuccess/Documents/Project/mac-pilot"
PKG="$ROOT/packages/desktop-swift"
BIN="$PKG/.build/release/mac-pilot-desktop"
APP_DIST="$ROOT/dist/MacPilot.app"
APP_USER="$HOME/Applications/MacPilot.app"
ICON_SRC="$ROOT/packages/chrome-extension/icons/icon512.png"

swift build --package-path "$PKG" -c release

rm -rf "$APP_DIST"
mkdir -p "$APP_DIST/Contents/MacOS" "$APP_DIST/Contents/Resources"
cp "$BIN" "$APP_DIST/Contents/MacOS/mac-pilot-desktop"
chmod +x "$APP_DIST/Contents/MacOS/mac-pilot-desktop"
if [[ -f "$ICON_SRC" ]]; then
  cp "$ICON_SRC" "$APP_DIST/Contents/Resources/AppIcon.png"
fi

cat > "$APP_DIST/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>mac-pilot-desktop</string>
  <key>CFBundleIdentifier</key>
  <string>com.macpilot.desktop</string>
  <key>CFBundleName</key>
  <string>MacPilot</string>
  <key>CFBundleDisplayName</key>
  <string>MacPilot</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>3.0.0</string>
  <key>CFBundleVersion</key>
  <string>3</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSScreenCaptureUsageDescription</key>
  <string>MacPilot needs Screen Recording permission to capture app windows for AI automation.</string>
</dict>
</plist>
PLIST

codesign --force --deep --sign - "$APP_DIST" >/dev/null 2>&1 || true

mkdir -p "$HOME/Applications"
rm -rf "$APP_USER"
cp -R "$APP_DIST" "$APP_USER"
echo "Built & signed: $APP_DIST -> $APP_USER"
