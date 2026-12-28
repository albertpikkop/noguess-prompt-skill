#!/bin/sh
# An update over an old install on Mac or Linux with the old service running: install the old
# version, start its service, then run this checkout's install.sh. Checks: the old service was
# alive (process and /health) right before, and afterwards the new version runs in a new process.
#   sh update-round.sh <checkout of the old version> <expected old version> <this checkout>
# Uses $HOME/.whatsapp-gateway: run it with HOME set to a temporary folder (or on a CI machine).
set -eu
OLD_SRC=$1; OLD_VERSION=$2; NEW_SRC=$3
W="$HOME/.whatsapp-gateway"
fail() { echo "FAIL $*"; exit 1; }
field() { node -p "require('$W/service.json').$1"; }
answers() { # pid port token
  node -e '
    const [pid, port, token] = process.argv.slice(1)
    require("http").get({ host: "127.0.0.1", port, path: "/health", headers: { authorization: "Bearer " + token }, timeout: 5000 }, r => {
      let s = ""; r.on("data", c => s += c); r.on("end", () => { try { const b = JSON.parse(s); process.exit(b.ok && String(b.pid) === pid ? 0 : 1) } catch { process.exit(1) } })
    }).on("error", () => process.exit(1))' "$1" "$2" "$3"
}

WA_GATEWAY_SRC="$OLD_SRC" sh "$OLD_SRC/plugins/whatsapp-gateway/install.sh" > /dev/null
"$W/bin/wa-gateway" start > /dev/null
[ "$(field version)" = "$OLD_VERSION" ] || fail "the old service is $(field version), not $OLD_VERSION"
OLD_PID=$(field pid); OLD_PORT=$(field port); OLD_TOKEN=$(field token)
kill -0 "$OLD_PID" 2>/dev/null && answers "$OLD_PID" "$OLD_PORT" "$OLD_TOKEN" || fail "the old service (pid $OLD_PID) is not alive right before the update"
echo "ok   old service $OLD_VERSION alive right before the update (process and /health, pid $OLD_PID)"

WA_GATEWAY_SRC="$NEW_SRC" sh "$NEW_SRC/plugins/whatsapp-gateway/install.sh" > /dev/null
"$W/bin/wa-gateway" status > /dev/null
WANT=$(node -p "require('$NEW_SRC/plugins/whatsapp-gateway/server/package.json').version")
NEW_PID=$(field pid)
[ "$(field version)" = "$WANT" ] || fail "the service is $(field version), not $WANT"
[ "$NEW_PID" != "$OLD_PID" ] || fail 'the old service was not restarted'
for i in $(seq 1 50); do kill -0 "$OLD_PID" 2>/dev/null || break; sleep 0.2; done
! kill -0 "$OLD_PID" 2>/dev/null || fail "the old service (pid $OLD_PID) is still running"
answers "$NEW_PID" "$(field port)" "$(field token)" || fail 'the new service does not answer /health'
echo "ok   service restarted: pid $OLD_PID -> $NEW_PID, version $WANT"
"$W/bin/wa-gateway" stop > /dev/null
echo 'update round passed'
