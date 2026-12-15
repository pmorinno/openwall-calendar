#!/bin/bash
# macOS: double-click to start the calendar full screen.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CALENDAR_PORT:-8787}"
URL="http://127.0.0.1:$PORT"
python3 "$DIR/server.py" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 60); do curl -s -m 1 "$URL" >/dev/null && break; sleep 0.5; done
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --kiosk --app="$URL" --user-data-dir="/tmp/openwall-calendar-chrome"
else
  open "$URL"   # press Ctrl+Cmd+F for full screen
fi
echo "Calendar running. Close this window (or press Ctrl+C) to stop it."
wait $SERVER
