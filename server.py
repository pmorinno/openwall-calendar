#!/usr/bin/env python3
"""
OpenWall Calendar - tiny local server.

Serves the calendar web page and fetches your calendar feeds (Google, iCloud,
Outlook, any iCal/ICS link) on the page's behalf. When connected to Google
(see README), it also reads and adds Google Calendar events directly. Uses only the Python
standard library, so it runs straight off a USB drive with nothing to install.

    python3 server.py            # then open http://localhost:8787

Settings live in config.json (copy config.example.json to start).
"""

import hashlib
import json
import os
import ssl
import sys
import threading
import time
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import datetime
import re

from google_calendar import GoogleCalendar, GoogleError, NeedsSignIn, TasksOff, build_event

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ROOT, "web")
CACHE_DIR = os.path.join(ROOT, "cache")
CONFIG_PATH = os.path.join(ROOT, "config.json")
EXAMPLE_CONFIG_PATH = os.path.join(ROOT, "config.example.json")

# Don't hit the calendar providers more often than this, however many screens
# or reloads ask.
MIN_FETCH_SECONDS = 120
GOOGLE_FETCH_SECONDS = 60  # Google API: changes made on phones show up within about 2 minutes

_lock = threading.Lock()
_memory_cache = {}  # key -> (fetched_at, text)


class ConfigError(Exception):
    pass


def load_config():
    path = CONFIG_PATH if os.path.exists(CONFIG_PATH) else EXAMPLE_CONFIG_PATH
    with open(path, "r", encoding="utf-8") as f:
        try:
            cfg = json.load(f)
        except json.JSONDecodeError as exc:
            raise ConfigError(
                "%s has a typo on line %d (column %d): %s. Check for a missing comma, "
                "quote or bracket near there." % (os.path.basename(path), exc.lineno, exc.colno, exc.msg))
    cfg["_source"] = os.path.basename(path)
    return cfg


def _ssl_context():
    ctx = ssl.create_default_context()
    try:  # python.org builds on macOS may lack root certificates
        import certifi  # type: ignore

        ctx.load_verify_locations(certifi.where())
    except Exception:
        pass
    return ctx


def _http_get(url, timeout=20):
    if url.startswith("webcal://"):
        url = "https://" + url[len("webcal://"):]
    req = urllib.request.Request(url, headers={"User-Agent": "OpenWallCalendar/1.0"})
    with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _cache_file(key):
    return os.path.join(CACHE_DIR, hashlib.sha256(key.encode()).hexdigest()[:24] + ".cache")


def fetch_cached(key, loader, max_age=MIN_FETCH_SECONDS):
    """Return (text, status) using memory cache, then network, then disk cache."""
    now = time.time()
    with _lock:
        hit = _memory_cache.get(key)
    if hit and now - hit[0] < max_age:
        return hit[1], "ok"
    try:
        text = loader()
        with _lock:
            _memory_cache[key] = (now, text)
        try:
            os.makedirs(CACHE_DIR, exist_ok=True)
            with open(_cache_file(key), "w", encoding="utf-8") as f:
                f.write(text)
        except OSError:
            pass  # read-only drive: memory cache still works
        return text, "ok"
    except Exception as exc:  # offline or feed down: fall back to last good copy
        if hit:
            return hit[1], "stale: " + str(exc)
        try:
            with open(_cache_file(key), "r", encoding="utf-8") as f:
                return f.read(), "stale: " + str(exc)
        except OSError:
            return None, "error: " + str(exc)


_google_cache = {}  # calendar id -> (fetched_at, day_from, day_to, events)


def forget_google(cal_id=None):
    with _lock:
        if cal_id is None:
            _google_cache.clear()
        else:
            _google_cache.pop(cal_id, None)


def last_google_copy(cal):
    try:
        with open(_cache_file("gapi:" + cal["googleCalendarId"]), "r", encoding="utf-8") as f:
            return json.load(f)["events"]
    except (OSError, ValueError, KeyError):
        return None


def load_google(cfg, cal, day_from, day_to):
    """Events straight from the Google Calendar API, so changes show up within minutes.

    One cache entry (in memory and on disk) per calendar, so it never grows."""
    cal_id = cal["googleCalendarId"]
    now = time.time()
    with _lock:
        hit = _google_cache.get(cal_id)
    if hit and now - hit[0] < GOOGLE_FETCH_SECONDS and hit[1] <= day_from and hit[2] >= day_to:
        return hit[3], "ok"
    try:
        events = GOOGLE.list_events(cfg, cal_id, day_from + "T00:00:00Z", day_to + "T00:00:00Z")
    except NeedsSignIn:
        raise
    except Exception as exc:  # offline or Google hiccup: keep showing the last copy
        old = hit[3] if hit else last_google_copy(cal)
        if old is not None:
            return old, "stale: offline (%s)" % exc
        return None, "error: " + str(exc)
    with _lock:
        _google_cache[cal_id] = (now, day_from, day_to, events)
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        with open(_cache_file("gapi:" + cal_id), "w", encoding="utf-8") as f:
            json.dump({"from": day_from, "to": day_to, "events": events}, f)
    except OSError:
        pass
    return events, "ok"


def load_calendar(cal, cfg=None):
    if cal.get("file"):
        path = cal["file"]
        if not os.path.isabs(path):
            path = os.path.join(ROOT, path)
        with open(path, "r", encoding="utf-8") as f:
            return f.read(), "ok"
    url = (cal.get("url") or "").strip()
    if not url or "PASTE" in url.upper():
        return None, "error: no url set"
    # iCal links change slowly (Google's lag hours), so fetch them at most every refreshMinutes.
    minutes = ((cfg or {}).get("display") or {}).get("refreshMinutes") or 10
    try:
        max_age = max(MIN_FETCH_SECONDS, float(minutes) * 60 - 30)
    except (TypeError, ValueError):
        max_age = 570
    return fetch_cached("ics:" + url, lambda: _http_get(url), max_age)


def load_weather(cfg):
    w = cfg.get("weather") or {}
    if not w.get("enabled") or w.get("latitude") is None or w.get("longitude") is None:
        return None
    us = w.get("units", "fahrenheit") == "fahrenheit"
    params = urllib.parse.urlencode({
        "latitude": w["latitude"],
        "longitude": w["longitude"],
        "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,"
                   "wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index",
        "hourly": "temperature_2m,weather_code,precipitation_probability,is_day",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,"
                 "precipitation_sum,sunrise,sunset,uv_index_max,wind_speed_10m_max",
        "temperature_unit": "fahrenheit" if us else "celsius",
        "wind_speed_unit": "mph" if us else "kmh",
        "precipitation_unit": "inch" if us else "mm",
        "timezone": "auto",
        "forecast_days": 10,
    })
    url = "https://api.open-meteo.com/v1/forecast?" + params
    text, status = fetch_cached("weather:" + url, lambda: _http_get(url))
    if text is None:
        return {"status": status}
    data = json.loads(text)
    data["status"] = status
    data["alerts"] = load_alerts(w)
    return data


def _nws_get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "OpenWallCalendar/1.0", "Accept": "application/geo+json"})
    with urllib.request.urlopen(req, timeout=20, context=_ssl_context()) as resp:
        return resp.read().decode("utf-8", errors="replace")


def load_alerts(w):
    """Active US National Weather Service alerts for the weather location ([] elsewhere or on any error)."""
    if w.get("alerts") is False:
        return []
    url = "https://api.weather.gov/alerts/active?" + urllib.parse.urlencode(
        {"point": "%.4f,%.4f" % (float(w["latitude"]), float(w["longitude"]))})
    try:
        text, _status = fetch_cached("alerts:" + url, lambda: _nws_get(url))
        features = json.loads(text).get("features", []) if text else []
    except (ValueError, TypeError):
        return []
    out, seen = [], set()
    for f in features:
        p = f.get("properties") or {}
        if p.get("status") != "Actual" or not p.get("event") or p["event"] in seen:
            continue
        seen.add(p["event"])  # updates of the same alert come as separate entries
        out.append({k: (p.get(k) or "")[:3000] for k in
                    ("event", "headline", "severity", "onset", "ends", "expires", "description", "instruction")})
    order = {"Extreme": 0, "Severe": 1, "Moderate": 2, "Minor": 3}
    out.sort(key=lambda a: order.get(a["severity"], 4))
    return out[:6]


GOOGLE = GoogleCalendar(ROOT, _ssl_context)


# ---------- Google Tasks ----------
# Who finished a task is written as the last line of the task's notes, so it
# shows on phones too and survives restarts:  "✓ Done by Sam"
DONE_LINE = re.compile(r"^\u2713 Done by (.+)$")
TASK_ID = re.compile(r"^[A-Za-z0-9_\-]{1,200}$")
EVENT_ID = re.compile(r"^[A-Za-z0-9_\-]{1,1024}$")
TASKS_FETCH_SECONDS = 60
_tasks_state = {"at": 0, "data": None, "list_ids": {}}


def split_notes(notes):
    done_by, kept = None, []
    for line in (notes or "").split("\n"):
        m = DONE_LINE.match(line.strip())
        if m:
            done_by = m.group(1).strip()
        else:
            kept.append(line)
    return "\n".join(kept).rstrip(), done_by


def simple_task(t):
    notes, done_by = split_notes(t.get("notes"))
    done = t.get("status") == "completed"
    return {
        "id": t["id"],
        "title": t.get("title", "").strip(),
        "notes": notes,
        "due": (t.get("due") or "")[:10] or None,  # Google keeps only the date
        "done": done,
        "completed": t.get("completed") if done else None,
        "doneBy": done_by if done else None,
    }


def task_list_id(cfg):
    name = (cfg.get("tasks") or {}).get("list") or "@default"
    ids = _tasks_state["list_ids"]
    if name not in ids:
        ids[name] = GOOGLE.find_task_list(cfg, name)
    return ids[name]


def load_tasks(cfg, force=False):
    tcfg = cfg.get("tasks")
    if not tcfg:
        return {"enabled": False}
    base = {"enabled": True, "list": tcfg.get("list") or "My Tasks"}
    g = GOOGLE.status(cfg)
    if not g["signedIn"]:
        return dict(base, needs="Connect Google to show tasks")
    if not g["tasks"]:
        return dict(base, needs="Reconnect Google and allow Tasks to show tasks here")
    now = time.time()
    with _lock:
        cached = _tasks_state["data"]
        fresh = cached is not None and now - _tasks_state["at"] < TASKS_FETCH_SECONDS
    if fresh and not force:
        return dict(base, tasks=cached, status="ok")
    since = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    try:
        tasks = [simple_task(t) for t in GOOGLE.list_tasks(cfg, task_list_id(cfg), since)]
    except TasksOff as exc:
        return dict(base, needs=str(exc))
    except NeedsSignIn as exc:
        return dict(base, needs=str(exc))
    except GoogleError as exc:  # Google answered with a problem we can explain (e.g. no such list)
        if cached is not None:
            return dict(base, tasks=cached, status="stale: %s" % exc)
        return dict(base, needs=str(exc))
    except Exception as exc:  # offline: keep showing what we had
        if cached is not None:
            return dict(base, tasks=cached, status="stale: offline (%s)" % exc)
        return dict(base, needs="Can't reach Google Tasks right now")
    with _lock:
        _tasks_state["data"], _tasks_state["at"] = tasks, now
    return dict(base, tasks=tasks, status="ok")


def forget_tasks():
    with _lock:
        _tasks_state["at"] = 0


def _valid_day(value):
    import re
    return bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", value or ""))


def _page(title, message, link="/", link_text="Back to the calendar"):
    import html
    return ("<!DOCTYPE html><html><head><meta charset='utf-8'><title>%s</title>"
            "<style>body{font:22px system-ui,sans-serif;background:#0e1116;color:#eef1f5;padding:3rem;max-width:44rem}"
            "a{color:#5b9cff}</style></head><body><h1>%s</h1><p>%s</p><p><a href='%s'>%s</a></p></body></html>"
            % (html.escape(title), html.escape(title), html.escape(message), link, html.escape(link_text)))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB_DIR, **kwargs)

    def log_message(self, fmt, *args):
        if "/api/" in (self.path or "") or args[1:2] != ("200",):
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/"):
            try:
                load_config()
            except ConfigError as exc:
                sys.stderr.write(str(exc) + "\n")
                return self._json({"configError": str(exc)}, 500)
        if path == "/api/config":
            cfg = load_config()
            # Never send feed URLs to the page: they are private links.
            safe = {k: v for k, v in cfg.items() if k not in ("calendars", "weather")}
            safe.pop("google", None)
            safe["calendars"] = [
                {"name": c.get("name", "Calendar"), "color": c.get("color", "#4f8cff"),
                 "writable": bool(c.get("googleCalendarId"))}
                for c in cfg.get("calendars", [])
            ]
            safe["weatherEnabled"] = bool((cfg.get("weather") or {}).get("enabled"))
            safe["google"] = GOOGLE.status(cfg)
            safe.pop("tasks", None)
            safe["tasksEnabled"] = bool(cfg.get("tasks"))
            safe["people"] = [{"name": str(p.get("name", ""))[:40], "color": p.get("color", "#5b9cff")}
                              for p in cfg.get("people", []) if p.get("name")]
            return self._json(safe)
        if path == "/api/calendars":
            cfg = load_config()
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            day_from, day_to = query.get("from", [""])[0], query.get("to", [""])[0]
            google_ok = GOOGLE.status(cfg)["signedIn"]
            out = []
            for cal in cfg.get("calendars", []):
                text, events, status = None, None, None
                # One source per calendar: Google's API when connected, else its iCal link.
                if cal.get("googleCalendarId") and google_ok and _valid_day(day_from) and _valid_day(day_to):
                    try:
                        events, status = load_google(cfg, cal, day_from, day_to)
                    except Exception as exc:
                        events, status = None, "error: " + str(exc)
                if events is None:
                    if cal.get("url") or cal.get("file"):
                        try:
                            text, status = load_calendar(cal, cfg)
                        except Exception as exc:
                            text, status = None, "error: " + str(exc)
                    elif cal.get("googleCalendarId") and last_google_copy(cal) is not None:
                        events, status = last_google_copy(cal), "stale: reconnect Google to update"
                    elif status is None:
                        status = "error: connect Google to show this calendar"
                if status != "ok":
                    sys.stderr.write("Calendar %r: %s\n" % (cal.get("name"), status))
                out.append({
                    "name": cal.get("name", "Calendar"),
                    "color": cal.get("color", "#4f8cff"),
                    "status": status,
                    "ics": text,
                    "events": events,
                })
            return self._json({"calendars": out, "fetchedAt": time.time(), "google": GOOGLE.status(cfg)})
        if path == "/api/tasks":
            return self._json(load_tasks(load_config()))
        if path == "/api/weather":
            try:
                return self._json(load_weather(load_config()) or {"status": "disabled"})
            except Exception as exc:
                return self._json({"status": "error: " + str(exc)})
        if path == "/auth/google/start":
            try:
                url = GOOGLE.start(load_config(), self._redirect_uri())
            except Exception as exc:
                return self._html(400, _page("Google isn't set up yet", str(exc)))
            self.send_response(302)
            self.send_header("Location", url)
            self.end_headers()
            return None
        if path == "/":
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if "error" in query:
                return self._html(400, _page("Google sign-in cancelled",
                                             "Google said: %s. Nothing was changed." % query["error"][0]))
            if "code" in query and "state" in query:
                try:
                    GOOGLE.finish(load_config(), query["code"][0], query["state"][0])
                    forget_google()
                except Exception as exc:
                    return self._html(400, _page("Couldn't connect Google", str(exc),
                                                 "/auth/google/start", "Try again"))
                self.send_response(302)
                self.send_header("Location", "/?connected=1")
                self.end_headers()
                return None
        return super().do_GET()

    # ---------- writing ----------
    def _redirect_uri(self):
        # Google only allows loopback redirects for desktop apps, so sign-in must
        # happen in a browser on this same computer.
        return "http://127.0.0.1:%d" % self.server.server_address[1]

    def _html(self, code, body):
        data = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _request_is_ours(self):
        """Block other websites (or other devices) from adding events behind your back."""
        port = self.server.server_address[1]
        host = (self.headers.get("Host") or "").lower()
        bound = self.server.server_address[0]
        local = {"127.0.0.1:%d" % port, "localhost:%d" % port, "[::1]:%d" % port}
        if bound != "0.0.0.0" and host not in local:
            return False
        origin = self.headers.get("Origin")
        if origin is not None and origin.lower() != "http://" + host:
            return False
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return False
        return True

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 20000:
            raise ValueError("Bad request size")
        data = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Bad request")
        return data

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path not in ("/api/events", "/api/events/update", "/api/events/delete", "/api/tasks", "/api/tasks/done"):
            return self._json({"error": "Not found"}, 404)
        if not self._request_is_ours():
            return self._json({"error": "Request refused"}, 403)
        if path.startswith("/api/tasks"):
            return self._post_task(path)
        if path == "/api/events/delete":
            return self._delete_event()
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 20000:
                raise ValueError("Bad request size")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            cfg = load_config()
            cals = cfg.get("calendars", [])
            idx = payload.get("calendar")
            if not isinstance(idx, int) or not (0 <= idx < len(cals)) or not cals[idx].get("googleCalendarId"):
                raise ValueError("Pick a calendar to add the event to.")
            body = build_event(payload)
            editing = path == "/api/events/update"
            if editing and not (isinstance(payload.get("id"), str) and EVENT_ID.match(payload["id"])):
                raise ValueError("Unknown event.")
        except (ValueError, ConfigError) as exc:
            return self._json({"error": str(exc)}, 400)
        try:
            cal_id = cals[idx]["googleCalendarId"]
            if editing:
                GOOGLE.update_event(cfg, cal_id, payload["id"], body)
                forget_google(cal_id)
                sys.stderr.write("Changed an event on %s\n" % cals[idx].get("name"))
                return self._json({"ok": True})
            created = GOOGLE.insert_event(cfg, cal_id, body)
        except NeedsSignIn as exc:
            return self._json({"error": str(exc), "needsSignIn": True}, 401)
        except (GoogleError, OSError) as exc:
            return self._json({"error": "Couldn't save to Google: %s" % exc}, 502)
        forget_google(cal_id)
        sys.stderr.write("Added event %r to %s\n" % (body.get("summary"), cals[idx].get("name")))
        return self._json({"ok": True, "id": created.get("id"), "link": created.get("htmlLink")})

    def _delete_event(self):
        try:
            payload = self._read_json()
            cfg = load_config()
            cals = cfg.get("calendars", [])
            idx, event_id = payload.get("calendar"), payload.get("id")
            if not isinstance(idx, int) or not (0 <= idx < len(cals)) or not cals[idx].get("googleCalendarId"):
                raise ValueError("That event's calendar can't be changed from the wall.")
            if not isinstance(event_id, str) or not EVENT_ID.match(event_id):
                raise ValueError("Unknown event.")
        except (ValueError, ConfigError) as exc:
            return self._json({"error": str(exc)}, 400)
        cal_id = cals[idx]["googleCalendarId"]
        try:
            GOOGLE.delete_event(cfg, cal_id, event_id)
        except NeedsSignIn as exc:
            return self._json({"error": str(exc), "needsSignIn": True}, 401)
        except (GoogleError, OSError) as exc:
            return self._json({"error": "Couldn't delete it in Google: %s" % exc}, 502)
        forget_google(cal_id)
        sys.stderr.write("Deleted an event from %s\n" % cals[idx].get("name"))
        return self._json({"ok": True})

    def _post_task(self, path):
        try:
            payload = self._read_json()
            cfg = load_config()
            if not cfg.get("tasks"):
                raise ValueError("Tasks aren't turned on in config.json.")
            people = [p.get("name") for p in cfg.get("people", []) if p.get("name")]
            if path == "/api/tasks":
                title = str(payload.get("title") or "").strip()
                if not title:
                    raise ValueError("Please give the task a name.")
                body = {"title": title[:300]}
                due = payload.get("due")
                if due:
                    if not _valid_day(due):
                        raise ValueError("Please pick a day.")
                    body["due"] = due + "T00:00:00.000Z"
            else:
                task_id = str(payload.get("id") or "")
                if not TASK_ID.match(task_id):
                    raise ValueError("Unknown task.")
                person = payload.get("person")
                undo = bool(payload.get("undo"))
                if not undo and people and person not in people:
                    raise ValueError("Pick who did it.")
        except (ValueError, ConfigError) as exc:
            return self._json({"error": str(exc)}, 400)
        try:
            list_id = task_list_id(cfg)
            if path == "/api/tasks":
                created = GOOGLE.insert_task(cfg, list_id, body)
                result = simple_task(created)
            else:
                current = GOOGLE.get_task(cfg, list_id, task_id)
                notes, _ = split_notes(current.get("notes"))  # keep their notes, drop the old marker
                if undo:
                    change = {"status": "needsAction", "completed": None, "notes": notes}
                else:
                    marker = "\u2713 Done by %s" % person if person else ""
                    change = {"status": "completed",
                              "notes": (notes + "\n" + marker).strip("\n") if marker else notes}
                result = simple_task(GOOGLE.patch_task(cfg, list_id, task_id, change))
        except NeedsSignIn as exc:
            return self._json({"error": str(exc), "needsSignIn": True}, 401)
        except (GoogleError, OSError) as exc:
            return self._json({"error": "Couldn't update Google Tasks: %s" % exc}, 502)
        forget_tasks()
        return self._json({"ok": True, "task": result})


def main():
    try:
        cfg = load_config()
    except ConfigError as exc:
        print(exc, flush=True)
        sys.exit(1)
    host = cfg.get("host", "127.0.0.1")
    port = int(os.environ.get("CALENDAR_PORT", cfg.get("port", 8787)))
    server = ThreadingHTTPServer((host, port), Handler)
    print("OpenWall Calendar running at http://%s:%d  (settings: %s)" % (
        "localhost" if host in ("127.0.0.1", "0.0.0.0") else host, port, cfg["_source"]))
    print("Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
