// Tap an event: see its details, and delete it if it lives on a Google calendar the wall can change.

import { openEditEvent } from "./add-event.js";

const $ = (sel) => document.querySelector(sel);
let ctx = null; // { state, reload, toast, helpers: { esc, fmtTime } }
let current = null;

export function setupEventDetails(context) {
  ctx = context;
  const dlg = $("#event-dialog");
  $("#ev-close").addEventListener("click", () => dlg.close());
  $("#ev-delete").addEventListener("click", () => confirmMode(true));
  $("#ev-edit").addEventListener("click", () => { const ev = current; dlg.close(); openEditEvent(ev); });
  $("#ev-keep").addEventListener("click", () => confirmMode(false));
  $("#ev-yes").addEventListener("click", doDelete);
  // Tap outside the box to close.
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
}

function canDelete(ev) {
  const cal = ctx.state.config.calendars[ev.calIndex];
  return Boolean(ev.id && cal && cal.writable);
}

function whenText(ev) {
  const { fmtTime } = ctx.helpers;
  const long = { weekday: "long", month: "long", day: "numeric" };
  const short = { weekday: "short", month: "short", day: "numeric" };
  if (ev.allDay) {
    const last = new Date(ev.end.getTime() - 86400000); // Google's all-day end is the day after
    return last > ev.start
      ? `${ev.start.toLocaleDateString([], short)} – ${last.toLocaleDateString([], short)} · All day`
      : `${ev.start.toLocaleDateString([], long)} · All day`;
  }
  if (ev.start.toDateString() === ev.end.toDateString()) {
    return `${ev.start.toLocaleDateString([], long)} · ${fmtTime(ev.start)} – ${fmtTime(ev.end)}`;
  }
  return `${ev.start.toLocaleDateString([], short)}, ${fmtTime(ev.start)} – ${ev.end.toLocaleDateString([], short)}, ${fmtTime(ev.end)}`;
}

export function openEventDetails(ev) {
  current = ev;
  const { esc } = ctx.helpers;
  $("#ev-dot").style.background = ev.color;
  $("#ev-calname").textContent = ev.calendar || "";
  $("#ev-title").textContent = ev.title;
  $("#ev-when").textContent = whenText(ev);
  $("#ev-loc").textContent = ev.location || "";
  $("#ev-loc").hidden = !ev.location;
  const deletable = canDelete(ev);
  $("#ev-delete").hidden = !deletable;
  // The form can't show a timed event lasting over a day; change those on a phone.
  const tooLong = !ev.allDay && ev.end - ev.start > 86400000;
  $("#ev-edit").hidden = !deletable || tooLong;
  $("#ev-note").innerHTML = deletable ? ""
    : `This calendar is read-only here. Change ${esc(ev.title.length > 40 ? "it" : "“" + ev.title + "”")} in the calendar app on your phone.`;
  $("#ev-note").hidden = deletable;
  confirmMode(false);
  $("#event-dialog").showModal();
}

function confirmMode(on) {
  $("#ev-actions").hidden = on;
  $("#ev-confirm").hidden = !on;
  if (on) {
    $("#ev-question").textContent = current?.recurring
      ? "Delete just this day's event? The rest of the repeating series stays."
      : "Delete this event? It disappears from everyone's phones too.";
  }
}

async function doDelete() {
  const ev = current;
  if (!ev) return;
  const yes = $("#ev-yes");
  yes.disabled = true;
  try {
    const r = await fetch("/api/events/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ calendar: ev.calIndex, id: ev.id }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Couldn't delete it.");
    $("#event-dialog").close();
    ctx.toast(`Deleted “${ev.title}”`, "good");
    ctx.reload();
  } catch (e) {
    ctx.toast(e.message, "bad");
    confirmMode(false);
  } finally {
    yes.disabled = false;
  }
}
