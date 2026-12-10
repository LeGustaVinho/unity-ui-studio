#!/bin/bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display alert "Node.js Required" message "Install Node.js LTS from https://nodejs.org and double-click Unity UI Studio.command again."' || true
  exit 1
fi

if [ ! -f "node_modules/electron/package.json" ]; then
  echo "[1/3] Installing dependencies..."
  npm install
fi

if [ ! -d "node_modules/electron/dist" ]; then
  echo "[2/3] Downloading Electron desktop runtime..."
  node "node_modules/electron/install.js"
fi

if [ ! -f "packages/web-editor/dist/index.html" ] || [ ! -f "packages/bridge-server/dist/server.js" ] || [ ! -f "packages/desktop/dist/main.cjs" ] || [ ! -f "packages/desktop/dist/app-runtime.cjs" ]; then
  echo "[3/3] Building Unity UI Studio..."
  npm run build
fi

nohup ./node_modules/.bin/electron packages/desktop >/dev/null 2>&1 &
