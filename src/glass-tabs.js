// The lens carries a second clipped row of icons, so the magnified content
// moves through the lens on WebKit as well as browsers with SVG backdrop filters.
export function glassTabs(nav) {
  const buttons = [...nav.querySelectorAll("button[data-tab]")];
  const lens = document.createElement("div");
  lens.className = "tab-lens";
  lens.setAttribute("aria-hidden", "true");
  const strip = document.createElement("div");
  strip.className = "lens-icons";
  for (const button of buttons) {
    const cell = document.createElement("span");
    cell.append(button.querySelector("svg").cloneNode(true));
    strip.append(cell);
  }
  lens.append(strip);
  nav.prepend(lens);
  let selected = 0;
  let gesture = null;
  let suppressClick = false;
  const paint = left => {
    nav.style.setProperty("--lens-x", left + "px");
    nav.style.setProperty("--icons-x", buttons[0].offsetLeft - left + "px");
  };
  const settle = () => {
    const button = buttons[selected];
    nav.style.setProperty("--lens-width", button.offsetWidth + "px");
    nav.style.setProperty("--icons-width", buttons.reduce((n, item) => n + item.offsetWidth, 0) + "px");
    paint(button.offsetLeft);
  };
  new ResizeObserver(settle).observe(nav);
  nav.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0) return;
    suppressClick = false;
    gesture = { id: e.pointerId, start: e.clientX, index: selected, moved: false };
  });
  nav.addEventListener("pointermove", e => {
    if (gesture?.id !== e.pointerId) return;
    if (!gesture.moved && Math.abs(e.clientX - gesture.start) < 5) return;
    gesture.moved = true;
    nav.setPointerCapture(e.pointerId);
    nav.classList.add("dragging");
    const left = e.clientX - nav.getBoundingClientRect().left - buttons[0].offsetWidth / 2;
    const x = Math.max(buttons[0].offsetLeft, Math.min(left, buttons.at(-1).offsetLeft));
    paint(x);
    gesture.index = buttons.reduce((best, b, i) => Math.abs(b.offsetLeft - x) < Math.abs(buttons[best].offsetLeft - x) ? i : best, 0);
  });
  const finish = (e, commit) => {
    if (gesture?.id !== e.pointerId) return;
    const { moved, index } = gesture;
    gesture = null;
    nav.classList.remove("dragging");
    if (commit && moved) {
      buttons[index].click();
      suppressClick = true;
    }
    settle();
  };
  nav.addEventListener("pointerup", e => finish(e, true));
  nav.addEventListener("pointercancel", e => finish(e, false));
  nav.addEventListener("lostpointercapture", e => {
    // Touch starts with implicit capture on the button; its loss bubbles when
    // the drag takes capture on the bar. Only loss from the bar ends the drag.
    if (e.target === nav) finish(e, false);
  });
  nav.addEventListener("click", e => {
    if (suppressClick && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; }
  }, true);
  return tab => {
    selected = Math.max(0, buttons.findIndex(button => button.dataset.tab === tab));
    buttons.forEach((b, i) => {
      b.classList.toggle("active", i === selected);
      if (i === selected) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    settle();
  };
}
