#!/bin/sh
# Growtricity Basic kit for Codex (Mac and Linux). Copies the kit's skills into
# $CODEX_HOME/skills (default ~/.codex/skills), where Codex finds them on its next start.
# No sudo. The only network use is git clone of two public repos. Re-run it to update.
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
  echo "Installed by the Growtricity Basic kit installer. It may replace this folder on the next run." > "$target/$MARK"
  echo "  installed $name"
}
for s in \
  "$KIT/plugins/noguess/skills/noguess" \
  "$KIT/plugins/business-blueprint/skills/business-blueprint" \
  "$KIT/plugins/simple-english/skills/simple-english" \
  "$KIT/plugins/build-first-crm-sheets/skills/build-first-crm-sheets" \
  "$KIT"/plugins/growtricity-basic/skills/* \
  "$TMP/remotion/skills/remotion-ffmpeg-video" \
  "$TMP"/meta/skills/*; do
  copy "$s"
done
if [ -n "$SKIPPED" ]; then
  echo "Not installed:$SKIPPED. A folder with that name is already in $DEST_REAL. Move it away yourself, then run this line again."
  exit 1
fi
echo "Done. Skills are in $DEST_REAL. Close Codex and open it again, then type \$ to see them."
