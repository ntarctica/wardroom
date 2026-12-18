# Sourced by verbs. Repository root, local binaries, and Xcode when present.
cd "$(dirname "$0")/.." || exit 1
PATH="$PWD/node_modules/.bin:$PATH"
export PATH

# A fresh checkout (CI) has no node_modules: install exactly what the lockfile pins, without install scripts.
if [ ! -d node_modules ]; then npm ci --ignore-scripts --no-audit --no-fund >&2; fi

# Swift steps run only on macOS with full Xcode. xcode-select may point at the Command Line Tools, which cannot
# build Swift packages here, so prefer /Applications/Xcode.app when it exists.
apple=false
if [ "$(uname)" = Darwin ]; then
  if [ -z "${DEVELOPER_DIR:-}" ] && [ -d /Applications/Xcode.app ]; then
    DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
    export DEVELOPER_DIR
  fi
  if xcodebuild -version >/dev/null 2>&1; then apple=true; fi
fi

worker_types() {
  [ -f server/worker-configuration.d.ts ] && [ server/worker-configuration.d.ts -nt server/wrangler.jsonc ] && return 0
  wrangler types server/worker-configuration.d.ts --config server/wrangler.jsonc >/dev/null
}

kit_dir=apple/WardroomKit
has_kit() { $apple && [ -f "$kit_dir/Package.swift" ]; }
has_app() { $apple && [ -d apple/Wardroom.xcodeproj ]; }
WRANGLER_HIDE_BANNER=true; export WRANGLER_HIDE_BANNER
