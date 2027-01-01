#!/bin/sh
# Optional Linux desktop fixture. One foreground session, private home, bus,
# virtual compositor and network namespace. Never fall back to a real display.
set -eu
cd "$(dirname "$0")/.."
export PLUS_NOTICE_TEST= PLUS_MOTION=
case "${1:-}" in
    --notices) export PLUS_BARS_RTC= PLUS_NOTICE_TEST=1 ;;
    --notices-reduced) export PLUS_BARS_RTC= PLUS_NOTICE_TEST=1 PLUS_MOTION=--force-prefers-reduced-motion ;;
    --rtc) export PLUS_BARS_RTC=--bars-rtc ;;
    --sdk) export PLUS_BARS_RTC=sdk PLUS_SDK_TEST=isolated ;;
    --reconnect) export PLUS_BARS_RTC=reconnect PLUS_SDK_TEST=isolated ;;
    --selection) export PLUS_BARS_RTC=selection PLUS_SDK_TEST=isolated ;;
    '') export PLUS_BARS_RTC= ;;
    *) exit 2 ;;
esac
mkdir -p out
root=${EVERMEET_UI_SHOTS:-"$PWD/out"}
mkdir -p "$root"
EVERMEET_UI_SHOTS=$(mktemp -d "$root/run-XXXXXX")
export EVERMEET_UI_SHOTS
echo "$EVERMEET_UI_SHOTS"
unset DISPLAY WAYLAND_DISPLAY XAUTHORITY DBUS_SESSION_BUS_ADDRESS SESSION_MANAGER DBUS_STARTER_ADDRESS
unset KDE_FULL_SESSION XDG_CURRENT_DESKTOP KDE_SESSION_VERSION DESKTOP_SESSION
HOME=$(mktemp -d "$PWD/out/desktop-XXXXXX")
export HOME XDG_RUNTIME_DIR="$HOME/run" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache"
export XDG_DATA_HOME="$HOME/data" XDG_STATE_HOME="$HOME/state" LIBGL_ALWAYS_SOFTWARE=1
export PIPEWIRE_RUNTIME_DIR="$XDG_RUNTIME_DIR" PULSE_SERVER="unix:$XDG_RUNTIME_DIR/pulse/native"
export DBUS_SYSTEM_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/system"
mkdir -m 700 "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME"
c++ -fPIC -O1 -o "$HOME/pointer" test/virtual-input.cpp -I/usr/include/KWayland $(pkg-config --cflags --libs Qt6Core wayland-client) -lKWaylandClient
cat >"$HOME/session" <<'SESSION'
#!/bin/sh
set -eu
test "$DISPLAY" = :173
test "$WAYLAND_DISPLAY" = wayland-0
export PLUS_VIRTUAL_X11=yes
ulimit -c 0
if test "$PLUS_BARS_RTC" = sdk; then
    set -- . --offline-sdk --step=bar
elif test "$PLUS_BARS_RTC" = selection || test "$PLUS_BARS_RTC" = reconnect; then
    set -- . --offline-sdk --step="$PLUS_BARS_RTC"
elif test "$PLUS_NOTICE_TEST" = 1; then
    export NOTICE_SHOTS="$EVERMEET_UI_SHOTS"
    set -- test/notify/window.cjs ${PLUS_MOTION:-}
else
    set -- . --offline-ui --bars $PLUS_BARS_RTC
fi
exec node_modules/electron/dist/electron --ozone-platform=x11 --disable-gpu --alsa-output-device=null \
    --user-data-dir="$HOME/profile" --use-fake-device-for-media-stream --disable-background-networking "$@"
SESSION
chmod 700 "$HOME/session"
exec unshare --user --map-current-user --net --keep-caps -- sh -ec '
    ip link set lo up
    if test -n "$PLUS_BARS_RTC"; then
        # Both ends stay in this private namespace. No host interfaces.
        ip link add stats0 type veth peer name stats1
        ip link set stats0 up
        ip link set stats1 up
        ip address add 192.0.2.1/24 dev stats0
        ip route add default dev stats0
    fi
    exec setpriv --inh-caps=-all --ambient-caps=-all dbus-run-session -- python3 -
' <<'PY'
import os
import socket

# Linux abstract X sockets are confined to the new network namespace.
def listener(number):
    sock = socket.socket(socket.AF_UNIX)
    sock.bind('\0/tmp/.X11-unix/X' + str(number))
    sock.listen()
    sock.set_inheritable(True)
    return sock

main, init = listener(173), listener(174)
os.execvp('kwin_wayland', [
    'kwin_wayland', '--virtual', '--xwayland',
    '--xwayland-display', ':173', '--xwayland-fd', str(main.fileno()),
    '--xwayland-init-display', ':174', '--xwayland-initfd', str(init.fileno()),
    '--width', '1440', '--height', '1000', '--no-global-shortcuts',
    '--no-kactivities', '--no-lockscreen', '--exit-with-session', os.environ['HOME'] + '/session'
])
PY
