#!/bin/sh
# WhatsApp gateway: set up on a Mac (or Linux) for Codex, and the wa-gateway command.
#   curl -fsSL https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.sh | sh
# Claude Code users can install the plugin instead (see README); run with WA_GATEWAY_CLAUDE=1
# to also register the MCP server with Claude Code directly.
set -eu

command -v node >/dev/null 2>&1 || { echo "Node.js is missing. Install the LTS from nodejs.org (Mac: brew install node), then run this again."; exit 1; }
MAJOR=$(node -p "process.versions.node.split('.')[0]")
[ "$MAJOR" -ge 20 ] || { echo "Node.js 20 or newer is needed (found $(node -v))."; exit 1; }
command -v git >/dev/null 2>&1 || { echo "git is missing. On a Mac run: xcode-select --install"; exit 1; }

HOME_DIR="${WA_GATEWAY_HOME:-$HOME/.whatsapp-gateway}"
SRC="$HOME_DIR/src"
if [ -n "${WA_GATEWAY_SRC:-}" ]; then
  SRC="$WA_GATEWAY_SRC"   # a local checkout (tests, or an offline copy)
elif [ -d "$SRC/.git" ]; then
  # Fast-forward only: local edits are never thrown away, and old code is never reinstalled.
  git -C "$SRC" pull --ff-only --quiet || {
    echo "Could not update $SRC (git pull failed: no internet, or files in that folder were changed by hand). Nothing was installed or changed. Check the internet and run this line again; if it still fails, move that src folder away and run it again."
    exit 1
  }
else
  mkdir -p "$HOME_DIR"; chmod 700 "$HOME_DIR"
  git clone --depth 1 --quiet "${WA_GATEWAY_REPO:-https://github.com/albertpikkop/noguess-prompt-skill}" "$SRC"   # WA_GATEWAY_REPO: for tests only
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Note: ffmpeg is not installed. Videos will go without thumbnails and audio as a file, not a voice note."
  echo "      To add it on a Mac: brew install ffmpeg"
fi

FLAGS="install --codex"
[ "${WA_GATEWAY_CLAUDE:-}" = "1" ] && FLAGS="$FLAGS --claude"
# shellcheck disable=SC2086
node "$SRC/plugins/whatsapp-gateway/server/bin/wa-gateway.js" $FLAGS

BIN="$HOME_DIR/bin"
case ":$PATH:" in
  *":$BIN:"*) ;;
  *)
    for RC in "$HOME/.zshrc" "$HOME/.bashrc"; do
      [ -f "$RC" ] || [ "$RC" = "$HOME/.zshrc" ] || continue
      grep -qs "whatsapp-gateway/bin" "$RC" || printf '\nexport PATH="%s:$PATH"\n' "$BIN" >> "$RC"
    done
    echo "Added $BIN to your PATH in your shell profile. Open a new terminal to use the wa-gateway command."
    ;;
esac
echo
echo 'Done. Restart Codex, then ask it: "link my WhatsApp". Or in a new terminal: wa-gateway link'
