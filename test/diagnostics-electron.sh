#!/bin/sh
# Linux, from repo root. Only the disposable profile and evidence are writable.
set -eu
electron=${1:-node_modules/electron/dist/electron}
test -x "$electron"
mkdir -p out
profile=$(mktemp -d "$PWD/out/diagnostics-XXXXXXXX")
output=${JITSI_PLUS_UI_SHOTS:-"$profile"}
mkdir -p "$output"
env -i PATH=/usr/bin:/bin LANG=C.UTF-8 HOME="$profile" JITSI_PLUS_UI_SHOTS="$(realpath "$output")" \
    timeout 40s bwrap --unshare-net --unshare-user --unshare-pid --ro-bind / / \
    --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /sys --proc /proc \
    --bind "$profile" "$profile" --bind "$output" "$(realpath "$output")" -- \
    "$electron" --headless --ozone-platform=headless --disable-gpu --alsa-output-device=null \
    --use-fake-device-for-media-stream --user-data-dir="$profile" test/diagnostics-electron.cjs
