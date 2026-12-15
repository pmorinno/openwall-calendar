"""
Google Calendar connection for OpenWall Calendar (Python standard library only).

Sign-in uses Google's "Desktop app" OAuth flow with a loopback redirect back
to this computer (http://127.0.0.1:<port>/) and PKCE. After you sign in once,
a refresh token is saved in google-token.json next to server.py, so the
calendar keeps working after restarts, and the folder can be moved to a
Raspberry Pi on a USB drive without signing in again.

google-token.json gives access to your calendar: keep it private. To
disconnect, delete it, or remove access at https://myaccount.google.com/permissions
"""

import base64
import hashlib
import json
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

# Overridable only so the flow can be tested against a fake Google server.
AUTH_URL = os.environ.get("OPENWALL_GOOGLE_AUTH_URL", "https://accounts.google.com/o/oauth2/v2/auth")
TOKEN_URL = os.environ.get("OPENWALL_GOOGLE_TOKEN_URL", "https://oauth2.googleapis.com/token")
API_URL = os.environ.get("OPENWALL_GOOGLE_API_URL", "https://www.googleapis.com/calendar/v3")

# Read and create events. Nothing else (no email, contacts or calendar settings).
SCOPE = "https://www.googleapis.com/auth/calendar.events"


class GoogleError(Exception):
    pass


class NeedsSignIn(GoogleError):
    pass


class GoogleCalendar:
    def __init__(self, root, ssl_context_factory):
        self.creds_path = os.path.join(root, "google-credentials.json")
        self.token_path = os.path.join(root, "google-token.json")
        self._ssl = ssl_context_factory
        self._lock = threading.Lock()
        self._access = None  # (token, expires_at)
        self._pending = {}  # state -> (code_verifier, redirect_uri, created)
        self.problem = None  # human-readable reason sign-in is needed again

    # ---------- setup state ----------
    def client(self, cfg):
        g = cfg.get("google") or {}
        if g.get("clientId") and g.get("clientSecret") and "PASTE" not in g["clientId"].upper():
            return g["clientId"], g["clientSecret"]
        if os.path.exists(self.creds_path):
            with open(self.creds_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            info = data.get("installed") or data.get("web") or data
            if info.get("client_id") and info.get("client_secret"):
                return info["client_id"], info["client_secret"]
        return None

    def _refresh_token(self):
        try:
            with open(self.token_path, "r", encoding="utf-8") as f:
                return json.load(f).get("refresh_token")
        except (OSError, ValueError):
            return None

    def status(self, cfg):
        try:
            configured = self.client(cfg) is not None
        except (OSError, ValueError):
            configured = False
        return {
            "configured": configured,
            "signedIn": configured and bool(self._refresh_token()) and self.problem is None,
            "problem": self.problem,
        }

    # ---------- sign-in ----------
    def start(self, cfg, redirect_uri):
        client = self.client(cfg)
        if not client:
            raise GoogleError("Google isn't set up yet: add google-credentials.json (see README).")
        verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        state = secrets.token_urlsafe(24)
        now = time.time()
        with self._lock:
            self._pending = {k: v for k, v in self._pending.items() if now - v[2] < 900}
            self._pending[state] = (verifier, redirect_uri, now)
        return AUTH_URL + "?" + urllib.parse.urlencode({
            "client_id": client[0],
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": SCOPE,
            "access_type": "offline",
            "prompt": "consent",  # always hand back a refresh token
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        })

    def finish(self, cfg, code, state):
        with self._lock:
            pending = self._pending.pop(state, None)
        if not pending:
            raise GoogleError("That sign-in link expired or didn't come from this calendar. Please try again.")
        verifier, redirect_uri, _ = pending
        client_id, client_secret = self.client(cfg)
        tok = self._post_form(TOKEN_URL, {
            "code": code,
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
            "code_verifier": verifier,
        })
        if not tok.get("refresh_token"):
            raise GoogleError("Google didn't return a long-lived token. Remove the app's access at "
                              "myaccount.google.com/permissions and sign in again.")
        if SCOPE not in tok.get("scope", SCOPE).split():
            raise GoogleError("Calendar permission wasn't granted. Sign in again and tick the calendar box.")
        with open(self.token_path, "w", encoding="utf-8") as f:
            json.dump({"refresh_token": tok["refresh_token"], "scope": tok.get("scope", SCOPE),
                       "saved_at": int(time.time())}, f)
        try:
            os.chmod(self.token_path, 0o600)
        except OSError:
            pass
        with self._lock:
            self._access = (tok["access_token"], time.time() + int(tok.get("expires_in", 3600)) - 60)
            self.problem = None

    # ---------- API ----------
    def access_token(self, cfg):
        with self._lock:
            if self._access and time.time() < self._access[1]:
                return self._access[0]
            refresh = self._refresh_token()
            client = self.client(cfg)
            if not client or not refresh:
                raise NeedsSignIn("Not connected to Google")
            try:
                tok = self._post_form(TOKEN_URL, {
                    "client_id": client[0],
                    "client_secret": client[1],
                    "refresh_token": refresh,
                    "grant_type": "refresh_token",
                })
            except GoogleError as exc:
                if "invalid_grant" in str(exc) or "invalid_client" in str(exc) or "unauthorized_client" in str(exc):
                    self.problem = "Google sign-in expired or was removed: reconnect Google"
                    raise NeedsSignIn(self.problem)
                raise
            self._access = (tok["access_token"], time.time() + int(tok.get("expires_in", 3600)) - 60)
            self.problem = None
            return self._access[0]

    def list_events(self, cfg, calendar_id, time_min, time_max):
        out, page = [], None
        for _ in range(20):
            params = {"timeMin": time_min, "timeMax": time_max, "singleEvents": "true",
                      "orderBy": "startTime", "maxResults": "2500"}
            if page:
                params["pageToken"] = page
            data = self._api("GET", "/calendars/%s/events?%s" % (
                urllib.parse.quote(calendar_id, safe=""), urllib.parse.urlencode(params)), cfg)
            for ev in data.get("items", []):
                simple = _simplify(ev)
                if simple:
                    out.append(simple)
            page = data.get("nextPageToken")
            if not page:
                break
        return out

    def insert_event(self, cfg, calendar_id, body):
        return self._api("POST", "/calendars/%s/events" % urllib.parse.quote(calendar_id, safe=""), cfg, body)

    def _api(self, method, path, cfg, body=None, retry=True):
        token = self.access_token(cfg)
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(API_URL + path, data=data, method=method, headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
            "User-Agent": "OpenWallCalendar/1.0",
        })
        try:
            with urllib.request.urlopen(req, timeout=20, context=self._ssl()) as resp:
                return json.loads(resp.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as exc:
            detail = _error_text(exc)
            if exc.code == 401 and retry:  # access token revoked early: refresh once
                with self._lock:
                    self._access = None
                return self._api(method, path, cfg, body, retry=False)
            if exc.code == 404:
                raise GoogleError("Google can't find that calendar. Check its googleCalendarId in config.json.")
            if exc.code == 403:
                raise GoogleError("Google refused (%s). You may only have view access to this calendar." % detail)
            raise GoogleError("Google error %d: %s" % (exc.code, detail))

    def _post_form(self, url, fields):
        req = urllib.request.Request(url, data=urllib.parse.urlencode(fields).encode(), method="POST",
                                     headers={"Content-Type": "application/x-www-form-urlencoded",
                                              "User-Agent": "OpenWallCalendar/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=20, context=self._ssl()) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise GoogleError(_error_text(exc))


def _error_text(exc):
    try:
        data = json.loads(exc.read().decode("utf-8"))
        err = data.get("error")
        if isinstance(err, dict):
            return err.get("message") or str(err)
        return "%s %s" % (err, data.get("error_description", ""))
    except Exception:
        return "HTTP %d" % exc.code


def _simplify(ev):
    if ev.get("status") == "cancelled":
        return None
    start, end = ev.get("start") or {}, ev.get("end") or {}
    if "date" in start:
        return {"title": ev.get("summary") or "(No title)", "location": ev.get("location", ""),
                "allDay": True, "start": start["date"], "end": end.get("date") or start["date"]}
    if "dateTime" in start:
        return {"title": ev.get("summary") or "(No title)", "location": ev.get("location", ""),
                "allDay": False, "start": start["dateTime"], "end": end.get("dateTime") or start["dateTime"]}
    return None


def build_event(payload):
    """Turn the Add Event form into a Google event body, validating as we go."""
    import datetime
    import re

    title = str(payload.get("title") or "").strip()
    if not title:
        raise ValueError("Please give the event a name.")
    if len(title) > 300:
        raise ValueError("That name is too long.")
    location = str(payload.get("location") or "").strip()[:300]

    def day(value, label):
        value = str(value or "")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError("Please pick a %s." % label)
        return datetime.date.fromisoformat(value)

    start_day = day(payload.get("date"), "date")
    body = {"summary": title}
    if location:
        body["location"] = location

    if payload.get("allDay"):
        end_day = day(payload.get("endDate") or payload.get("date"), "end date")
        if end_day < start_day:
            raise ValueError("The end date is before the start date.")
        body["start"] = {"date": start_day.isoformat()}
        body["end"] = {"date": (end_day + datetime.timedelta(days=1)).isoformat()}  # Google's end is exclusive
        return body

    tz = str(payload.get("timeZone") or "")
    if not re.fullmatch(r"[A-Za-z0-9_+\-/]{1,64}", tz):
        raise ValueError("Unknown time zone on this device.")

    def hm(value, label):
        value = str(value or "")
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value):
            raise ValueError("Please pick a %s." % label)
        return value

    start_t, end_t = hm(payload.get("startTime"), "start time"), hm(payload.get("endTime"), "end time")
    if end_t == start_t:
        raise ValueError("The end time is the same as the start time.")
    end_day = start_day
    if end_t < start_t:  # e.g. 11pm to 1am: finishes the next day
        end_day = start_day + datetime.timedelta(days=1)
    body["start"] = {"dateTime": "%sT%s:00" % (start_day.isoformat(), start_t), "timeZone": tz}
    body["end"] = {"dateTime": "%sT%s:00" % (end_day.isoformat(), end_t), "timeZone": tz}
    return body
