// OpenWall Calendar: a big built-in touch keyboard for text boxes in dialogs.
// (The Pi's own on-screen keyboard is unreliable in a full-screen browser.)

export function useOnScreenKeyboard(config) {
  const mode = config?.display?.onScreenKeyboard ?? "auto";
  if (mode === "always" || mode === true) return true;
  if (mode === "off" || mode === false) return false;
  return navigator.maxTouchPoints > 0 || matchMedia("(any-pointer: coarse)").matches;
}

const ROWS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l", "'"],
  ["⇧", "z", "x", "c", "v", "b", "n", "m", ",", ".", "⌫"],
  ["&", "-", "space", "!", "?", "Next"],
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Wire a keyboard (inside `osk`) to the given text inputs. "Next" moves between them.
export function attachKeyboard(osk, inputs) {
  let target = inputs[0];
  let shift = true;
  const paint = () => {
    osk.classList.toggle("shift", shift);
    osk.querySelector('[data-key="⇧"]')?.classList.toggle("active", shift);
  };
  osk.innerHTML = ROWS.map((row) => `<div class="osk-row">${row.map((k) =>
    `<button type="button" tabindex="-1" data-key="${esc(k)}" class="${k.length > 1 ? "wide k-" + (k === "space" ? "space" : "fn") : ""}">${k === "space" ? "" : esc(k)}</button>`).join("")}</div>`).join("");

  for (const input of inputs) {
    input.setAttribute("inputmode", "none"); // keep the system keyboard from popping up too
    input.addEventListener("focus", () => { target = input; shift = !input.value; paint(); });
  }
  // pointerdown + preventDefault keeps the text box focused while typing.
  osk.addEventListener("pointerdown", (e) => {
    const b = e.target.closest("button[data-key]");
    if (!b) return;
    e.preventDefault();
    press(b.dataset.key);
  });

  function press(key) {
    const input = target;
    if (document.activeElement !== input) input.focus();
    const s = input.selectionStart ?? input.value.length, e = input.selectionEnd ?? s;
    if (key === "⌫") {
      if (s === e && s > 0) input.setRangeText("", s - 1, s, "end");
      else input.setRangeText("", s, e, "end");
      if (!input.value) { shift = true; paint(); }
    } else if (key === "⇧") {
      shift = !shift; paint(); return;
    } else if (key === "Next") {
      inputs[(inputs.indexOf(input) + 1) % inputs.length].focus();
      return;
    } else {
      let ch = key === "space" ? " " : key;
      if (shift && ch.length === 1) { ch = ch.toUpperCase(); shift = false; paint(); }
      if (input.value.length + ch.length > (input.maxLength > 0 ? input.maxLength : 300)) return;
      input.setRangeText(ch, s, e, "end");
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  paint();
}
