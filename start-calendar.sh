#!/bin/bash
# Linux / Raspberry Pi: starts the server and opens the calendar full screen.
# Run with:  bash start-calendar.sh
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CALENDAR_PORT:-8787}"
URL="http://127.0.0.1:$PORT"

python3 "$DIR/server.py" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 60); do
  python3 -c "import urllib.request; urllib.request.urlopen('$URL', timeout=1)" 2>/dev/null && break
  sleep 1
done

# Keep the screen from blanking (X11; harmless elsewhere).
xset s off -dpms s noblank 2>/dev/null

BROWSER="$(command -v chromium-browser || command -v chromium || command -v google-chrome || command -v firefox)"
if [ -z "$BROWSER" ]; then
  echo "No browser found. Open $URL yourself."; wait $SERVER; exit
fi
case "$BROWSER" in
  *firefox*) "$BROWSER" --kiosk "$URL" ;;
  *) "$BROWSER" --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
       --incognito --check-for-update-interval=31536000 "$URL" ;;
esac
