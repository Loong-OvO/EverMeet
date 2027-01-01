#!/bin/sh
# Run from the project root. Both ends of this disposable link stay in
# the same private namespace. Chromium needs a local route to gather ICE.
set -eu
test -x node_modules/electron/dist/electron || { echo 'Install the locked Electron locally first' >&2; exit 1; }
mkdir -p out
profile=$(mktemp -d "$PWD/out/sdk-XXXXXXXX")
output=${EVERMEET_UI_SHOTS:-"$profile"}
mkdir -p "$output"
export EVERMEET_UI_SHOTS="$(realpath "$output")"
EVERMEET_SDK_CASE="${1:-all}" env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS -u XDG_RUNTIME_DIR TMPDIR="$profile" HOME="$profile" PLUS_SDK_TEST=isolated \
unshare --user --map-current-user --net --keep-caps sh -ec '
    ip link set lo up
    ip link add stats0 type veth peer name stats1
    ip link set stats0 up
    ip link set stats1 up
    ip address add 192.0.2.1/24 dev stats0
    ip route add default dev stats0
    exec "$@"
' isolated setpriv --inh-caps=-all --ambient-caps=-all --bounding-set=-all \
    bwrap --unshare-user --ro-bind / / --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /sys --proc /proc \
    --bind "$profile" "$profile" --bind "$EVERMEET_UI_SHOTS" "$EVERMEET_UI_SHOTS" -- \
sh -ec '
    # The member lifecycle test terminates its own isolated renderer.
    ulimit -c 0
    export XDG_SESSION_TYPE=x11
    steps="first restart wait promote cookies cleared chat moderation reconnect media portal"
    case "$EVERMEET_SDK_CASE" in
        recovery) steps=recovery ;;
        reconnect) steps=reconnect ;;
        sharing) steps="media portal" ;;
    esac
    for step in $steps; do
        if [ "$step" = recovery ]; then export XDG_SESSION_TYPE=wayland; fi
        if [ "$step" = portal ]; then
            export XDG_SESSION_TYPE=wayland EVERMEET_UI_SHOTS="$EVERMEET_UI_SHOTS/portal"
            mkdir -p "$EVERMEET_UI_SHOTS"
            step=media
        fi
        timeout 160s node_modules/.bin/electron --headless --ozone-platform=headless --disable-gpu --alsa-output-device=null \
    --use-fake-device-for-media-stream --user-data-dir="$HOME" . --offline-sdk "--step=$step"
    done
'

# Inspect only this run's synthetic profile, without printing any contents.
node - "$profile" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
function inspect(dir) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
        const file = path.join(dir,entry.name);
        if (entry.isDirectory()) inspect(file);
        if (!entry.isFile() || file.endsWith('.png')) continue;
        const bytes = fs.readFileSync(file);
        for (const marker of ['.fixture','?jwt=','jitsi-openid/callback','code=demo']) {
            if (bytes.includes(marker) || bytes.includes(Buffer.from(marker,'utf16le'))) {
                throw Error('Unexpected authentication residue');
            }
        }
    }
}
inspect(process.argv[2]);
console.log('AUTH_PROFILE_OK');
JS
