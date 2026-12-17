#!/bin/bash
# Raspberry Pi: one-time setup so the calendar opens full screen by itself at power-on.
#
#   sudo bash setup-pi.sh           # also restarts the Pi every night at 3:30am
#   sudo bash setup-pi.sh 04:15     # pick another nightly restart time (24-hour clock)
#   sudo bash setup-pi.sh off       # no nightly restart
#
# It installs the Chromium browser and an emoji font (for the weather icons), turns off
# screen blanking, starts the calendar when the desktop starts, and sets the nightly restart.
# Safe to run again.

DIR="$(cd "$(dirname "$0")" && pwd)"
if [ "$(id -u)" -ne 0 ]; then
  echo "Run this with sudo:  sudo bash $0 $*"
  exit 1
fi
USER_NAME="${SUDO_USER:-}"
if [ -z "$USER_NAME" ] || [ "$USER_NAME" = "root" ]; then
  echo "Run it from your normal account with sudo (not as root), so it sets up that account."
  exit 1
fi
HOME_DIR="$(getent passwd "$USER_NAME" | cut -d: -f6)"
if [ -n "$1" ] && [ "$1" != "off" ] && ! [[ "$1" =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]]; then
  echo "Please give a time like 03:30 (24-hour clock), or 'off'."
  exit 1
fi

echo "1/4  Installing the Chromium browser and emoji font (a few minutes)..."
apt-get update -qq || echo "     (couldn't refresh the package list; trying anyway)"
if ! apt-get install -y chromium fonts-noto-color-emoji; then
  echo "     Couldn't install them. Check the Pi is online, then run this again."
  exit 1
fi

echo "2/4  Turning off screen blanking..."
if command -v raspi-config >/dev/null && raspi-config nonint do_blanking 1; then
  echo "     Done."
else
  echo "     Couldn't change it here: run 'sudo raspi-config', Display Options, Screen Blanking, No."
fi

echo "3/4  Starting the calendar when the desktop starts..."
AUTO_DIR="$HOME_DIR/.config/labwc"
AUTO="$AUTO_DIR/autostart"
install -d -o "$USER_NAME" -g "$USER_NAME" "$HOME_DIR/.config" "$AUTO_DIR"
touch "$AUTO"
grep -v "# openwall-calendar" "$AUTO" > "$AUTO.tmp" || true
# Waits up to a minute for the folder, in case it lives on a USB drive that mounts late.
printf '%s\n' "sh -c 'F=\"$DIR/start-calendar.sh\"; for i in \$(seq 60); do [ -f \"\$F\" ] && break; sleep 1; done; bash \"\$F\"' &  # openwall-calendar" >> "$AUTO.tmp"
mv "$AUTO.tmp" "$AUTO"
chown "$USER_NAME:$USER_NAME" "$AUTO"
echo "     Added to $AUTO"

echo "4/4  Nightly restart..."
bash "$DIR/setup-pi-nightly-restart.sh" "${1:-03:30}"

echo
echo "All set. Restart the Pi to start the calendar:  sudo reboot"
