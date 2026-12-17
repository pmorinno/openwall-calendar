// Weather: the top-bar summary, the sidebar strip, and the full weather screen
// (swipe left on the calendar to open it, swipe right or tap "Calendar" to go back).

const $ = (sel) => document.querySelector(sel);
let H = null; // helpers from app.js: { esc, fmtTime, ymd, touch }
let data = null;
let fetchedAt = null;
let enabled = false;

const WX = [
  [[0], "☀️", "Clear"], [[1], "🌤️", "Mostly clear"], [[2], "⛅", "Partly cloudy"], [[3], "☁️", "Cloudy"],
  [[45, 48], "🌫️", "Fog"], [[51, 53, 55, 56, 57], "🌦️", "Drizzle"], [[61, 63, 65, 66, 67, 80, 81, 82], "🌧️", "Rain"],
  [[71, 73, 75, 77, 85, 86], "❄️", "Snow"], [[95, 96, 99], "⛈️", "Thunderstorms"],
];
function wx(code, isDay = 1) {
  const hit = WX.find(([codes]) => codes.includes(code)) || [[], "🌡️", ""];
  if (!isDay && code === 0) return ["🌙", "Clear"];
  if (!isDay && (code === 1 || code === 2)) return ["☁️", hit[2]];
  return [hit[1], hit[2]];
}
const round = (n) => (n == null || isNaN(n) ? "–" : Math.round(n));
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const compass = (deg) => (deg == null ? "" : COMPASS[Math.round(deg / 22.5) % 16]);
function uvLabel(uv) {
  if (uv == null) return "";
  return uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme";
}
// Open-Meteo gives local times without a zone ("2026-12-16T07:13"); the browser reads them as local time.
const localTime = (s) => (s ? H.fmtTime(new Date(s)) : "–");

function activeAlerts() {
  const now = Date.now();
  return (data?.alerts || []).filter((a) => {
    const end = a.ends || a.expires;
    return !end || new Date(end).getTime() > now;
  });
}

export function setupWeather(helpers, isEnabled) {
  H = helpers;
  enabled = isEnabled;
  if (!enabled) return;
  $("#weather-now").addEventListener("click", () => { H.touch(); showPage("weather"); });
  $("#forecast-wrap").addEventListener("click", () => { H.touch(); showPage("weather"); });
  $("#btn-wx-back").addEventListener("click", () => { H.touch(); showPage("calendar"); });
  $("#wp-alerts").addEventListener("click", (e) => {
    const a = e.target.closest(".wp-alert");
    if (a) a.classList.toggle("open");
  });
  wireSwipe();
}

export async function loadWeather() {
  if (!enabled) return;
  try {
    const w = await (await fetch("/api/weather")).json();
    if (w && w.current) { data = w; fetchedAt = new Date(); }
  } catch (e) { /* keep the last weather */ }
  renderWeather();
}

export function weatherPageOpen() {
  return !$("#weather-page").hidden;
}

export function showPage(name) {
  const toWeather = name === "weather";
  if (toWeather && !data) return;
  if (toWeather === weatherPageOpen()) return;
  const cal = $("main.layout"), page = $("#weather-page");
  cal.hidden = toWeather;
  page.hidden = !toWeather;
  const shown = toWeather ? page : cal;
  shown.classList.remove("enter-right", "enter-left");
  void shown.offsetWidth; // restart the slide animation
  shown.classList.add(toWeather ? "enter-right" : "enter-left");
  if (toWeather) renderPage();
}

// Horizontal swipes anywhere (touch or mouse drag): left opens weather, right goes back.
function wireSwipe() {
  let start = null;
  document.addEventListener("pointerdown", (e) => {
    start = null;
    if (document.querySelector("dialog[open]")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY, t: Date.now() };
  }, true);
  document.addEventListener("pointercancel", () => { start = null; }, true);
  document.addEventListener("pointerup", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y, dt = Date.now() - start.t;
    start = null;
    const min = Math.max(80, window.innerWidth * 0.06);
    if (dt > 1200 || Math.abs(dx) < min || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    const open = weatherPageOpen();
    if (dx < 0 && !open && data) showPage("weather");
    else if (dx > 0 && open) showPage("calendar");
    else return;
    // A swipe that starts and ends on one calendar day would also count as a tap ("add event"): swallow that click.
    const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    document.addEventListener("click", eat, true);
    setTimeout(() => document.removeEventListener("click", eat, true), 400);
  }, true);
}

function renderWeather() {
  const box = $("#weather-now"), fbox = $("#forecast-wrap");
  const w = data;
  if (!w || !w.current) { box.hidden = true; fbox.hidden = true; return; }
  const { esc } = H;
  const [icon, desc] = wx(w.current.weather_code, w.current.is_day);
  const unit = (w.current_units?.temperature_2m || "°").replace(/[CF]$/, "");
  const hi = round(w.daily.temperature_2m_max[0]), lo = round(w.daily.temperature_2m_min[0]);
  const alerts = activeAlerts();
  const alertLine = alerts.length ? `<br><span class="wx-alert">⚠️ ${esc(alerts[0].event)}${alerts.length > 1 ? ` +${alerts.length - 1}` : ""}</span>` : "";
  box.innerHTML = `<span class="wx-icon">${icon}</span><span>${round(w.current.temperature_2m)}${unit}</span>
    <span class="wx-desc">${esc(desc)}<br>H ${hi}° · L ${lo}°${alertLine}</span><span class="wx-more" aria-hidden="true">&#8250;</span>`;
  box.hidden = false;
  box.classList.toggle("has-alert", alerts.length > 0);
  const days = w.daily.time.slice(1, 6).map((t, i) => {
    const d = new Date(t + "T12:00:00");
    const [fi] = wx(w.daily.weather_code[i + 1]);
    return `<div><div class="fd">${d.toLocaleDateString([], { weekday: "short" })}</div><div class="fi">${fi}</div>
      <div class="ft">${round(w.daily.temperature_2m_max[i + 1])}° <span>${round(w.daily.temperature_2m_min[i + 1])}°</span></div></div>`;
  });
  $("#forecast").innerHTML = days.join("");
  fbox.hidden = false;
  if (weatherPageOpen()) renderPage();
}

function renderPage() {
  const w = data;
  if (!w) return;
  const { esc } = H;
  const c = w.current, d = w.daily, h = w.hourly;
  const unit = (w.current_units?.temperature_2m || "°").replace(/[CF]$/, "");
  const speed = (w.current_units?.wind_speed_10m || "").replace("mp/h", "mph").replace("km/h", "km/h");
  const rainUnit = w.daily_units?.precipitation_sum === "inch" ? "in" : (w.daily_units?.precipitation_sum || "");
  const [icon, desc] = wx(c.weather_code, c.is_day);

  // ----- alerts -----
  const alerts = activeAlerts();
  $("#wp-alerts").innerHTML = alerts.map((a) => {
    const end = a.ends || a.expires;
    const until = end ? `until ${new Date(end).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "";
    const sev = (a.severity || "").toLowerCase();
    const body = [a.description, a.instruction].filter(Boolean).join("\n\n");
    return `<div class="wp-alert sev-${esc(sev)}"><div class="wp-alert-head"><strong>⚠️ ${esc(a.event)}</strong>
      <span>${esc(until)}</span><span class="wp-alert-more">tap for details</span></div>
      <div class="wp-alert-body">${esc(body).replace(/\n/g, "<br>")}</div></div>`;
  }).join("");

  // ----- now -----
  const rainToday = d.precipitation_probability_max?.[0];
  const rainAmt = d.precipitation_sum?.[0];
  const tiles = [
    ["Feels like", `${round(c.apparent_temperature)}${unit}`],
    ["Wind", `${round(c.wind_speed_10m)} ${esc(speed)} ${compass(c.wind_direction_10m)}`, c.wind_gusts_10m ? `gusts ${round(c.wind_gusts_10m)}` : ""],
    ["Humidity", `${round(c.relative_humidity_2m)}%`],
    ["UV index", `${round(c.uv_index)}`, `${uvLabel(c.uv_index)} · max ${round(d.uv_index_max?.[0])} today`],
    ["Rain today", `${round(rainToday)}%`, rainAmt ? `${rainAmt.toFixed(2)} ${rainUnit}` : ""],
    ["Sun", `↑ ${localTime(d.sunrise?.[0])}`, `↓ ${localTime(d.sunset?.[0])}`],
  ];
  $("#wp-now").innerHTML = `
    <div class="wp-big"><span class="wp-big-icon">${icon}</span><span class="wp-big-temp">${round(c.temperature_2m)}${unit}</span></div>
    <div class="wp-desc">${esc(desc)}</div>
    <div class="wp-hilo">High ${round(d.temperature_2m_max[0])}° · Low ${round(d.temperature_2m_min[0])}°</div>
    <div class="wp-tiles">${tiles.map(([k, v, sub]) =>
      `<div class="wp-tile"><div class="k">${k}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ""}</div>`).join("")}</div>`;

  // ----- next 24 hours, every 2 hours, starting this hour -----
  const now = new Date();
  const key = `${H.ymd(now)}T${String(now.getHours()).padStart(2, "0")}`;
  let i0 = h.time.findIndex((t) => t.startsWith(key));
  if (i0 < 0) i0 = Math.max(0, h.time.findIndex((t) => t >= c.time.slice(0, 13)));
  const hours = [];
  for (let k = 0; k < 12 && i0 + k * 2 < h.time.length; k++) {
    const i = i0 + k * 2;
    const t = new Date(h.time[i]);
    const label = k === 0 ? "Now" : t.toLocaleTimeString([], { hour: "numeric" }).replace(":00", "");
    const [hi] = wx(h.weather_code[i], h.is_day[i]);
    const p = h.precipitation_probability[i];
    hours.push(`<div class="wp-hour"><div class="t">${esc(label)}</div><div class="i">${hi}</div>
      <div class="v">${round(h.temperature_2m[i])}°</div><div class="p">${p >= 10 ? `💧${p}%` : "&nbsp;"}</div></div>`);
  }
  $("#wp-hours").innerHTML = hours.join("");

  // ----- 10 days with a low→high range bar -----
  const lows = d.temperature_2m_min, highs = d.temperature_2m_max;
  const min = Math.min(...lows), max = Math.max(...highs), span = Math.max(1, max - min);
  $("#wp-days").innerHTML = d.time.map((t, i) => {
    const day = new Date(t + "T12:00:00");
    const name = i === 0 ? "Today" : day.toLocaleDateString([], { weekday: "short", month: "numeric", day: "numeric" });
    const [di, dd] = wx(d.weather_code[i]);
    const p = d.precipitation_probability_max?.[i];
    const left = ((lows[i] - min) / span) * 100, width = Math.max(4, ((highs[i] - lows[i]) / span) * 100);
    return `<div class="wp-day${i === 0 ? " today" : ""}"><span class="n">${esc(name)}</span><span class="i" title="${esc(dd)}">${di}</span>
      <span class="p">${p >= 10 ? `💧${p}%` : ""}</span><span class="lo">${round(lows[i])}°</span>
      <span class="bar"><i style="left:${left}%;width:${width}%"></i></span><span class="hi">${round(highs[i])}°</span></div>`;
  }).join("");

  const updated = w.status && w.status !== "ok" ? "Offline – showing the last forecast" : `Updated ${H.fmtTime(fetchedAt)}`;
  $("#wp-updated").textContent = updated;
}
