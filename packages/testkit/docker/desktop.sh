#!/bin/sh
# Start a private X11 desktop inside the container: Xvfb on :99, openbox, a D-Bus session, the AT-SPI bus, the notes
# app (it writes what its entry holds to /tmp/notes.txt.live) and an xterm whose input goes to /tmp/xterm-input.txt.
set -e
echo "inherited DISPLAY=[${DISPLAY:-}] DBUS=[${DBUS_SESSION_BUS_ADDRESS:-}]"
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
export DISPLAY=:99
for i in $(seq 1 50); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
eval "$(dbus-launch --sh-syntax)"
export DBUS_SESSION_BUS_ADDRESS
export GTK_MODULES=gail:atk-bridge NO_AT_BRIDGE=0
/usr/libexec/at-spi-bus-launcher --launch-immediately >/tmp/atspi.log 2>&1 &
openbox >/tmp/wm.log 2>&1 &
sleep 1
/usr/bin/python3 "${LAB_DIR:-$(dirname "$0")}/notes-app.py" /tmp/notes.txt >/tmp/app.log 2>&1 &
xterm -T 'Forge Lab Term' -e sh -c 'cat > /tmp/xterm-input.txt' >/tmp/xterm.log 2>&1 &
sleep 2
echo "desktop ready on $DISPLAY"
