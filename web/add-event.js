// OpenWall Calendar: the "Add event" form, with a built-in touch keyboard.
// Saves through server.py to Google Calendar, so new events reach everyone's phones.

import { attachKeyboard, useOnScreenKeyboard as oskWanted } from "./keyboard.js";

const $ = (sel) => document.querySelector(sel);
let ctx = null;
let selectedCal = null;
let editing = null; // the event being edited, or null when adding

// True while any dialog (add event, add task, who-did-it) is on screen.
export function addEventOpen() {
  return Boolean(document.querySelector("dialog[open]"));
}
const useOnScreenKeyboard = () => oskWanted(ctx.state.config);

export function setupAddEvent(context) {
  ctx = context;
  const dlg = $("#add-dialog");
  buildTimePicker($("#f-start"), "start");
  buildTimePicker($("#f-end"), "end");

  $("#f-cancel").onclick = () => dlg.close();
  dlg.addEventListener("cancel", () => dlg.close());
  // Tapping the dimmed area outside the form closes it.
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  $("#add-form").addEventListener("submit", (e) => { e.preventDefault(); save(); });

  for (const b of document.querySelectorAll("[data-quick]")) {
    b.onclick = () => { setDate(ctx.helpers.addDays(ctx.state.today, Number(b.dataset.quick))); };
  }
  $("#f-date").addEventListener("change", () => {
    if ($("#f-enddate").value < $("#f-date").value) $("#f-enddate").value = $("#f-date").value;
    markQuick();
  });
  $("#f-allday").addEventListener("change", syncAllDay);

  // Any touch in the form counts as someone using the screen.
  for (const ev of ["pointerdown", "input", "change", "keydown"]) {
    dlg.addEventListener(ev, () => { ctx.state.lastInteraction = Date.now(); }, true);
  }

  if (useOnScreenKeyboard()) attachKeyboard($("#osk"), [$("#f-title"), $("#f-loc")]);
}

// Edit an existing Google event: the same form, filled in. It stays on its own calendar.
export function openEditEvent(ev) {
  openAddEvent(ev.start, ev);
}

export function openAddEvent(date, ev = null) {
  const dlg = $("#add-dialog");
  if (dlg.open) return;
  editing = ev;
  const cfg = ctx.state.config;
  const writable = cfg.calendars.map((c, i) => ({ ...c, index: i }))
    .filter((c) => c.writable && (!ev || c.index === ev.calIndex));
  const g = cfg.google || {};

  // Explain what's missing instead of showing a form that can't save.
  let setup = "";
  if (!g.configured) {
    setup = `<p><strong>Google isn't set up yet.</strong> To add events from the wall, follow
      “Adding events from the wall” in the README (about 10 minutes, once).</p>`;
  } else if (!writable.length) {
    setup = `<p><strong>Almost there.</strong> In <code>config.json</code>, add a <code>"googleCalendarId"</code>
      to each calendar you want to add events to (use <code>"primary"</code> for your main calendar).</p>`;
  } else if (!g.signedIn) {
    setup = `<p><strong>${g.problem ? esc(g.problem) : "Connect your Google account to add events."}</strong></p>
      <p>Sign in from a browser on the computer that runs the calendar (Google sends you back to this computer).</p>
      ${matchMedia("(any-pointer: fine)").matches
        ? `<p><a class="button primary" href="/auth/google/start">Connect Google Calendar</a></p>`
        : `<p>This screen has no keyboard or mouse, so it can't open Google's sign-in page safely. Plug in a
           keyboard and mouse and reload, or sign in on a laptop and copy <code>google-token.json</code> here
           (see the README).</p>`}`;
  }
  $("#add-setup").innerHTML = setup;
  $("#add-setup").hidden = !setup;
  $("#add-fields").hidden = Boolean(setup);
  $("#f-save").hidden = Boolean(setup);
  $("#osk").hidden = Boolean(setup) || !useOnScreenKeyboard();
  $("#f-cancel").textContent = setup ? "Close" : "Cancel";

  $("#add-heading").textContent = ev ? "Edit event" : "Add event";
  $("#f-note").textContent = ev?.recurring ? "This repeats: changes apply only to this day's event." : "";
  $("#f-note").hidden = !ev?.recurring;
  if (!setup) {
    $("#add-form").reset();
    for (const o of document.querySelectorAll("#add-dialog option[data-extra]")) o.remove();
    $("#f-error").textContent = "";
    $("#f-cals").innerHTML = writable.map((c) =>
      `<button type="button" data-cal="${c.index}" style="--c:${esc(c.color)}"><i></i>${esc(c.name)}</button>`).join("");
    for (const b of $("#f-cals").querySelectorAll("button")) b.onclick = () => pickCalendar(Number(b.dataset.cal));
    const remembered = Number(localStorage.getItem("openwall.lastCalendar"));
    pickCalendar(writable.some((c) => c.index === remembered) ? remembered : writable[0].index);

    setDate(date || ctx.state.today);
    if (ev) {
      $("#f-title").value = ev.title;
      $("#f-loc").value = ev.location || "";
      $("#f-allday").checked = ev.allDay;
      if (ev.allDay) {
        $("#f-enddate").value = ctx.helpers.ymd(ctx.helpers.addDays(ev.end, -1)); // Google's all-day end is the day after
        if ($("#f-enddate").value < $("#f-date").value) $("#f-enddate").value = $("#f-date").value;
        setTime("start", 9, 0);
        setTime("end", 10, 0);
      } else {
        setTime("start", ev.start.getHours(), ev.start.getMinutes());
        setTime("end", ev.end.getHours(), ev.end.getMinutes());
      }
    } else {
      const now = new Date();
      const startH = sameDayAs(date, now) ? Math.min(now.getHours() + 1, 23) : 9;
      setTime("start", startH, 0);
      setTime("end", Math.min(startH + 1, 23), startH === 23 ? 45 : 0);
    }
    syncAllDay();
  }
  dlg.showModal();
  if (!setup) $("#f-title").focus();
}

// ---------- form pieces ----------
function sameDayAs(a, b) { return a && ctx.helpers.sameDay(a, b); }

function setDate(d) {
  $("#f-date").value = ctx.helpers.ymd(d);
  if (!$("#f-enddate").value || $("#f-enddate").value < $("#f-date").value) $("#f-enddate").value = $("#f-date").value;
  markQuick();
}
function markQuick() {
  for (const b of document.querySelectorAll("[data-quick]")) {
    b.classList.toggle("active", $("#f-date").value === ctx.helpers.ymd(ctx.helpers.addDays(ctx.state.today, Number(b.dataset.quick))));
  }
}

function pickCalendar(index) {
  selectedCal = index;
  for (const b of $("#f-cals").querySelectorAll("button")) b.classList.toggle("active", Number(b.dataset.cal) === index);
}

function syncAllDay() {
  const all = $("#f-allday").checked;
  $("#time-row").hidden = all;
  $("#enddate-row").hidden = !all;
  if (all && $("#f-enddate").value < $("#f-date").value) $("#f-enddate").value = $("#f-date").value;
}

function use24() { return Boolean(ctx.state.config.display?.use24Hour); }

function buildTimePicker(box, which) {
  const hours = use24()
    ? [...Array(24).keys()].map((h) => `<option value="${h}">${String(h).padStart(2, "0")}</option>`)
    : [12, ...Array.from({ length: 11 }, (_, i) => i + 1)].map((h) => `<option value="${h % 12}">${h}</option>`);
  const mins = ["00", "15", "30", "45"].map((m) => `<option value="${Number(m)}">${m}</option>`);
  box.innerHTML = `<select data-part="h" aria-label="${which} hour">${hours.join("")}</select><span>:</span>
    <select data-part="m" aria-label="${which} minutes">${mins.join("")}</select>
    ${use24() ? "" : `<select data-part="ap" aria-label="${which} am or pm"><option value="0">AM</option><option value="12">PM</option></select>`}`;
  box.addEventListener("change", () => {
    if (which !== "start") return;
    // Moving the start keeps the event one hour long unless the end is already later.
    const [sh, sm] = getTime("start"), [eh, em] = getTime("end");
    if (eh * 60 + em <= sh * 60 + sm) setTime("end", Math.min(sh + 1, 23), sh === 23 ? 45 : sm);
  });
}

function setTime(which, h, m) {
  const box = which === "start" ? $("#f-start") : $("#f-end");
  if (use24()) box.querySelector('[data-part="h"]').value = String(h);
  else {
    box.querySelector('[data-part="h"]').value = String(h % 12);
    box.querySelector('[data-part="ap"]').value = h >= 12 ? "12" : "0";
  }
  // Keep odd minutes (e.g. 10:10) from events made elsewhere instead of rounding them.
  const sel = box.querySelector('[data-part="m"]');
  if (![...sel.options].some((o) => Number(o.value) === m)) {
    const opt = new Option(String(m).padStart(2, "0"), String(m));
    opt.dataset.extra = "1";
    const after = [...sel.options].find((o) => Number(o.value) > m);
    sel.insertBefore(opt, after || null);
  }
  sel.value = String(m);
}

function getTime(which) {
  const box = which === "start" ? $("#f-start") : $("#f-end");
  let h = Number(box.querySelector('[data-part="h"]').value);
  if (!use24()) h += Number(box.querySelector('[data-part="ap"]').value);
  return [h, Number(box.querySelector('[data-part="m"]').value)];
}
const hhmm = ([h, m]) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

// ---------- saving ----------
async function save() {
  const err = $("#f-error");
  const title = $("#f-title").value.trim();
  if (!title) { err.textContent = "Please give the event a name."; $("#f-title").focus(); return; }
  const allDay = $("#f-allday").checked;
  const payload = {
    id: editing ? editing.id : undefined,
    calendar: selectedCal,
    title,
    location: $("#f-loc").value.trim(),
    date: $("#f-date").value,
    allDay,
    endDate: allDay ? $("#f-enddate").value : undefined,
    startTime: allDay ? undefined : hhmm(getTime("start")),
    endTime: allDay ? undefined : hhmm(getTime("end")),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const btn = $("#f-save");
  btn.disabled = true;
  btn.textContent = "Saving…";
  err.textContent = "";
  try {
    const res = await fetch(editing ? "/api/events/update" : "/api/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.needsSignIn) { $("#add-dialog").close(); ctx.state.config.google.signedIn = false; ctx.state.config.google.problem = data.error; openAddEvent(); return; }
      err.textContent = data.error || "Couldn't save. Please try again.";
      return;
    }
    if (!editing) localStorage.setItem("openwall.lastCalendar", String(selectedCal));
    const wasEditing = Boolean(editing);
    $("#add-dialog").close();
    const calName = ctx.state.config.calendars[selectedCal]?.name || "calendar";
    const day = new Date(payload.date + "T12:00:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
    ctx.toast(wasEditing ? `Saved changes to “${title}”` : `Added “${title}” to ${calName} on ${day}`, "good");
    ctx.reload();
  } catch (e) {
    err.textContent = "Can't reach the calendar server. Is it still running?";
  } finally {
    btn.disabled = false;
    btn.textContent = "Save";
  }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
