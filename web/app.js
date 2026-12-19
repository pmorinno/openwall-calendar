// OpenWall Calendar: front end.
// Reads calendar feeds through the local server (server.py), expands repeating
// events with ical.js, and draws month / week / schedule views.

import ICAL from "./vendor/ical.min.js";
import { setupAddEvent, addEventOpen, openAddEvent } from "./add-event.js";
import { setupTasks, loadTasks, renderTasks } from "./tasks.js";
import { setupWeather, loadWeather, weatherPageOpen, showPage } from "./weather.js";
import { setupEventDetails, openEventDetails } from "./event-details.js";

const DAY = 86400000;
const $ = (sel) => document.querySelector(sel);

const state = {
  config: null,
  view: "month",
  anchor: startOfDay(new Date()), // the day the current view is built around
  events: [],
  calendars: [],
  fetchedAt: null,
  lastInteraction: Date.now(),
  today: startOfDay(new Date()),
};

// ---------- date helpers ----------
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
function startOfWeek(d) {
  const ws = state.config?.display?.weekStartsOn ?? 0;
  const s = startOfDay(d);
  return addDays(s, -((s.getDay() - ws + 7) % 7));
}
function fmtTime(d) {
  const h24 = state.config?.display?.use24Hour;
  if (h24) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const h = d.getHours() % 12 || 12;
  const m = d.getMinutes();
  return `${h}${m ? ":" + String(m).padStart(2, "0") : ""}${d.getHours() < 12 ? "am" : "pm"}`;
}
function ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function parseYmd(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------- calendar parsing ----------
// The window of events we keep in memory: generous so paging around is instant.
// It always covers today's sidebar as well as whatever the main view shows.
function neededRange() {
  const a = state.anchor, t = state.today;
  const viewFrom = startOfWeek(new Date(a.getFullYear(), a.getMonth(), 1));
  const from = new Date(Math.min(viewFrom, startOfWeek(a), addDays(t, -1)));
  const to = new Date(Math.max(addDays(viewFrom, 43), addDays(a, 15), addDays(t, 16)));
  return { from, to };
}
function fetchRange() {
  const { from, to } = neededRange();
  return { from: addDays(from, -7), to: addDays(to, 35) };
}

function parseCalendar(cal, from, to) {
  const out = [];
  const jcal = ICAL.parse(cal.ics);
  const root = new ICAL.Component(jcal);

  // Register the feed's own time zone definitions so times convert correctly.
  for (const tz of root.getAllSubcomponents("vtimezone")) {
    try {
      const zone = new ICAL.Timezone(tz);
      if (zone.tzid && !ICAL.TimezoneService.has(zone.tzid)) ICAL.TimezoneService.register(zone);
    } catch (e) { /* ignore a broken zone, times fall back to floating */ }
  }

  const masters = new Map();
  const exceptions = [];
  for (const v of root.getAllSubcomponents("vevent")) {
    const ev = new ICAL.Event(v);
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) {
    const m = masters.get(ex.uid);
    if (m && m.isRecurring()) m.relateException(ex);
    else masters.set(ex.uid + "#" + ex.recurrenceId, ex); // orphaned override: show it as-is
  }

  const push = (item, s, e) => {
    if (String(item.component.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED") return;
    const allDay = s.isDate;
    const start = s.toJSDate();
    let end = e ? e.toJSDate() : start;
    if (end <= start) end = allDay ? addDays(start, 1) : start;
    if (start >= to || (end <= from && !(end.getTime() === start.getTime() && start >= from))) return;
    out.push({
      title: item.summary || "(No title)",
      location: item.location || "",
      start, end, allDay,
      color: cal.color,
      calendar: cal.name,
    });
  };

  for (const ev of masters.values()) {
    try {
      if (ev.isRecurring()) {
        const it = ev.iterator();
        let next, guard = 0;
        while ((next = it.next()) && guard++ < 50000) {
          if (next.toJSDate() >= to) break;
          const d = ev.getOccurrenceDetails(next);
          push(d.item, d.startDate, d.endDate);
        }
      } else {
        push(ev, ev.startDate, ev.endDate);
      }
    } catch (e) {
      console.warn("Skipped an event in", cal.name, e);
    }
  }
  return out;
}

// Events that came straight from Google's API (already expanded by Google).
function fromGoogle(cal, from, to, calIndex) {
  return cal.events.map((e) => {
    const start = e.allDay ? parseYmd(e.start) : new Date(e.start);
    let end = e.allDay ? parseYmd(e.end) : new Date(e.end);
    if (end <= start) end = e.allDay ? addDays(start, 1) : start;
    return { title: e.title, location: e.location || "", start, end, allDay: e.allDay, color: cal.color, calendar: cal.name,
      id: e.id || "", recurring: !!e.recurring, calIndex };
  }).filter((e) => e.start < to && (e.end > from || e.start >= from));
}

// The span we ask the server for: wide, so Google-connected calendars rarely need a refetch.
function loadRange() {
  const n = neededRange(), t = state.today;
  return { from: new Date(Math.min(n.from, addDays(t, -45))), to: new Date(Math.max(n.to, addDays(t, 180))) };
}

function rebuildEvents() {
  const { from, to } = fetchRange();
  const all = [];
  state.calendars.forEach((cal, i) => cal.index = i);
  for (const cal of state.calendars) {
    if (cal.events) { all.push(...fromGoogle(cal, from, to, cal.index)); continue; }
    if (!cal.ics) continue;
    try { all.push(...parseCalendar(cal, from, to)); }
    catch (e) { cal.status = "error: could not read calendar"; console.error(cal.name, e); }
  }
  all.sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start) || a.title.localeCompare(b.title));
  all.forEach((ev, i) => { ev.key = i; });
  state.events = all;
  state.range = { from, to };
}

function eventsOn(day) {
  const s = startOfDay(day), e = addDays(s, 1);
  return state.events.filter((ev) =>
    ev.start < e && (ev.end > s || (ev.end.getTime() === ev.start.getTime() && ev.start >= s)));
}

// ---------- data loading ----------
async function loadConfig() {
  state.config = await (await fetch("/api/config")).json();
  if (state.config.configError) throw new Error(state.config.configError);
  const d = state.config.display || {};
  state.view = d.defaultView || "month";
  applyTheme();
  $("#title").textContent = state.config.title || "";
}

async function loadCalendars() {
  const r = loadRange();
  state.loading = true;
  try {
    const data = await (await fetch(`/api/calendars?from=${ymd(addDays(r.from, -7))}&to=${ymd(addDays(r.to, 7))}`)).json();
    state.loadedRange = r;
    state.calendars = data.calendars;
    if (data.google) state.config.google = data.google;
    state.fetchedAt = new Date();
    state.fetchError = null;
  } catch (e) {
    state.fetchError = "Can't reach the calendar server";
  }
  state.loading = false;
  rebuildEvents();
  render();
}

// ---------- rendering ----------
function chip(ev) {
  if (ev.allDay) return `<div class="chip allday" data-ev="${ev.key}" style="background:${esc(ev.color)}" title="${esc(ev.title)}">${esc(ev.title)}</div>`;
  return `<div class="chip timed" data-ev="${ev.key}" title="${esc(ev.title)}"><i class="dot" style="background:${esc(ev.color)}"></i><span class="t">${fmtTime(ev.start)}</span><span>${esc(ev.title)}</span></div>`;
}

function renderMonth() {
  const a = state.anchor;
  const first = new Date(a.getFullYear(), a.getMonth(), 1);
  const gridStart = startOfWeek(first);
  const last = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  const weeks = Math.ceil((((last - gridStart) / DAY) + 1) / 7);
  let html = "";
  for (let i = 0; i < 7; i++) html += `<div class="dow">${addDays(gridStart, i).toLocaleDateString([], { weekday: "short" })}</div>`;
  for (let i = 0; i < weeks * 7; i++) {
    const day = addDays(gridStart, i);
    const cls = ["cell"];
    if (day.getMonth() !== a.getMonth()) cls.push("other");
    if (sameDay(day, state.today)) cls.push("today");
    html += `<div class="${cls.join(" ")}" data-date="${ymd(day)}"><div class="num">${day.getDate()}</div><div class="chips">${eventsOn(day).map(chip).join("")}</div></div>`;
  }
  const view = $("#view");
  view.innerHTML = `<div class="month" style="grid-template-rows:auto repeat(${weeks},1fr)">${html}</div>`;
  $("#range-label").textContent = a.toLocaleDateString([], { month: "long", year: "numeric" });
  // Hide whatever doesn't fit in a cell and say how many are hidden.
  requestAnimationFrame(() => {
    for (const box of view.querySelectorAll(".chips")) {
      const kids = [...box.children];
      if (box.scrollHeight <= box.clientHeight) continue;
      let hidden = 0;
      while (box.scrollHeight > box.clientHeight && kids.length > 1) { kids.pop().remove(); hidden++; }
      if (hidden) {
        kids.pop().remove(); hidden++;
        box.insertAdjacentHTML("beforeend", `<div class="more" data-more="${box.parentElement.dataset.date}">+${hidden} more</div>`);
      }
    }
  });
}

function renderWeek() {
  const start = startOfWeek(state.anchor);
  const now = new Date();
  let html = "";
  for (let i = 0; i < 7; i++) {
    const day = addDays(start, i);
    const evs = eventsOn(day).map((ev) => ev.allDay
      ? `<div class="ev allday" data-ev="${ev.key}" style="background:${esc(ev.color)}">${esc(ev.title)}</div>`
      : `<div class="ev${ev.end < now ? " past" : ""}" data-ev="${ev.key}" style="border-color:${esc(ev.color)}"><span class="t">${fmtTime(ev.start)} – ${fmtTime(ev.end)}</span>${esc(ev.title)}</div>`);
    html += `<div class="col${sameDay(day, state.today) ? " today" : ""}" data-date="${ymd(day)}">
      <div class="col-head"><span class="dname">${day.toLocaleDateString([], { weekday: "short" })}</span><span class="dnum">${day.getDate()}</span></div>
      ${evs.join("") || ""}</div>`;
  }
  $("#view").innerHTML = `<div class="week">${html}</div>`;
  const end = addDays(start, 6);
  const sameMonth = start.getMonth() === end.getMonth();
  $("#range-label").textContent = sameMonth
    ? `${start.toLocaleDateString([], { month: "long" })} ${start.getDate()} – ${end.getDate()}, ${end.getFullYear()}`
    : `${start.toLocaleDateString([], { month: "short", day: "numeric" })} – ${end.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`;
}

function agendaItems(evs, now, opts = {}) {
  if (!evs.length) return `<li><span class="empty">${opts.empty || "Nothing scheduled"}</span></li>`;
  return evs.map((ev) => {
    const past = !ev.allDay && ev.end < now;
    const live = !ev.allDay && ev.start <= now && ev.end > now;
    const when = ev.allDay ? "All day" : (live ? "Now" : fmtTime(ev.start));
    return `<li class="${past ? "past" : ""}${live ? " now" : ""}" data-ev="${ev.key}"><i class="bar" style="background:${esc(ev.color)}"></i>
      <span class="when">${when}</span><span class="what">${esc(ev.title)}${ev.location && !opts.compact ? `<span class="loc">${esc(ev.location)}</span>` : ""}</span></li>`;
  }).join("");
}

function renderAgendaView() {
  const start = state.anchor;
  const now = new Date();
  let html = "";
  for (let i = 0; i < 14; i++) {
    const day = addDays(start, i);
    const evs = eventsOn(day);
    if (!evs.length && !sameDay(day, state.today)) continue;
    html += `<div class="aday${sameDay(day, state.today) ? " today" : ""}"><h3>${day.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}</h3>
      <ul class="agenda-list">${agendaItems(evs, now)}</ul></div>`;
  }
  $("#view").innerHTML = `<div class="agenda">${html || "<p>Nothing in the next two weeks.</p>"}</div>`;
  $("#range-label").textContent = `Next 2 weeks from ${start.toLocaleDateString([], { month: "short", day: "numeric" })}`;
}

function renderSidebar() {
  const now = new Date();
  const today = state.today;
  $("#list-today").innerHTML = agendaItems(eventsOn(today), now, { empty: "Nothing today 🎉" });
  $("#list-tomorrow").innerHTML = agendaItems(eventsOn(addDays(today, 1)), now);
  const n = state.config.display?.upcomingDays ?? 7;
  let up = "";
  for (let i = 2; i <= n; i++) {
    const day = addDays(today, i);
    // Multi-day events already shown on an earlier day aren't repeated.
    const evs = eventsOn(day).filter((ev) => ev.start >= startOfDay(day));
    if (!evs.length) continue;
    up += `<li class="sep"><span class="day-sep">${day.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}</span></li>` + agendaItems(evs, now, { compact: true });
  }
  $("#list-upcoming").innerHTML = up || `<li><span class="empty">Nothing else this week</span></li>`;
  renderTasks();
}

function renderFooter() {
  const g = state.config.google || {};
  // Only offer the sign-in link with a mouse: on the touch-only wall it would strand the screen on Google's page.
  const canSignIn = matchMedia("(any-pointer: fine)").matches;
  const signInLink = (text) => canSignIn ? `<a class="warn" href="/auth/google/start">${text}</a>` : text;
  $("#legend").innerHTML = state.calendars.map((c) => {
    const bad = c.status && c.status !== "ok";
    const note = !bad ? ""
      : /reconnect Google/.test(c.status) ? ` (saved copy – ${signInLink("reconnect Google")})`
      : /connect Google/.test(c.status) ? ` (${signInLink("connect Google")})`
      : c.status.startsWith("stale") ? " (offline – saved copy)" : " (not loading – check config)";
    return `<span${bad ? ' class="bad"' : ""}><i style="background:${esc(c.color)}"></i>${esc(c.name)}${note}</span>`;
  }).join("");
  const problem = g.problem || (g.configured && !g.signedIn ? "Connect Google" : "");
  const gNote = !problem ? "" : canSignIn
    ? `<a class="warn" href="/auth/google/start">${esc(problem)}</a> · `
    : `<span class="warn">${esc(problem)} (see README)</span> · `;
  const updated = gNote + (state.fetchedAt ? `Updated ${fmtTime(state.fetchedAt)}` : "");
  $("#status").innerHTML = state.fetchError ? `<span class="warn">${esc(state.fetchError)}</span> · ${updated}` : updated;
}

function render() {
  if (!state.config) return;
  const need = neededRange(), have = state.range, loaded = state.loadedRange;
  if (loaded && !state.loading && (need.from < loaded.from || need.to > loaded.to)) loadCalendars();
  if (!have || need.from < have.from || need.to > have.to) rebuildEvents();
  if (state.view === "week") renderWeek();
  else if (state.view === "agenda") renderAgendaView();
  else renderMonth();
  document.querySelectorAll(".views button").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
  renderSidebar();
  renderFooter();
}

// ---------- clock, theme, controls ----------
// Reload the whole page once a night so the browser starts fresh (clears any
// slow memory build-up). Set display.nightlyReload to "HH:MM", or "off".
export function nextReloadAt(setting, from = new Date()) {
  if (setting === "off" || setting === false) return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(setting || "03:00") || [null, "3", "00"];
  const at = new Date(from);
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (at <= from) at.setDate(at.getDate() + 1);
  return at;
}

function tick() {
  const now = new Date();
  if (state.reloadAt && now >= state.reloadAt) {
    // Wait if someone is halfway through adding an event.
    if (!addEventOpen()) { location.reload(); return; }
  }
  const h24 = state.config?.display?.use24Hour;
  const clock = $("#clock");
  if (h24) clock.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  else clock.innerHTML = `${now.getHours() % 12 || 12}:${String(now.getMinutes()).padStart(2, "0")}<span class="ampm">${now.getHours() < 12 ? "AM" : "PM"}</span>`;
  $("#date-long").textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

  if (!sameDay(now, state.today)) { // midnight rollover
    state.today = startOfDay(now);
    state.anchor = state.today;
    applyTheme();
    loadCalendars();
    loadTasks();
    loadWeather();
  } else if (now.getSeconds() === 0) {
    applyTheme();
    renderSidebar(); // keep "Now" / past markers current
  }
  // Drift back to the calendar, on today, after 2 idle minutes on a touch screen.
  const idle = !addEventOpen() && Date.now() - state.lastInteraction > 120000;
  if (idle && weatherPageOpen()) showPage("calendar");
  if (idle && !sameDay(state.anchor, state.today)) {
    state.anchor = state.today;
    state.view = state.config?.display?.defaultView || "month";
    render();
  }
}

function applyTheme() {
  let t = state.config?.display?.theme || "dark";
  if (t === "auto") { const h = new Date().getHours(); t = h >= 7 && h < 19 ? "light" : "dark"; }
  document.body.dataset.theme = t;
}

function step(dir) {
  const a = state.anchor;
  if (state.view === "month") state.anchor = new Date(a.getFullYear(), a.getMonth() + dir, 1);
  else if (state.view === "week") state.anchor = addDays(a, 7 * dir);
  else state.anchor = addDays(a, 14 * dir);
  render();
}

function wireControls() {
  const touch = () => { state.lastInteraction = Date.now(); };
  $("#btn-prev").onclick = () => { touch(); step(-1); };
  $("#btn-next").onclick = () => { touch(); step(1); };
  $("#btn-today").onclick = () => { touch(); state.anchor = state.today; render(); };
  document.querySelectorAll(".views button").forEach((b) => {
    b.onclick = () => { touch(); state.view = b.dataset.view; state.anchor = state.today; render(); };
  });
  document.addEventListener("keydown", (e) => {
    touch();
    // Typing in the Add Event form must not trigger shortcuts.
    if (addEventOpen() || e.target.closest?.("input, select, textarea, dialog")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape" || e.key === "c") { showPage("calendar"); return; }
    if (e.key === "f") { showPage("weather"); return; }
    if (weatherPageOpen()) return;
    if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
    else if (e.key === "t" || e.key === "Home") { state.anchor = state.today; render(); }
    else if (e.key === "m") { state.view = "month"; render(); }
    else if (e.key === "w") { state.view = "week"; render(); }
    else if (e.key === "s") { state.view = "agenda"; render(); }
    else if (e.key === "r") { loadCalendars(); loadTasks(); }
  });
  // Tap a day (month or week view) to add an event on it.
  const canAdd = state.config.calendars.some((c) => c.writable);
  document.body.classList.toggle("can-add", canAdd);
  // Tap an event for its details (and Delete); tap empty space on a day to add one.
  const tapEvent = (e) => {
    const el = e.target.closest("[data-ev]");
    const ev = el && state.events[Number(el.dataset.ev)];
    if (!ev) return false;
    touch();
    openEventDetails(ev);
    return true;
  };
  document.querySelector(".sidebar").addEventListener("click", tapEvent);
  wireDayList(canAdd, touch);
  $("#view").addEventListener("click", (e) => {
    const more = e.target.closest("[data-more]");
    if (more) { touch(); openDayList(parseYmd(more.dataset.more)); return; }
    if (tapEvent(e)) return;
    if (!canAdd) return;
    const cell = e.target.closest("[data-date]");
    if (cell) { touch(); openAddEvent(parseYmd(cell.dataset.date)); }
  });
  $("#btn-add").onclick = () => { touch(); openAddEvent(state.anchor <= state.today || state.view !== "month" ? state.today : state.anchor); };
  document.addEventListener("pointerdown", touch, true);

  // Hide the mouse pointer when it's idle.
  let hideTimer;
  document.addEventListener("mousemove", () => {
    document.body.style.cursor = "default";
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { document.body.style.cursor = "none"; }, 3000);
  });
  window.addEventListener("resize", () => render());
}

// "+N more" in month view: every event that day in a list; tap one for details, or add one.
let dayListDate = null;
function openDayList(day) {
  dayListDate = day;
  $("#day-title").textContent = day.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  $("#day-list").innerHTML = agendaItems(eventsOn(day), new Date());
  $("#day-dialog").showModal();
}
function wireDayList(canAdd, touch) {
  const dlg = $("#day-dialog");
  $("#day-add").hidden = !canAdd;
  $("#day-close").onclick = () => dlg.close();
  $("#day-add").onclick = () => { dlg.close(); openAddEvent(dayListDate); };
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) { dlg.close(); return; }
    const el = e.target.closest("[data-ev]");
    const ev = el && state.events[Number(el.dataset.ev)];
    if (!ev) return;
    touch();
    dlg.close();
    openEventDetails(ev);
  });
}

function startRotation() {
  const d = state.config.display || {};
  if (!d.rotateViews) return;
  const order = ["month", "week", "agenda"];
  setInterval(() => {
    if (addEventOpen() || Date.now() - state.lastInteraction < 120000) return;
    state.view = order[(order.indexOf(state.view) + 1) % order.length];
    state.anchor = state.today;
    render();
  }, (d.rotateSeconds || 60) * 1000);
}

export function showToast(text, kind = "") {
  const t = $("#toast");
  t.textContent = text;
  t.className = "toast show " + kind;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { t.className = "toast"; }, 5000);
}

async function main() {
  await loadConfig();
  const helpers = { addDays, startOfDay, ymd, sameDay, startOfWeek };
  setupAddEvent({ state, reload: loadCalendars, toast: showToast, helpers });
  setupTasks({ state, toast: showToast, helpers });
  setupEventDetails({ state, reload: loadCalendars, toast: showToast, helpers: { esc, fmtTime } });
  setupWeather({ esc, fmtTime, ymd, touch: () => { state.lastInteraction = Date.now(); } }, !!state.config.weatherEnabled);
  wireControls();
  if (new URLSearchParams(location.search).has("connected")) {
    history.replaceState(null, "", "/");
    showToast("Google Calendar connected ✓", "good");
  }
  tick();
  state.reloadAt = nextReloadAt(state.config.display?.nightlyReload);
  setInterval(tick, 1000);
  await loadCalendars();
  loadTasks();
  loadWeather();
  setInterval(loadTasks, 2 * 60000);
  const mins = Math.max(2, state.config.display?.refreshMinutes || 10);
  // Google calendars come straight from Google's API, so check them often (phone changes show within ~2 minutes).
  const hasGoogle = state.config.calendars.some((c) => c.writable);
  setInterval(loadCalendars, (hasGoogle ? 2 : mins) * 60000);
  setInterval(loadWeather, 30 * 60000);
  startRotation();
}

main().catch((e) => {
  const hint = /typo/.test(e.message) ? "Fix config.json, then reload this page." : "Is server.py running?";
  document.body.innerHTML = `<p style="padding:2rem;font-size:1.5rem;line-height:1.5">Calendar failed to start:<br>${esc(e.message)}<br><br>${hint}</p>`;
  setTimeout(() => location.reload(), 30000);
  console.error(e);
});
