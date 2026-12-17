# Privacy Policy

**OpenWall Calendar** is a free, open-source wall calendar that people run on their own computer or Raspberry Pi at home. It is used privately by a family, and there is no company, website or service behind it.

**What it accesses.** If you connect a Google account, the calendar asks Google for permission to see and add events on your calendars (the `calendar.events` permission) and to see and update your Google Tasks (the `tasks` permission). It uses these only to show your events and tasks on your own screen, to save events and tasks you add there, and to mark tasks done (noting who did them in the task's notes). It does not access email, contacts, files or anything else.

**Where your data goes.** Nowhere except your own device and the Google and calendar services you connect. Your events, calendar links and Google sign-in are stored only in files on the device running the calendar (`config.json`, `google-token.json` and the `cache` folder). Nothing is sent to the authors of this software or to any other third party. There are no accounts, no analytics, no ads and no tracking.

**Other services it talks to.** It talks to Google Calendar and Google Tasks (and any other calendar links you add) to read and add your events and tasks. If you turn on the optional weather, it sends the location you set to Open-Meteo to get a forecast, and to the US National Weather Service (weather.gov) to check for weather alerts.

**Google user data.** Data from Google is used only to show and update your calendar events and tasks for you, and is never sold, shared or used for advertising. This app's use of information received from Google APIs follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

**Removing access.** Delete `google-token.json` from the calendar folder, or remove the app at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). Deleting the calendar folder removes everything it stored.

**Contact.** Questions can be raised as an issue on this project's [GitHub page](https://github.com/pmorinno/openwall-calendar/issues).

*Last updated: December 16, 2026 (added weather alerts)*
