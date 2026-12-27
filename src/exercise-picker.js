import { dayFigure, exerciseCategory, exerciseSearchTerms, muscleProfile, muscleLevels, muscleLabels } from "./exercise-catalog.js?v=20261227-01";
import { exerciseKey, bestSet } from "./exercise-log.js?v=20261227-01";
import { cardioNumber, cardioSummary } from "./cardio.js";

export function setLabel(set) {
  return set.weight == null ? `${set.reps} повт.` : `${cardioNumber(set.weight)} кг × ${set.reps}`;
}

export function sessionLabel(session) {
  if (session.cardio.length) return cardioSummary({ cardio: session.cardio.at(-1) });
  return setLabel(bestSet(session.sets));
}

function shortDay(date) {
  return new Date(date + "T12:00:00").toLocaleDateString("ru", { day: "numeric", month: "short" }).replace(".", "");
}

export function catalogRow({ exercise, sessions }, index, { esc, plus, chart }, last = sessions[0]) {
  const { muscles } = muscleProfile(exercise);
  const group = exerciseCategory(exercise);
  const rear = ["upper-back", "lower-back", "triceps", "hamstring", "gluteal"].includes(muscles[0]);
  const detail = last ? `${shortDay(last.date)} · ${sessionLabel(last)}`
    : muscles.slice(0, 3).map(id => muscleLabels[id]).join(" · ") || group;
  return `<div class="catalog-row movement-row">
    <button data-details="${index}" aria-label="История и мышцы · ${esc(exercise.name)}">
      <span class="movement-figure" aria-hidden="true">${dayFigure({ levels: muscleLevels(exercise) }, rear ? "back" : "front")}</span>
      <span class="movement-text"><b>${esc(exercise.name)}</b><small class="movement-category">${esc(group)}</small><small>${last ? chart : ""}${esc(detail)}</small></span>
    </button>
    <button data-pick="${index}" aria-label="Добавить ${esc(exercise.name)}">${plus}</button>
  </div>`;
}

const defaultOrder = ["Грудь", "Спина", "Бицепс", "Трицепс", "Плечи", "Ноги", "Кор", "Предплечья", "Всё тело", "Кардио", "Другое"];

// The log merges duplicate blocks into one session per date, newest first.
// A day with several movements for the same muscle counts once for that group.
export function rankedGroups(items) {
  const groups = new Map();
  for (const item of items) {
    const name = exerciseCategory(item.exercise);
    if (!groups.has(name)) groups.set(name, { name, entries: [], dates: new Set(), latest: "" });
    const group = groups.get(name);
    group.entries.push(item);
    for (const { date } of item.sessions) {
      group.dates.add(date);
      if (date > group.latest) group.latest = date;
    }
  }
  for (const { entries } of groups.values()) {
    entries.sort((a, b) => b.sessions.length - a.sessions.length ||
      (b.sessions[0]?.date || "").localeCompare(a.sessions[0]?.date || "") ||
      Number(b.source === "personal") - Number(a.source === "personal") ||
      a.exercise.name.localeCompare(b.exercise.name, "ru"));
  }
  return [...groups.values()].sort((a, b) => b.dates.size - a.dates.size ||
    b.latest.localeCompare(a.latest) || defaultOrder.indexOf(a.name) - defaultOrder.indexOf(b.name));
}

export function mountCatalog(dialog, items, { icons, onDetails, onPick, onCreate }) {
  dialog.setAttribute("aria-label", "Упражнения");
  dialog.innerHTML = `<header><h2 tabindex="-1" autofocus>Упражнения</h2><button class="dialog-close" aria-label="Закрыть">${icons.x}</button></header>
    <form class="exercise-search"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg><input type="search" autocomplete="off" maxlength="100" aria-label="Название упражнения" placeholder="Поиск по названию или мышце"></form>
    <div class="catalog-filters" role="group" aria-label="Фильтр упражнений">${[["all","Все"],["personal","Мои"],["reps","Силовые"],["cardio","Кардио"]].map(([key,label]) => `<button data-filter="${key}" aria-pressed="${key === "all"}">${label}</button>`).join("")}</div>
    <div class="category-rail" role="group" aria-label="Группа мышц"></div>
    <div class="catalog-results"></div>
    <button class="new-movement" data-create>${icons.pencil}<span>Своё упражнение</span></button>`;
  const field = dialog.querySelector("input");
  const results = dialog.querySelector(".catalog-results");
  const catalog = items.map((item, index) => ({
    ...item, index, terms: exerciseSearchTerms(item.exercise).map(exerciseKey),
  }));
  const rail = dialog.querySelector(".category-rail");
  let kind = "all", category = "";
  let groups = [];
  function drawCategories() {
    groups = rankedGroups(catalog.filter(matchesKind));
    rail.hidden = groups.length < 2;
    rail.innerHTML = ["", ...groups.map(group => group.name)].map(name =>
      `<button data-category="${name}" aria-pressed="${name === category}">${name || "Все группы"}</button>`).join("");
    rail.scrollLeft = 0;
  }
  function matchesKind({ source, exercise }) {
    return kind === "all" || (kind === "personal" ? source === "personal" : kind === (exercise.type || "reps"));
  }
  rail.onclick = event => {
    const button = event.target.closest("[data-category]");
    if (!button) return;
    category = button.dataset.category;
    for (const option of rail.children) option.setAttribute("aria-pressed", String(button === option));
    button.scrollIntoView({ block: "nearest", inline: "nearest" });
    draw();
  };
  let matches = [];
  function draw() {
    const query = field.value.trim();
    const search = exerciseKey(query);
    const words = query.split(/\s+/).map(exerciseKey).filter(Boolean);
    const rank = ({ terms: [name] }) => name === search ? 0 : name.startsWith(search) ? 1 : 2;
    const visible = [];
    for (const { name, entries } of groups) {
      if (category && category !== name) continue;
      const rows = entries.filter(({ terms }) => !search || terms.some(t => t.includes(search))
        || words.every(word => terms.some(t => t.includes(word))));
      if (!rows.length) continue;
      if (search) rows.sort((a, b) => rank(a) - rank(b));
      visible.push({ name, rows });
    }
    if (search) visible.sort((a, b) => rank(a.rows[0]) - rank(b.rows[0]));
    matches = visible.flatMap(group => group.rows);
    results.innerHTML = visible.map(({ name, rows }) =>
      `<section class="catalog-group"><h3>${icons.esc(name)}<small>${rows.length}</small></h3>${rows.map(entry => catalogRow(entry, entry.index, icons)).join("")}</section>`
    ).join("")
      || `<p class="catalog-empty">${query ? "Совпадений нет" : "В этой группе пока нет упражнений"}</p>`;
    dialog.querySelector("[data-create] span").textContent = query && !matches.length ? `Добавить «${query}»` : "Своё упражнение";
    results.scrollTop = 0;
  }
  const create = () => onCreate(field.value.trim(), ["reps", "cardio"].includes(kind) ? kind : null);
  results.onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-pick")) onPick(items[+button.dataset.pick]);
    else onDetails(items[+button.dataset.details]);
  };
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    if (!field.value.trim()) return;
    const exact = matches.find(item => exerciseKey(item.exercise.name) === exerciseKey(field.value));
    if (exact || matches.length === 1) onDetails(exact || matches[0]);
    else if (!matches.length) create();
    else field.blur();
  };
  dialog.querySelector("[data-create]").onclick = create;
  dialog.querySelector(".catalog-filters").onclick = event => {
    const button = event.target.closest("[data-filter]");
    if (!button || button.dataset.filter === kind) return;
    kind = button.dataset.filter;
    category = "";
    drawCategories();
    dialog.querySelectorAll("[data-filter]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    draw();
  };
  field.oninput = draw;
  drawCategories();
  draw();
}

// Manual levels are optional. Leaving auto mode untouched keeps recognition live on rename.
export function mountMuscles(form, existing) {
  const root = form.querySelector(".muscle-editor");
  const options = ["Нет", "Лёгкая", "Средняя", "Основная"];
  let manual = existing?.muscleLevels || existing?.target ? muscleLevels(existing) : null;
  let changed = false;
  const levels = () => manual ?? muscleLevels({ name: form.querySelector("#exercise-name").value, type: form.elements.kind.value });
  root.innerHTML = `<div class="muscle-editor-head"><strong>Нагрузка на мышцы</strong>
    <button type="button" class="auto-muscles">Авто</button></div>
    <div class="muscle-preview" aria-hidden="true"></div>
    <div class="muscle-choices">${Object.entries(muscleLabels).map(([key, label]) => `
      <label><span>${label}</span>
      <select aria-label="${label}" data-muscle="${key}">${options.map((text, i) => `<option value="${i}">${text}</option>`).join("")}</select></label>`).join("")}</div>`;
  const auto = root.querySelector(".auto-muscles");
  const fields = root.querySelectorAll("select");
  function paint() {
    const current = levels();
    auto.setAttribute("aria-pressed", String(!manual));
    for (const field of fields) {
      field.value = current[field.dataset.muscle] || 0;
      field.parentElement.dataset.level = field.value;
    }
    root.querySelector(".muscle-preview").innerHTML = ["front","back"].map(side => dayFigure({ levels: current }, side)).join("");
  }
  auto.onclick = () => { changed = true; manual = null; paint(); };
  for (const field of fields) field.onchange = () => {
    changed = true;
    manual ??= levels();
    if (+field.value) manual[field.dataset.muscle] = +field.value;
    else delete manual[field.dataset.muscle];
    paint();
  };
  form.addEventListener("input", event => { if (!manual && !event.target.matches("[data-muscle]")) paint(); });
  paint();
  return exercise => {
    if (!changed) return;
    delete exercise.target;
    if (manual) exercise.muscleLevels = manual;
    else delete exercise.muscleLevels;
  };
}
