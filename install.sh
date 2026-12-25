#!/bin/sh
# Growtricity AI Lab: the Growtricity Basic course kit for Codex (Mac and Linux). Copies the kit's skills into
# $CODEX_HOME/skills (default ~/.codex/skills), where Codex finds them on its next start.
# No sudo. The only network use is git clone of two public repos. Re-run it to update.
# The kit's front door is growtricity-ai-lab (type "start"). It replaced growtricity-start,
# which this script removes when it finds it with the kit marker.
# It replaces only folders it installed itself (they hold a .growtricity-kit file). A folder
# of the same name that it did not install, a link, or anything outside the skills folder is
# left untouched and reported.
set -eu
KIT=$(cd "$(dirname "$0")" && pwd -P)
DEST="${CODEX_HOME:-$HOME/.codex}/skills"
BASE="${GT_KIT_GIT_BASE:-https://github.com/albertpikkop}"   # GT_KIT_GIT_BASE: for tests only
MARK=.growtricity-kit
if ! command -v git >/dev/null 2>&1; then
  echo "Git is missing. On a Mac, run: xcode-select --install  (then run this line again)."
  exit 1
fi
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
echo "Downloading the video and Meta skills..."
git clone -q --depth 1 "$BASE/remotion-ffmpeg-video-skill" "$TMP/remotion"
git clone -q --depth 1 "$BASE/meta-growth-system-skill" "$TMP/meta"
# Class 2 needs the Raw to Reel recipe (remotion-ffmpeg-video-skill c4b68e7 or later).
for f in references/raw-to-reel.md template/raw-to-reel/README.md; do
  [ -f "$TMP/remotion/skills/remotion-ffmpeg-video/$f" ] || {
    echo "The video skill download has no Raw to Reel ($f). Nothing installed. Run this line again later."; exit 1; }
done
mkdir -p "$DEST"
DEST_REAL=$(cd "$DEST" && pwd -P)
SKIPPED=""
copy() {
  name=$(basename "$1")
  [ -f "$1/SKILL.md" ] || { echo "Missing $1/SKILL.md, stopping."; exit 1; }
  target="$DEST_REAL/$name"
  if [ -L "$target" ]; then
    echo "  SKIPPED $name: $target is a link, left untouched."; SKIPPED="$SKIPPED $name"; return 0
  fi
  if [ -e "$target" ]; then
    if [ ! -d "$target" ] || [ "$(cd "$target" && pwd -P)" != "$DEST_REAL/$name" ] || [ ! -f "$target/$MARK" ]; then
      echo "  SKIPPED $name: $target was not installed by this kit, left untouched."
      SKIPPED="$SKIPPED $name"; return 0
    fi
    rm -rf "$target"
  fi
  cp -R "$1" "$target"
  echo "Installed by the Growtricity AI Lab kit installer. It may replace this folder on the next run." > "$target/$MARK"
  echo "  installed $name"
}
for s in \
  "$KIT/plugins/noguess/skills/noguess" \
  "$KIT/plugins/business-blueprint/skills/business-blueprint" \
  "$KIT/plugins/first-mvp/skills/first-mvp" \
  "$KIT/plugins/simple-english/skills/simple-english" \
  "$KIT/plugins/build-first-crm-sheets/skills/build-first-crm-sheets" \
  "$KIT/plugins/whatsapp-gateway/skills/whatsapp-gateway" \
  "$KIT"/plugins/growtricity-basic/skills/* \
  "$TMP/remotion/skills/remotion-ffmpeg-video" \
  "$TMP"/meta/skills/*; do
  copy "$s"
done
# One front door: growtricity-ai-lab replaced growtricity-start. Remove the old folder only when
# the new one landed and the old one is a real folder holding the kit marker.
OLD="$DEST_REAL/growtricity-start"
case " $SKIPPED " in
  *" growtricity-ai-lab "*) ;;
  *)
    if [ -d "$OLD" ] && [ ! -L "$OLD" ] && [ -f "$OLD/$MARK" ]; then
      rm -rf "$OLD"
      echo "  removed the old growtricity-start (growtricity-ai-lab is the front door now)"
    elif [ -e "$OLD" ] || [ -L "$OLD" ]; then
      echo "  NOTE: $OLD was not installed by this kit, left untouched. Move it away yourself so only growtricity-ai-lab answers \"start\"."
    fi ;;
esac
# The WhatsApp gateway's tools come from its MCP server: register it with Codex. Needs Node.js
# 20+; its packages download on first use, and sending stays off until the owner switches it on.
if command -v node >/dev/null 2>&1 && [ "$(node -p "process.versions.node.split('.')[0]")" -ge 20 ]; then
  if node "$KIT/plugins/whatsapp-gateway/server/bin/wa-gateway.js" install --codex --lazy --no-skill >/dev/null; then
    echo "  registered the WhatsApp gateway's tools for Codex"
  else
    echo "  WhatsApp gateway: could not register its tools with Codex (see plugins/whatsapp-gateway/README.md)."
  fi
else
  echo "  WhatsApp gateway: its tools need Node.js 20 or newer (nodejs.org). Install it, then run this line again."
fi
if [ -n "$SKIPPED" ]; then
  echo "Not installed:$SKIPPED. A folder with that name is already in $DEST_REAL. Move it away yourself, then run this line again."
  exit 1
fi
echo "Done. Skills are in $DEST_REAL. Close Codex and open it again, then type start."
