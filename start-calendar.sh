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

# Optional "language" in config.json (e.g. "en-US") sets date formats; otherwise the system language is used.
LANG_OPT="$(python3 -c "
import json,re,sys
for f in ('config.json','config.example.json'):
    try: l=(json.load(open(sys.argv[1]+'/'+f)).get('display') or {}).get('language','')
    except Exception: continue
    print(l if re.fullmatch(r'[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*',l or '') else ''); break
" "$DIR" 2>/dev/null)"

# Chromium on Linux takes date formats from LANG, so set it for the browser too (en-US -> en_US.UTF-8).
if [ -n "$LANG_OPT" ]; then export LANG="${LANG_OPT//-/_}.UTF-8" LANGUAGE="${LANG_OPT//-/_}"; fi

BROWSER="$(command -v chromium-browser || command -v chromium || command -v google-chrome || command -v firefox)"
if [ -z "$BROWSER" ]; then
  echo "No browser found. Open $URL yourself."; wait $SERVER; exit
fi
case "$BROWSER" in
  *firefox*) "$BROWSER" --kiosk "$URL" ;;
  # --password-store=basic: no "unlock keyring" popup on auto-login. No pinch-zoom or swipe-to-go-back on the touch screen.
  *) "$BROWSER" --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
       --incognito --check-for-update-interval=31536000 --password-store=basic --ozone-platform-hint=auto \
       --disable-pinch --overscroll-history-navigation=0 --disable-features=Translate \
       ${LANG_OPT:+--lang="$LANG_OPT"} "$URL" ;;
esac
