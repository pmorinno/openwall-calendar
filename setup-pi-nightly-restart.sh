#!/bin/bash
# Raspberry Pi: restart the whole Pi once a night, so the calendar always runs fresh.
#
#   sudo bash setup-pi-nightly-restart.sh           # restart every night at 3:30am
#   sudo bash setup-pi-nightly-restart.sh 04:15     # pick another time (24-hour clock)
#   sudo bash setup-pi-nightly-restart.sh off       # stop the nightly restart
#
# The calendar comes back on its own afterwards if you set up auto-start (see README).

CRON_FILE="${CRON_FILE:-/etc/cron.d/openwall-calendar-restart}"
TIME="${1:-03:30}"

if [ "$TIME" = "off" ]; then
  rm -f "$CRON_FILE" && echo "Nightly restart turned off."
  exit 0
fi

if ! [[ "$TIME" =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]]; then
  echo "Please give a time like 03:30 (24-hour clock), or 'off'."
  exit 1
fi
HOUR=$((10#${BASH_REMATCH[1]}))
MINUTE=$((10#${BASH_REMATCH[2]}))

if [ -z "$CRON_FILE_TEST" ] && [ "$(id -u)" -ne 0 ]; then
  echo "Run this with sudo:  sudo bash $0 $*"
  exit 1
fi

if [ -z "$CRON_FILE_TEST" ] && ! command -v cron >/dev/null && ! [ -x /usr/sbin/cron ]; then
  echo "Installing the scheduler (cron)..."
  apt-get install -y cron || { echo "Couldn't install cron."; exit 1; }
fi

cat > "$CRON_FILE" <<EOF
# OpenWall Calendar: restart the Pi every night (made by setup-pi-nightly-restart.sh)
$MINUTE $HOUR * * * root /sbin/shutdown -r now
EOF
chmod 644 "$CRON_FILE"

printf 'Done. The Pi will restart every night at %02d:%02d.\n' "$HOUR" "$MINUTE"
echo "To change the time, run this again with a new time. To stop it: sudo bash $0 off"
