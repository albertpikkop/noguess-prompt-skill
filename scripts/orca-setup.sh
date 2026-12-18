#!/bin/sh
# Setup for a new worktree of this repo (Orca runs it from orca.yaml, scripts.setup).
# Safe to run again. Network: only npm ci for the WhatsApp gateway's pinned packages.
set -eu
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"

for tool in git python3 node npm; do
  command -v "$tool" >/dev/null 2>&1 || { echo "setup: $tool is missing; install it, then run sh scripts/orca-setup.sh again."; exit 1; }
done
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
[ "$NODE_MAJOR" -ge 20 ] || { echo "setup: Node.js 20 or newer is needed (found $(node -v))."; exit 1; }

# The WhatsApp gateway's tests need its packages (node_modules is not in git).
echo "setup: installing the WhatsApp gateway's packages (npm ci)..."
(cd plugins/whatsapp-gateway/server && npm ci --no-audit --no-fund --loglevel=error)

# Client text guard hooks. Without CLIENT_DENYLIST they refuse every commit, so turn them on
# only when the denylist file is there (README.md, "Client text guard").
if [ -n "${CLIENT_DENYLIST:-}" ] && [ -r "$CLIENT_DENYLIST" ]; then
  git config core.hooksPath .githooks
  echo "setup: client guard hooks on (.githooks)."
else
  echo "setup: client guard hooks left off: CLIENT_DENYLIST is not set to a readable file. CI still runs the guard."
fi

echo "setup: done. Tests: python3 scripts/test_install.py, python3 scripts/test_client_guard.py,"
echo "       node --test plugins/growtricity-basic/tests/keep-improving.test.mjs, and npm test in plugins/whatsapp-gateway/server."
