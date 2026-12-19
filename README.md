# OpenWall Calendar

A free, open-source wall calendar for any TV or monitor, built as an alternative to subscription calendars like Skylight and DAKboard. It shows your Google Calendar, iCloud, Outlook, or any other calendar that offers an iCal (ICS) link. It has no account, no subscription and no cloud service, and nothing to install beyond Python, which most computers already have.

- **Views:** month, week and a two-week schedule. A sidebar shows today, tomorrow and what's coming up.
- **Calendars:** repeating events, moved and cancelled occurrences, all-day and multi-day events, and time zones are all handled.
- **Tasks with colored check-offs:** shows today's and this week's Google Tasks. Tap one, pick who did it, and it's checked off in that person's color (see "Tasks").
- **Add events from the wall:** tap **+ Add event** (or tap a day) and type with the big on-screen keyboard. Events save to Google Calendar, so they appear on everyone's phones within seconds. **Tap an event** to see its details, edit it, or delete it. In month view, tap **+N more** to see everything on a busy day. Changes made on phones show up on the wall within about 2 minutes. This needs a one-time Google setup (see "Adding events from the wall").
- **Weather:** optional, free, no API key (from Open-Meteo). Current conditions sit in the top bar. **Swipe left** (or tap the weather) for a full weather screen: hourly and 10-day forecasts, wind, humidity, UV, sunrise and sunset, plus US National Weather Service alerts. Swipe right to come back; it also returns by itself after 2 idle minutes.
- **Offline:** if the internet drops, it keeps showing the last calendar it downloaded.
- **Display:** dark, light or automatic day/night theme. It works with a touch screen, a mouse or a keyboard, and hides the mouse pointer when idle.
- **Private:** your calendar links stay in a file on your own drive and are never sent to the web page.

## What hardware do I need?

**Important:** a TV or monitor can't run a program from a USB stick by itself. TVs only play photos and videos from USB. Something small has to run the calendar and plug into the screen's HDMI port. Any of these work:

| Option | Rough cost | Notes |
|---|---|---|
| **Raspberry Pi** (Pi 4, Pi 5, or Pi Zero 2 W) + power supply + micro-HDMI cable | $35–$80 | Best option: silent, tiny, sips power, and can start the calendar automatically. |
| An **old laptop or mini PC** (Windows, Mac, or Linux) | Free–$100 | Plug it into the TV with HDMI and double-click the start file. |
| A **smart TV or streaming stick with a web browser** | $0 | Run the calendar on another computer on your Wi-Fi and open it from the TV's browser (see "Showing it on other screens" below). Needs a recent browser: older TV browsers may not load it. Not yet tested on TVs. |

The USB or flash drive is where the calendar **lives**: copy this whole folder onto it, plug it into the Pi or PC, and run it from there.

## Quick start

1. **Copy this folder** onto your USB drive, or anywhere on the computer.
2. **Add your calendars:** copy `config.example.json` to `config.json` and edit it (see below). If you skip this step it runs with demo events, so you can try it first.
3. **Start it:**
   - **Mac:** double-click `start-calendar.command`. The first time, right-click it and choose Open.
   - **Windows:** double-click `start-calendar.bat`. You need Python from [python.org](https://www.python.org/downloads/); tick "Add Python to PATH" when installing.
   - **Raspberry Pi / Linux:** run `bash start-calendar.sh`.

   It opens full screen. To leave full screen, press **Alt+F4** (Windows/Linux) or **Cmd+Q** (Mac). To check it in an ordinary browser instead, run `python3 server.py` and go to http://localhost:8787.

   If you mistype something in `config.json`, the screen tells you which line to fix.

## Connecting your calendars

Each calendar needs its **private iCal/ICS address**. Treat that link like a password: anyone who has it can read the calendar.

**Google Calendar**

1. On a computer, open [calendar.google.com](https://calendar.google.com).
2. Click the gear icon, then **Settings**.
3. On the left, under "Settings for my calendars", click the calendar.
4. Scroll to **Integrate calendar** and copy **Secret address in iCal format** (it ends in `.ics`).
5. Repeat for each family member's calendar or shared calendar.

**Apple iCloud:** in the Calendar app, right-click the calendar, choose **Share Calendar…**, tick **Public Calendar**, and copy the `webcal://` link.

**Outlook / Microsoft 365:** go to Outlook on the web, then **Settings → Calendar → Shared calendars → Publish a calendar**. Choose "Can view all details" and copy the **ICS** link.

Then put the links in `config.json`:

```json
"calendars": [
  { "name": "Mom",    "color": "#e86a92", "url": "https://calendar.google.com/calendar/ical/.../basic.ics" },
  { "name": "Dad",    "color": "#5b9cff", "url": "https://calendar.google.com/calendar/ical/.../basic.ics" },
  { "name": "School", "color": "#f2a541", "url": "webcal://..." },
  { "name": "Exported file", "color": "#3ccf91", "file": "my-calendar.ics" }
]
```

Changes made on your phone show up on the wall within about 10 minutes. Google itself can take a while (sometimes a few hours) to update its iCal feed. For changes within about 2 minutes, connect Google instead (next section).

## Adding events from the wall (Google Calendar)

This is a one-time setup, about 15 minutes. It's free: you're making your own private "app" in Google's developer console that only your family uses. No one else's servers are involved, and it only asks Google for permission to see and add calendar events and tasks.

> These steps follow Google's own setup guides. Google renames menus now and then, so if something is labelled differently, look for the closest match.

### 1. Create your Google "app"

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in with the Google account whose calendars you want on the wall.
2. Click the project picker at the top, then **New project**. Name it something like "Family Calendar" and click **Create**. Make sure it's selected.
3. Turn on the Calendar API: in the search bar, type **Google Calendar API**, open it, and click **Enable**. Then do the same for **Google Tasks API** (needed for the Tasks section).
4. Set up the sign-in screen: open the menu (☰), then **Google Auth platform**, then **Branding** (or **Get started**). In older layouts this is called "OAuth consent screen".
   - App name: "Family Calendar". Support email: your email.
   - If it asks for a homepage and privacy policy, you can use this project's free GitHub pages: homepage `https://github.com/pmorinno/openwall-calendar` and privacy policy `https://github.com/pmorinno/openwall-calendar/blob/main/PRIVACY.md`. If you've made your own copy of the project, use your copy's addresses.
   - Audience: **External**.
   - Contact email: your email. Agree to the policy and click **Create**.
5. **Important:** go to **Audience** and change the publishing status from **Testing** to **In production** (look for a **Publish app** button).
   - Google's docs confirm that apps left in "Testing" get sign-ins that expire **every 7 days**, so the wall would need reconnecting weekly.
   - Publishing doesn't list your app anywhere or make your calendar public.
   - If Google won't let you publish, add your own email under **Audience → Test users** instead, and expect to reconnect weekly.
6. Make the keys: go to **Clients**, then **Create client**. You don't need to enter any redirect address.
   - Application type: **Desktop app**. Name: "Wall calendar". Click **Create**.
   - Click **Download JSON**. Rename the file to `google-credentials.json` and put it in the calendar folder, next to `server.py`.

### 2. Tell the calendar which calendars you can add to

In `config.json`, add a `googleCalendarId` to each Google calendar:

```json
{ "name": "Me",     "color": "#5b9cff", "googleCalendarId": "primary" },
{ "name": "Family", "color": "#3ccf91", "googleCalendarId": "abc123...@group.calendar.google.com" },
{ "name": "Sam",    "color": "#e86a92", "googleCalendarId": "their-address@gmail.com" }
```

- `"primary"` is the main calendar of the account you sign in with.
- For a shared or family calendar, find its ID in Google Calendar: **Settings**, click the calendar, then **Integrate calendar**, then **Calendar ID**.
- For another family member's own calendar, they share it with you first. In their Google Calendar: **Settings**, their calendar, **Share with specific people**, add your email with **Make changes to events**. Use their Gmail address as the ID.
- Once connected, calendars with a `googleCalendarId` are read straight from Google and no longer need the `url` line. You can keep the `url` as a backup.

### 3. Sign in (once)

1. Start the calendar on a computer with a normal keyboard, such as your laptop.
2. Click **+ Add event**, then **Connect Google Calendar**, sign in, and click **Allow**.
   - Because your app isn't "verified" by Google (that's only needed for public apps), Google shows a **"Google hasn't verified this app"** warning. Click **Advanced**, then **Go to Family Calendar**. It's your own app.
3. You're back on the calendar with "Google Calendar connected ✓". A file called `google-token.json` is now in the folder.
4. Copy the whole folder, including `google-token.json`, to the USB drive or Pi. The wall stays signed in.

Sign-in has to happen in a browser on the same computer that's running the calendar, because Google sends you back to `127.0.0.1`.

**Keep `google-token.json` and `google-credentials.json` private.** Together they can read and add events on your calendars, so don't post them online or share the drive. To disconnect the wall, delete `google-token.json`, or remove "Family Calendar" at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

If the footer ever says **"reconnect Google"**, sign in again: plug a keyboard into the Pi and tap the message, or redo step 3 on your laptop and copy the new `google-token.json` over. The wall keeps showing the last copy of your events in the meantime.

## Tasks (Google Tasks)

The sidebar can show a Google Tasks list: anything overdue, due today, due later this week, or with no date, plus everything finished today.

- **Check off a task:** tap it and pick who did it. The box fills in that person's color with a ✓, and their name shows next to it.
- **Undo a mis-tap:** tap a checked task and choose **Yes, not done**.
- **Add a task:** tap **+ Add** next to the list name, type with the on-screen keyboard, and pick Today, Tomorrow, This week or No date.

Set it up in `config.json`:

```json
"people": [
  { "name": "Person 1", "color": "#e86a92" },
  { "name": "Person 2", "color": "#5b9cff" }
],
"tasks": { "list": "@default" }
```

- `people`: the names offered when someone checks off a task, and the color of their check. With one person, it doesn't ask.
- `tasks.list`: the Google Tasks list to show. `"@default"` is your main list, whatever it's called (Google sometimes names it after you rather than "My Tasks"). To use another list, put its exact name here; for example, make a list called "Family" in the Google Tasks app and use `"Family"`.
- Remove the `"tasks"` section to hide tasks.

Good to know:
- **Whose tasks:** the wall shows the tasks of the Google account you signed in with. Google doesn't let personal accounts share a task list, so for everyone to see and add tasks from their phones, add that account to the Google Tasks app on each phone. Many families use one shared family Google account for this.
- **Who did it** is saved as a last line in the task's notes, like `✓ Done by Person 1`, so you can see it on phones too. Tasks checked off on a phone get a plain gray check.
- **Repeating tasks:** you can set a task to repeat in the Google Tasks app. Google doesn't say whether ticking off a repeating task from the wall creates the next one the way ticking it on a phone does. Check this the first time you use it.
- Tasks need the Google Tasks API turned on (step 1 above) and the Tasks permission ticked when you sign in. If you signed in before turning it on, sign in again: the Tasks section tells you what's missing.

## All settings (`config.json`)

| Setting | What it does |
|---|---|
| `title` | Text shown at the top centre. |
| `display.defaultView` | `"month"`, `"week"` or `"agenda"` (the schedule view). |
| `display.rotateViews` / `rotateSeconds` | Cycle through the three views automatically. |
| `display.weekStartsOn` | `0` = Sunday, `1` = Monday. |
| `display.use24Hour` | `true` for a 24-hour clock. |
| `display.theme` | `"dark"`, `"light"` or `"auto"` (light 7am–7pm). |
| `display.refreshMinutes` | How often to check iCal links for changes (default 10). Google-connected calendars are checked every 2 minutes. |
| `display.upcomingDays` | How many days the "Coming up" list covers. |
| `display.nightlyReload` | Time the page refreshes itself each night to start fresh, like `"03:00"` (24-hour clock), or `"off"`. |
| `display.language` | Optional language for dates on Linux / Raspberry Pi, for example `"en-US"` (Raspberry Pi OS defaults to UK English, which shows "16 December"). Takes effect the next time the calendar starts. |
| `display.onScreenKeyboard` | `"auto"` (show the built-in keyboard on touch screens), `"always"` or `"off"`. Some touch monitors (for example the ViewSonic TD2230) also report themselves as a mouse, so `"auto"` hides the keyboard: use `"always"` on a wall screen. |
| `calendars[].googleCalendarId` | Lets you add events to this calendar from the wall, and reads it straight from Google so changes show within minutes. Use `"primary"` for your own main calendar. |
| `people` | Names and colors for checking off tasks (see "Tasks"). |
| `tasks.list` | Which Google Tasks list to show. Remove `tasks` to hide the section. |
| `google.clientId` / `clientSecret` | Your Google sign-in keys (or put the downloaded `google-credentials.json` in the folder instead). |
| `weather.enabled` | `true` to show the weather. Set `latitude`/`longitude` for your town (search "&lt;town&gt; coordinates"). `units`: `"fahrenheit"` or `"celsius"`. `alerts`: `false` turns off US weather alerts (outside the US there are none anyway). |
| `port` | The web address port (default 8787). |
| `host` | `"127.0.0.1"` = only this computer can see the page (safest). `"0.0.0.0"` = other devices on your Wi-Fi can open it. |

**Controls:** tap or click the arrows, **Today** and **Month / Week / Schedule**. Swipe left (or drag with the mouse) for the weather screen and right to come back. On a keyboard, ← and → move between pages, T goes to today, M / W / S switch views, F opens the weather, Esc or C returns to the calendar, and R refreshes. After 2 idle minutes it returns to the calendar on today.

## Raspberry Pi: start automatically at power-on

Tested on a Raspberry Pi 5 with Raspberry Pi OS (Trixie, with desktop). Touch on a real touch screen hasn't been tested yet.

1. Install **Raspberry Pi OS (64-bit)**, the version with the desktop, with the [Raspberry Pi Imager](https://www.raspberrypi.com/software/). In **Edit settings**, set a username and password, your Wi-Fi and your time zone.
2. Copy this folder into the Pi's home folder, for example `~/Calendar`, including your `config.json`, `google-credentials.json` and `google-token.json`. Signing in to Google on your laptop first and copying the files over is easiest. Running it straight from a USB drive also works, but the drive is sometimes mounted late.
3. Open a terminal on the Pi (or connect with SSH) and run:
   ```bash
   sudo bash ~/Calendar/setup-pi.sh
   ```
   This installs the Chromium browser and an emoji font (for the weather icons), turns off screen blanking, makes the calendar open full screen whenever the desktop starts, and restarts the Pi every night at 3:30am so it always runs fresh. For another restart time, add it on the end in 24-hour time, for example `sudo bash ~/Calendar/setup-pi.sh 04:15`, or `off` for no nightly restart. Safe to run again.
4. Restart the Pi with `sudo reboot`. The calendar opens full screen on its own.
5. **Dates look British** ("16 December")? Raspberry Pi OS defaults to UK English. Add `"language": "en-US"` under `display` in `config.json`, then restart.
6. **Optional:** turn the screen off at night with its own sleep timer, or with a smart plug on a schedule.

The nightly restart uses the Pi's own clock, so make sure its time zone is right (set in the Imager, or later under `sudo raspi-config` → **Localisation Options**). To change only the restart time later, run `sudo bash ~/Calendar/setup-pi-nightly-restart.sh 04:15` (or `off`).

## Showing it on other screens

To open the calendar from a smart TV's browser, a tablet, or a second screen:

1. On the computer running the calendar, set `"host": "0.0.0.0"` in `config.json` and restart it.
2. Find that computer's IP address, for example `192.168.1.50`.
3. On the TV or tablet, open `http://192.168.1.50:8787`.

Only do this on your home network: anyone on that Wi-Fi can then see your events **and add events to your Google calendars**.

## How it works

```
your phone ──► Google / iCloud / Outlook
                       │  private iCal link
                       ▼
          server.py (on the Pi/PC, from the USB drive)
          fetches the feeds, keeps an offline copy in cache/
                       │
                       ▼
          web/ page in a full-screen browser → the TV
```

- `server.py` is a small Python web server that uses only the standard library. It fetches your calendar feeds because browsers aren't allowed to read Google's feed directly.
- `web/app.js` expands repeating events with [ical.js](https://github.com/kewisch/ical.js) (vendored in `web/vendor/`, MPL-2.0) and draws the views.
- `google_calendar.py` handles Google sign-in, events and tasks, also using only the standard library.
- `cache/` holds the last good copy of each feed, so the display survives Wi-Fi outages. You can delete it at any time.

**Adding, not editing:** you can add events from the wall. To change or delete an event, use your phone as usual.

## Related open-source projects

If you want something bigger, these projects are worth a look:

| Project | What it is |
|---|---|
| [MagicMirror²](https://github.com/MagicMirrorOrg/MagicMirror) (MIT, ~24k ★) | The mature, modular smart-display platform. Calendar, weather, news and hundreds of plugins. Pair it with [MMM-CalendarExt3](https://github.com/MMRIZE/MMM-CalendarExt3) for a month grid. |
| [HomeGlow](https://github.com/jherforth/HomeGlow) (AGPL-3.0) | A self-hosted home display with chores and more. |
| [marco](https://github.com/mr-reb00t/marco) (MIT) | A family wall calendar and dashboard for a Raspberry Pi. |
| [OpenSkyLight](https://github.com/lowerygt/OpenSkyLight) | A standalone family calendar display (no license file yet). |
| [Home Assistant](https://github.com/home-assistant/core) + [week-planner-card](https://github.com/FamousWolf/week-planner-card) | For people who already run Home Assistant. |

## Privacy

See the [privacy policy](PRIVACY.md). In short, your calendar data stays on your own device and the calendar services you connect.

## License

MIT (see `LICENSE`). Free to use, change and share.
