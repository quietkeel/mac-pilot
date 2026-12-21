#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXT_DIR="$ROOT/packages/chrome-extension"
OUT_DIR="$ROOT/dist"
VERSION=$(python3 -c "import json; print(json.load(open('$EXT_DIR/manifest.json'))['version'])")
OUT_ZIP="$OUT_DIR/mac-pilot-extension-v${VERSION}.zip"

mkdir -p "$OUT_DIR"
rm -f "$OUT_ZIP"
(cd "$EXT_DIR" && zip -qr "$OUT_ZIP" manifest.json background.js popup.html popup.js icons _locales -x "*.DS_Store" -x "icons/icon512.png")
ls -lh "$OUT_ZIP"
