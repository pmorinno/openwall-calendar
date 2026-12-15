// OpenWall Calendar: the Tasks section (Google Tasks).
// Tap an open task, pick who did it, and it's checked off in that person's color.
// Tap a finished task to undo it.

import { attachKeyboard, useOnScreenKeyboard } from "./keyboard.js";

const $ = (sel) => document.querySelector(sel);
let ctx = null;
let data = null; // last /api/tasks answer
let pending = null; // the task waiting for "who did it?"
let newDue = "today";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function setupTasks(context) {
  ctx = context;
  const cfg = ctx.state.config;
  $("#tasks-section").hidden = !cfg.tasksEnabled;
  if (!cfg.tasksEnabled) return;

  $("#task-list").addEventListener("click", (e) => {
    const li = e.target.closest("[data-task]");
    if (li) tap(li.dataset.task);
  });
  $("#btn-add-task").onclick = openAddTask;

  const who = $("#who-dialog");
  who.addEventListener("click", (e) => { if (e.target === who) who.close(); });
  $("#who-cancel").onclick = () => who.close();

  const add = $("#task-dialog");
  add.addEventListener("click", (e) => { if (e.target === add) add.close(); });
  $("#t-cancel").onclick = () => add.close();
  $("#task-form").addEventListener("submit", (e) => { e.preventDefault(); saveTask(); });
  for (const b of document.querySelectorAll("[data-due]")) b.onclick = () => pickDue(b.dataset.due);
  if (useOnScreenKeyboard(cfg)) attachKeyboard($("#t-osk"), [$("#t-title")]);
  else $("#t-osk").hidden = true;

  for (const dlg of [who, add]) {
    for (const ev of ["pointerdown", "input", "keydown"]) {
      dlg.addEventListener(ev, () => { ctx.state.lastInteraction = Date.now(); }, true);
    }
  }
}

export async function loadTasks() {
  if (!ctx?.state.config.tasksEnabled) return;
  try {
    data = await (await fetch("/api/tasks")).json();
  } catch (e) {
    data = data ? { ...data, status: "stale: can't reach the calendar server" } : { enabled: true, needs: "Can't reach the calendar server" };
  }
  renderTasks();
}

// ---------- drawing ----------
function personColor(name) {
  const p = (ctx.state.config.people || []).find((x) => x.name === name);
  return p ? p.color : "var(--muted)";
}

function dayLabel(ymd) {
  const { ymd: toYmd, addDays } = ctx.helpers;
  const today = toYmd(ctx.state.today);
  if (ymd < today) return { text: "Overdue", cls: "overdue" };
  if (ymd === today) return { text: "Today", cls: "" };
  if (ymd === toYmd(addDays(ctx.state.today, 1))) return { text: "Tomorrow", cls: "" };
  const d = new Date(ymd + "T12:00:00");
  return { text: d.toLocaleDateString([], { weekday: "short" }), cls: "" };
}

export function renderTasks() {
  const box = $("#task-list");
  if (!ctx || !box || !ctx.state.config.tasksEnabled) return;
  const listName = data?.list && data.list !== "@default" ? data.list : "Tasks";
  $("#tasks-title").textContent = listName;
  if (!data) { box.innerHTML = ""; return; }
  if (data.needs) {
    box.innerHTML = `<li class="task-note">${esc(data.needs)}</li>`;
    $("#btn-add-task").hidden = true;
    return;
  }
  $("#btn-add-task").hidden = false;

  const { ymd, addDays, startOfWeek } = ctx.helpers;
  const today = ymd(ctx.state.today);
  const weekEnd = ymd(addDays(startOfWeek(ctx.state.today), 6));
  const tasks = data.tasks || [];
  // Open: overdue, today, no date, then the rest of this week. Done: finished today.
  const rank = (t) => (!t.due ? 2 : t.due < today ? 0 : t.due === today ? 1 : 3);
  const open = tasks.filter((t) => !t.done && (!t.due || t.due <= weekEnd))
    .sort((a, b) => rank(a) - rank(b) || (a.due || "").localeCompare(b.due || "") || a.title.localeCompare(b.title));
  const done = tasks.filter((t) => t.done && t.completed && ymd(new Date(t.completed)) === today)
    .sort((a, b) => b.completed.localeCompare(a.completed)); // newest first, so a fresh tick is always visible

  if (!open.length && !done.length) {
    box.innerHTML = `<li class="task-note">All done 🎉</li>`;
    return;
  }
  box.innerHTML = open.map((t) => {
    const label = t.due ? dayLabel(t.due) : null;
    return `<li class="task" data-task="${esc(t.id)}"><span class="tick"></span>
      <span class="ttl">${esc(t.title)}</span>${label && label.text !== "Today" ? `<span class="tmeta ${label.cls}">${label.text}</span>` : ""}</li>`;
  }).join("") + done.map((t) => {
    const c = t.doneBy ? personColor(t.doneBy) : "var(--muted)";
    return `<li class="task done" data-task="${esc(t.id)}"><span class="tick" style="--p:${esc(c)}">✓</span>
      <span class="ttl">${esc(t.title)}</span>${t.doneBy ? `<span class="tmeta who" style="color:${esc(c)}">${esc(t.doneBy)}</span>` : ""}</li>`;
  }).join("");

  // Show what fits. Trim the open list first (from the bottom) so today's
  // finished tasks, with their colored checks, stay on screen.
  requestAnimationFrame(() => {
    let hidden = 0;
    const openItems = [...box.querySelectorAll(".task:not(.done)")];
    const doneItems = [...box.querySelectorAll(".task.done")];
    const over = () => box.scrollHeight > box.clientHeight;
    while (over() && openItems.length > 1) { openItems.pop().remove(); hidden++; }
    while (over() && doneItems.length > 1) { doneItems.pop().remove(); hidden++; }
    if (hidden) {
      const lastOpen = openItems[openItems.length - 1];
      const note = `<li class="task-note">+${hidden} more</li>`;
      if (lastOpen) lastOpen.insertAdjacentHTML("afterend", note); else box.insertAdjacentHTML("beforeend", note);
      if (over() && openItems.length > 1) { openItems.pop().remove(); box.querySelector(".task-note").textContent = `+${hidden + 1} more`; }
    }
  });
}

// ---------- checking off ----------
function tap(id) {
  const t = (data?.tasks || []).find((x) => x.id === id);
  if (!t) return;
  ctx.state.lastInteraction = Date.now();
  const people = ctx.state.config.people || [];
  if (t.done) {
    showWho(t, `Mark “${t.title}” as not done?`,
      `<button type="button" class="primary big" data-undo="1">Yes, not done</button>`);
  } else if (people.length > 1) {
    showWho(t, `Who did “${t.title}”?`, people.map((p) =>
      `<button type="button" class="big person" data-person="${esc(p.name)}" style="--p:${esc(p.color)}">✓ ${esc(p.name)}</button>`).join(""));
  } else {
    finish(t, people[0]?.name || null, false);
  }
}

function showWho(task, question, buttons) {
  pending = task;
  $("#who-question").textContent = question;
  const box = $("#who-buttons");
  box.innerHTML = buttons;
  for (const b of box.querySelectorAll("button")) {
    b.onclick = () => { $("#who-dialog").close(); finish(pending, b.dataset.person || null, Boolean(b.dataset.undo)); };
  }
  $("#who-dialog").showModal();
}

async function finish(task, person, undo) {
  // Show the change straight away; put it back if Google says no.
  const before = { ...task };
  Object.assign(task, undo
    ? { done: false, completed: null, doneBy: null }
    : { done: true, completed: new Date().toISOString(), doneBy: person });
  renderTasks();
  const res = await post("/api/tasks/done", { id: task.id, person, undo });
  if (res.ok) {
    Object.assign(task, res.data.task);
    renderTasks();
    if (!undo) ctx.toast(person ? `Nice work, ${person}! ✓` : "Done ✓", "good");
  } else {
    Object.assign(task, before);
    renderTasks();
    ctx.toast(res.error, "bad");
  }
}

// ---------- adding ----------
function pickDue(which) {
  newDue = which;
  for (const b of document.querySelectorAll("[data-due]")) b.classList.toggle("active", b.dataset.due === which);
}

function openAddTask() {
  ctx.state.lastInteraction = Date.now();
  $("#task-form").reset();
  $("#t-error").textContent = "";
  pickDue("today");
  $("#task-dialog").showModal();
  $("#t-title").focus();
}

async function saveTask() {
  const title = $("#t-title").value.trim();
  if (!title) { $("#t-error").textContent = "Please give the task a name."; return; }
  const { ymd, addDays, startOfWeek } = ctx.helpers;
  const due = { today: ymd(ctx.state.today), tomorrow: ymd(addDays(ctx.state.today, 1)),
    week: ymd(addDays(startOfWeek(ctx.state.today), 6)), none: null }[newDue];
  const btn = $("#t-save");
  btn.disabled = true;
  const res = await post("/api/tasks", { title, due });
  btn.disabled = false;
  if (!res.ok) { $("#t-error").textContent = res.error; return; }
  $("#task-dialog").close();
  if (data?.tasks) data.tasks.push(res.data.task);
  renderTasks();
  ctx.toast(`Added “${title}”`, "good");
}

async function post(url, body) {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, data: d } : { ok: false, error: d.error || "Couldn't reach Google Tasks." };
  } catch (e) {
    return { ok: false, error: "Can't reach the calendar server." };
  }
}
