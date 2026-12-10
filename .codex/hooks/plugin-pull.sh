#!/usr/bin/env bash
# Codex PostToolUse → F1 Dev Tools --pull (tools/agent/build-f1-dev-tools.mjs --hook). Codex edits an installed plugin
# in place and bumps its version per edit; when an apply_patch or shell call touched the f1-dev-tools plugin cache, or
# reinstalled a plugin, this pulls the edit back into the checkout at once (three-way against the build's
# .f1-build.json) and tells the model what it wrote, so the session commits it. Advisory: never blocks, always exit 0.
DIR=$(cd "$(dirname "$0")/../.." && pwd)
node "$DIR/tools/agent/build-f1-dev-tools.mjs" --hook || true
exit 0
