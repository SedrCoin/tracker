import { dayFigure, muscleLabels, muscleLevels, exerciseCategory } from "./exercise-catalog.js?v=20261227-01";
import { cardioNumber as number, cardioSpeed } from "./cardio.js";
import { bestSet } from "./exercise-log.js?v=20261227-01";

const months = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const dayLabel = date => Number(date.slice(8)) + " " + months[Number(date.slice(5, 7)) - 1];
const fullDate = date => dayLabel(date) + " " + Number(date.slice(0, 4));
const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] || 0), 0);

function mostReps(sets) {
  return sets.reduce((best, set) => !best || set.reps > best.reps ||
    (set.reps === best.reps && set.weight > best.weight) ? set : best, null);
}

function strengthMetrics(weighted) {
  const repetitions = {
    label: weighted ? "Повторы" : "За подход", title: "Больше всего повторов за подход",
    unit: "повт.", key: "reps", values: s => s.sets,
  };
  if (!weighted) return [repetitions, {
    label: "За день", title: "Всего повторов за день", unit: "повт.", total: s => sum(s.sets, "reps"),
  }];
  return [{
    label: "Вес", title: "Наибольший вес за день", unit: "кг", key: "weight",
    values: s => s.sets.filter(set => set.weight > 0),
  }, repetitions, {
    label: "Объём", title: "Объём за день, кг × повторы", unit: "кг",
    total: s => s.sets.some(set => set.weight > 0)
      ? s.sets.reduce((value, { weight, reps }) => value + (weight || 0) * reps, 0) : null,
  }];
}

const cardioMetrics = [
  { label: "Дистанция", title: "Дистанция за день", unit: "км", total: s => sum(s.cardio, "distance") || null },
  { label: "Время", title: "Время за день", unit: "мин", total: s => sum(s.cardio, "minutes") || null },
  { label: "Скорость", title: "Средняя скорость за день", unit: "км/ч", total: s => {
    const complete = s.cardio.filter(c => c.distance && c.minutes);
    return cardioSpeed({ distance: sum(complete, "distance"), minutes: sum(complete, "minutes") });
  } },
];

// Keep the paired set for each daily peak. The summary describes all logged sets, including lighter ones.
function seriesFor(metric, sessions) {
  const points = [];
  const values = [];
  for (const session of sessions) {
    const sets = metric.values?.(session);
    const peak = sets && (metric.key === "weight" ? bestSet(sets) : mostReps(sets));
    const value = sets ? peak?.[metric.key] : metric.total(session);
    if (value == null) continue;
    points.push({ date: session.date, value, peak });
    if (sets) for (const set of sets) values.push(set[metric.key]);
    else values.push(value);
  }
  if (!values.length) return null;
  const min = values.reduce((a, b) => Math.min(a, b));
  const max = values.reduce((a, b) => Math.max(a, b));
  const avg = values.reduce((a, b) => a + b) / values.length;
  const low = points.reduce((v, p) => Math.min(v, p.value), Infinity);
  points.reverse().forEach((point, i) => {
    point.x = i / Math.max(1, points.length - 1) * 100;
    point.y = low === max ? 50 : 88 - 76 * (point.value - low) / (max - low);
  });
  return { ...metric, points, min, avg, max, low };
}

function plot({ points, low, max }) {
  if (points.length < 2) return "";
  const path = "M" + points.map(p => p.x.toFixed(2) + "," + p.y.toFixed(2)).join(" L");
  return `<div class="history-graph">
    <div class="history-scale">${low === max ? `<span>${number(low)}</span>`
      : `<span>${number(max)}</span><span>${number(low)}</span>`}</div>
    <div class="history-plot">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="history-fill" x1="0" x2="0" y1="0" y2="1">
        <stop stop-color="currentColor" stop-opacity=".27"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="M0,12H100 M0,50H100 M0,88H100" fill="none" stroke="var(--border)" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
      <path d="${path} L100,100 H0 Z" fill="url(#history-fill)"/>
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>
    ${points.length <= 25 ? points.map(p => `<i style="left:${p.x}%;top:${p.y}%"></i>`).join("") : ""}
    <span class="history-marker"><i></i></span>
    <input type="range" min="0" max="${points.length - 1}" value="${points.length - 1}" aria-label="Тренировка на графике">
  </div>
    <div class="history-axis"><span>${fullDate(points[0].date)}</span><span>${fullDate(points.at(-1).date)}</span></div>
  </div>`;
}

function mountChart(container, series) {
  container.innerHTML = `${series.length > 1 ? `<div class="history-metrics" role="group" aria-label="Показатель">
    ${series.map(m => `<button>${m.label}</button>`).join("")}</div>` : ""}<div class="history-data"></div>`;
  const buttons = [...container.querySelectorAll("button")];
  const data = container.querySelector(".history-data");
  let date = series[0].points.at(-1).date;
  const draw = metric => {
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(series[i] === metric)));
    const { points, unit } = metric;
    const range = [metric.min, metric.avg, metric.max].map(number);
    data.innerHTML = `<div class="history-caption">${metric.title}</div>
      <div class="history-reading"><b></b><span></span></div>
      ${plot(metric)}
      <div class="history-range${range.some(n => n.length > 6) ? " wide" : ""}"><span>${metric.key ? "За подход" : "За день"}, ${unit}</span>
        <div>Минимум<b>${range[0]}</b></div><div>Среднее<b>${range[1]}</b></div><div>Максимум<b>${range[2]}</b></div>
      </div>`;
    const slider = data.querySelector("input");
    const marker = data.querySelector(".history-marker");
    const read = index => {
      const { value, peak } = points[index];
      date = points[index].date;
      const pair = peak?.weight == null ? "" : metric.key === "weight"
        ? " × " + number(peak.reps) : " · " + number(peak.weight) + " кг";
      const result = number(value) + " " + unit + pair;
      data.querySelector(".history-reading b").innerHTML =
        `${number(value)} <small>${unit}</small>${pair ? `<em>${pair}</em>` : ""}`;
      data.querySelector(".history-reading span").textContent = fullDate(date);
      if (!slider) return;
      slider.value = index;
      slider.setAttribute("aria-valuetext", fullDate(date) + ", " + result);
      marker.style.left = points[index].x + "%";
      marker.firstChild.style.top = points[index].y + "%";
    };
    if (slider) slider.oninput = () => read(Number(slider.value));
    const selected = points.findIndex(p => p.date === date);
    read(selected < 0 ? points.length - 1 : selected);
  };
  buttons.forEach((button, i) => button.onclick = () => draw(series[i]));
  draw(series[0]);
}

function logTable(sessions, cardio, weighted, esc) {
  const rows = sessions.map(({ date, sets, cardio: activities }) => {
    const day = `<th scope="row">${esc(dayLabel(date))}<small>${esc(date.slice(0,4))}</small></th>`;
    if (cardio) return activities.map((activity, i) => {
      const { distance, minutes, note } = activity;
      const result = [distance && number(distance) + " км", minutes && number(minutes) + " мин"].filter(Boolean).join(" · ");
      const speed = cardioSpeed(activity);
      return `<tr>${i ? "<td></td>" : day}<td>${result}${note ? `<small>${esc(note)}</small>` : ""}</td>
        <td>${speed ? number(speed) : "—"}</td></tr>`;
    }).join("");
    const pairs = sets.map(({ reps, weight }) => `<span>${weighted ? `<b>${weight == null ? "—" : number(weight)}</b><em>×</em>` : ""}${number(reps)}</span>`).join("");
    return `<tr>${day}<td><div class="history-sets">${pairs}</div></td><td><small>Всего</small> ${number(sum(sets, "reps"))} повт.</td></tr>`;
  }).join("");
  return `<table class="history-table${cardio ? "" : " strength-log"}" aria-label="Результаты по дням">
    <thead><tr><th>Дата</th><th>${cardio ? "Дистанция и время" : weighted ? "Кг × повторы" : "По подходам"}</th>
      <th>${cardio ? "км/ч" : "Всего"}</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function muscleCard(exercise, esc) {
  const levels = muscleLevels(exercise);
  if (!Object.keys(levels).length) return "";
  const profile = { levels };
  const legend = [3, 2, 1].map(level => {
    const labels = Object.keys(levels).filter(key => levels[key] === level).map(key => muscleLabels[key]);
    return labels.length ? `<div><small>${["", "Лёгкая", "Средняя", "Основная"][level]} нагрузка</small>${esc(labels.join(", "))}</div>` : "";
  }).join("");
  return `<section class="history-muscles"><div>${dayFigure(profile, "front")}${dayFigure(profile, "back")}</div>
    <div>${legend}</div></section>`;
}

const icon = paths => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true">${paths}</svg>`;

export function mountExerciseHistory(dialog, exercise, sessions, { esc, closeIcon, onAdd, onEdit, onCopy }) {
  const cardio = exercise.type === "cardio";
  const weighted = !cardio && sessions.some(s => s.sets.some(set => set.weight > 0));
  const metrics = cardio ? cardioMetrics : strengthMetrics(weighted);
  const series = metrics.map(m => seriesFor(m, sessions)).filter(Boolean);
  const group = exerciseCategory(exercise);
  const showCopy = sessions.length && onCopy;
  dialog.setAttribute("aria-label", "История упражнения " + exercise.name);
  dialog.innerHTML = `<header>
    <div class="history-title"><small>${esc(cardio ? "Кардио" : group)} · История</small>
      <h2 tabindex="-1" autofocus>${esc(exercise.name)}</h2></div>
    ${onEdit ? `<button class="history-edit" aria-label="Изменить упражнение">${icon('<path d="m15 5 4 4M4 20l5-1L21 7a2.83 2.83 0 0 0-4-4L5 15z"/>')}</button>` : ""}
    <button class="dialog-close" aria-label="Закрыть">${closeIcon}</button>
  </header>
  <div class="history-content">
    ${series.length ? '<section class="history-chart" aria-label="Динамика"></section>' : ""}
    ${sessions.length ? `<h3>Тренировки <small>${sessions.length}</small>${cardio ? "" : `<span>${weighted ? "Кг × повторы" : "По подходам"}</span>`}</h3>${logTable(sessions, cardio, weighted, esc)}`
      : '<p class="history-empty">Пока нет записей</p>'}
    ${muscleCard(exercise, esc)}
  </div>
  ${onAdd || showCopy ? `<footer class="history-actions">
    ${showCopy ? `<button class="history-copy" aria-label="Скопировать историю упражнения">${icon('<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1"/>')}Скопировать</button>` : ""}
    ${onAdd ? `<button class="history-add" aria-label="Добавить в тренировку">${icon('<path d="M12 5v14M5 12h14"/>')}Добавить${showCopy ? "" : " в тренировку"}</button>` : ""}
  </footer>` : ""}`;
  if (series.length) mountChart(dialog.querySelector(".history-chart"), series);
  if (onEdit) dialog.querySelector(".history-edit").onclick = () => onEdit();
  if (onAdd) dialog.querySelector(".history-add").onclick = () => onAdd();
  if (showCopy) dialog.querySelector(".history-copy").onclick = () => onCopy();
}
