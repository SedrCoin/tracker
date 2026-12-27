// The same intent thresholds as Sigmail's folder pager. Leave vertical scrolling to the browser.
export function swipeAxis(dx, dy) {
  const x = Math.abs(dx), y = Math.abs(dy);
  if (x >= 4 && x > y * 1.8) return "horizontal";
  if (Math.max(x, y) < 10) return null;
  if (y > x * 1.1) return "vertical";
  return x > y * 1.35 ? "horizontal" : null;
}

export function dayStep(dx, dy, width, velocity) {
  if (swipeAxis(dx, dy) !== "horizontal") return 0;
  const distance = Math.abs(dx);
  const flick = distance >= 32 && velocity * Math.sign(dx) > .45;
  return flick || distance >= Math.min(80, Math.max(50, width * .18)) ? -Math.sign(dx) : 0;
}

const clamp = (min, x, max) => Math.max(min, Math.min(x, max));
const translate = (node, x) => { node.style.transform = `translate3d(${x * 100}%,0,0)`; };

// Within a week only the selection slides. At a week boundary the entire strip moves.
export function weekPosition(column, offset) {
  const day = column + offset;
  const week = Math.floor(day / 7);
  return week + Math.max(0, day - week * 7 - 6);
}

function createPages(root, source) {
  const tracks = Object.fromEntries([...root.querySelectorAll("[data-day-track]")].map(node => [node.dataset.dayTrack, node]));
  const column = [...tracks.week.querySelectorAll("[data-weekday]")].findIndex(b => b.getAttribute("aria-pressed") === "true");
  const pages = new Map(), weeks = new Map();
  function insert(track, html) {
    if (!html) return track.firstElementChild;
    const template = document.createElement("template");
    template.innerHTML = html;
    const node = template.content.firstElementChild;
    node.inert = true;
    node.setAttribute("aria-hidden", "true");
    for (const child of node.querySelectorAll("[id]")) child.removeAttribute("id");
    track.append(node);
    return node;
  }
  function ensure(offset) {
    if (pages.has(offset)) return;
    const parts = offset ? source.preview(offset) : {};
    pages.set(offset, ["title", "date", "journal"].map(name => insert(tracks[name], parts[name])));
    const week = Math.floor((column + offset) / 7);
    if (!weeks.has(week)) {
      const strip = insert(tracks.week, parts.week);
      weeks.set(week, { strip, indicator: strip.querySelector(".date-indicator"), buttons: strip.querySelectorAll("button") });
    }
  }
  ensure(0);
  function paint(position) {
    // Keep both neighbours while dragging back and forth. No layout reads per frame.
    ensure(Math.floor(position));
    ensure(Math.ceil(position));
    for (const [offset, nodes] of pages) {
      for (const node of nodes) translate(node, offset - position);
    }
    const progress = weekPosition(column, position);
    for (const [index, week] of weeks) {
      translate(week.strip, index - progress);
      const x = clamp(0, column + position - index * 7, 6);
      week.indicator.style.setProperty("--column", x);
      const selected = Math.round(x);
      if (week.selected !== selected) {
        week.buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === selected)));
        week.selected = selected;
      }
    }
  }
  function clear() {
    for (const track of Object.values(tracks)) {
      while (track.children.length > 1) track.lastElementChild.remove();
      track.firstElementChild.style.removeProperty("transform");
    }
    const { indicator, buttons } = weeks.get(0);
    indicator.style.setProperty("--column", column);
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === column)));
  }
  return { paint, clear, select: source.select, zone: tracks.week, width: tracks.journal.clientWidth };
}

export function installDayPager(root, { enabled, prepare }) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let drag, pages, frame = 0, position = 0, target = 0, suppressUntil = 0;
  function reset(commit) {
    cancelAnimationFrame(frame);
    const previous = pages, chosen = target;
    drag = pages = null;
    frame = position = target = 0;
    previous?.clear();
    if (commit && chosen && previous.zone.isConnected && enabled()) previous.select(chosen);
  }
  function settle(velocity) {
    const start = position, distance = target - start;
    if (reduced.matches || Math.abs(distance) < .001) return reset(true);
    const speed = Math.max(0, -velocity * Math.sign(distance));
    const duration = clamp(110, 125 + Math.abs(distance) * pages.width * .48 - speed * 26, 320);
    const slope = Math.min(3, speed * duration / (Math.abs(distance) * pages.width));
    const began = performance.now();
    function tick(now) {
      if (!pages.zone.isConnected || !enabled()) return reset(false);
      const t = clamp(0, (now - began) / duration, 1);
      const progress = 1 - (1 - t) ** 2 * (1 + (2 - slope) * t);
      position = start + distance * progress;
      pages.paint(position);
      if (t < 1) frame = requestAnimationFrame(tick);
      else reset(true);
    }
    frame = requestAnimationFrame(tick);
  }
  function finish(event, cancel = false) {
    if (!drag || drag.id !== event.pointerId) return;
    const g = drag;
    drag = null;
    if (!g.horizontal) return;
    if (performance.now() - g.time > 90) g.velocity = 0;
    if (!cancel) target += dayStep(event.clientX - g.x, event.clientY - g.y, pages.width, g.velocity);
    suppressUntil = performance.now() + 400;
    settle(g.velocity);
  }
  root.addEventListener("pointerdown", event => {
    if (!event.isPrimary) {
      if (drag) finish({ pointerId: drag.id }, true);
      return;
    }
    suppressUntil = 0;
    if (!enabled() || event.button !== 0) return;
    // Swipes on cards and habit buttons page the diary. Editing gestures stay native.
    if (event.target.closest("input,textarea,select,[contenteditable],dialog")) return;
    if (event.clientX < 20 || event.clientX > innerWidth - 20) return;
    drag = { id: event.pointerId, x: event.clientX, lastX: event.clientX, y: event.clientY, velocity: 0, time: performance.now() };
  });
  root.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.horizontal) {
      const axis = swipeAxis(dx, dy);
      if (axis === "vertical") { drag = null; return; }
      if (!axis) return;
      drag.horizontal = true;
      if (root.hasPointerCapture?.(event.pointerId) === false && event.isTrusted) root.setPointerCapture(event.pointerId);
      // A second flick can take over a release without snapping to its destination.
      cancelAnimationFrame(frame);
      pages ??= createPages(root, prepare());
      drag.start = position;
    }
    const now = performance.now(), elapsed = Math.max(1, now - drag.time);
    drag.velocity += ((event.clientX - drag.lastX) / elapsed - drag.velocity) * Math.min(1, elapsed / 32);
    drag.time = now;
    drag.lastX = event.clientX;
    if (!reduced.matches) {
      position = clamp(target - 1, drag.start - dx / pages.width, target + 1);
      pages.paint(position);
    }
  });
  root.addEventListener("pointerup", event => finish(event));
  root.addEventListener("pointercancel", event => finish(event, true));
  root.addEventListener("lostpointercapture", event => {
    if (event.target === root) finish(event, true);
  });
  root.addEventListener("click", event => {
    if (event.detail && performance.now() < suppressUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("blur", () => reset(false));
}
