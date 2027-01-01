#!/bin/sh
# Private loopback, home, devices and audio server. Never use the desktop.
set -eu
mkdir -p out
d=$(mktemp -d "$PWD/out/pw-XXXXXXXX")
echo "$d"
unset DISPLAY WAYLAND_DISPLAY XAUTHORITY PIPEWIRE_CONFIG_DIR PIPEWIRE_CONFIG_NAME
export PLUS_PW_FIXTURE=private PLUS_SDK_TEST=isolated XDG_SESSION_TYPE=x11 EVERMEET_UI_SHOTS="$d"
export HOME="$d" TMPDIR="$d" XDG_RUNTIME_DIR="$d" XDG_CONFIG_HOME="$d" XDG_STATE_HOME="$d" PIPEWIRE_RUNTIME_DIR="$d" PIPEWIRE_REMOTE=pipewire-0 PULSE_SERVER="unix:$d/pulse/native" DBUS_SESSION_BUS_ADDRESS="unix:path=$d/bus" DBUS_SYSTEM_BUS_ADDRESS="unix:path=$d/system"
exec unshare --user --map-current-user --net --keep-caps sh -ec '
ip link set lo up
ip link add stats0 type veth peer name stats1
ip link set stats0 up
ip link set stats1 up
ip address add 192.0.2.1/24 dev stats0
ip route add default dev stats0
exec "$@"' isolated setpriv --inh-caps=-all --ambient-caps=-all --bounding-set=-all bwrap --unshare-user --ro-bind / / --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /sys --proc /proc --bind "$HOME" "$HOME" -- sh -ec 'ulimit -c 0; exec "$@"' isolated node test/pw-graph.cjs
