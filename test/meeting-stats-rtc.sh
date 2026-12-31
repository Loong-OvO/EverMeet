#!/bin/sh
# Run from the project root. Both ends of this disposable link stay in
# the same private namespace. Chromium needs a local route to gather ICE.
set -eu
test -x node_modules/electron/dist/electron || { echo 'Install the locked Electron locally first' >&2; exit 1; }
mkdir -p out
profile=$(mktemp -d "$PWD/out/stats-rtc-XXXXXXXX")
printf 'Profile %s\n' "$profile"
env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS -u XDG_RUNTIME_DIR HOME="$profile" JITSI_PLUS_STATS_ISOLATED=1 \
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
    --bind "$profile" "$profile" -- \
timeout 24s node_modules/.bin/electron --headless --ozone-platform=headless --disable-gpu --alsa-output-device=null \
    --use-fake-device-for-media-stream --user-data-dir="$profile" test/meeting-stats-rtc.cjs
