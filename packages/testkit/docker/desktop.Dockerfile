# A small X11 desktop for `pnpm computer-use`: Xvfb, a window manager, D-Bus, the AT-SPI bus, a GTK app, xterm and
# Chromium. Node, DSH and pnpm are mounted read-only from the host; nothing of the host's display or home is.
FROM python:3.12-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    xvfb openbox xterm x11-utils xauth dbus dbus-x11 at-spi2-core libxi6 libxkbcommon0 libx11-6 libxext6 libxtst6 \
    python3-gi gir1.2-gtk-3.0 libgtk-3-0 chromium fonts-dejavu-core ca-certificates git procps \
    && rm -rf /var/lib/apt/lists/*
# D-Bus refuses to start for a uid without a passwd entry ("Memory allocation failure in message bus").
RUN useradd -u 1000 -m lab
