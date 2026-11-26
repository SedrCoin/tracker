// Keep the axis sparse enough for a phone even when the period spans a month.
const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const fmt = value => number.format(value);
const escape = value => String(value ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));

function timeline(points, color, w, h, bars) {
  if (!points.length) return '<div class="chart-empty">Пока нет данных</div>';
  const left = 36, right = w - 15, bottom = h - 23, top = 14;
  const values = points.map(p => Number(p.value));
  const high = Math.max(...values);
  const low = bars ? 0 : Math.min(...values);
  const ceiling = high > low ? high : low + 1;
  const y = value => bottom - (value - low) / (ceiling - low) * (bottom - top);
  const slot = (right - left) / points.length;
  const x = i => bars || points.length === 1 ? left + (i + .5) * slot : left + i * (right - left) / (points.length - 1);
  const grid = [...new Set([low, (ceiling + low) / 2, ceiling])].map(value =>
    `<path class="chart-grid" d="M${left} ${y(value)}H${right}"/><text class="chart-x" x="${left - 6}" y="${y(value) + 3}" text-anchor="end">${fmt(value)}</text>`).join("");
  const candidates = points.map((p, i) => p.label ? i : -1).filter(i => i !== -1);
  const labels = candidates.filter((_, j) => candidates.length <= 7 || j % Math.ceil(candidates.length / 5) === 0);
  const axis = labels.map(i => `<text class="chart-x" x="${x(i)}" y="${h - 5}" text-anchor="middle">${escape(points[i].label)}</text>`).join("");
  const marks = points.map((p, i) => {
    const title = `<title>${escape(p.label || p.date)} · ${fmt(p.value)}</title>`;
    const width = Math.min(22, slot * .68);
    if (bars) return `<rect x="${x(i) - width/2}" y="${y(p.value)}" width="${width}" height="${bottom - y(p.value)}" rx="${Math.min(4,width/3)}" fill="${color}">${title}</rect>`;
    return `<circle cx="${x(i)}" cy="${y(p.value)}" r="${points.length < 10 ? 3.6 : 2}" fill="${color}">${title}</circle>`;
  }).join("");
  const line = bars ? "" : `<polyline points="${values.map((v,i) => x(i) + "," + y(v)).join(" ")}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
  return `<svg class="chart" viewBox="0 0 ${w} ${h}">${grid}${axis}${line}${marks}</svg>`;
}

export function lineChart(points, color = "var(--chart-ink)", w = 320, h = 140) {
  return timeline(points, color, w, h, false);
}

export function barChart(points, color = "var(--chart-ink)", w = 320, h = 140) {
  return timeline(points, color, w, h, true);
}

export function loadChart(sets) {
  const pairs = new Map();
  for (const {weight, reps} of sets) {
    if (!(weight > 0 && reps > 0)) continue;
    const key = weight + "/" + reps;
    const pair = pairs.get(key) || {weight, reps, count: 0};
    pair.count++;
    pairs.set(key, pair);
  }
  const points = [...pairs.values()].sort((a,b) => a.weight - b.weight || b.reps - a.reps);
  if (!points.length) return "";
  const min = Math.min(...points.map(p => p.weight)), max = Math.max(...points.map(p => p.weight));
  const peak = Math.max(...points.map(p => p.reps));
  const x = weight => max === min ? 166 : 40 + (weight - min) * 251 / (max - min);
  const y = reps => 109 - reps / peak * 92;
  const grid = [...new Set([0, Math.round(peak/2), peak])].map(v =>
    `<path class="chart-grid" d="M34 ${y(v)}H298"/><text class="chart-x" x="26" y="${y(v)+3}" text-anchor="end">${v}</text>`).join("");
  const ticks = [...new Set([min, ...(min !== max ? [(min + max)/2] : []), max])].map(v =>
    `<text class="chart-x" x="${x(v)}" y="130" text-anchor="middle">${fmt(v)}</text>`).join("");
  const dots = points.map(p => `<circle cx="${x(p.weight)}" cy="${y(p.reps)}" r="${Math.min(8,4 + Math.log2(p.count))}" class="load-dot"><title>${fmt(p.weight)} кг × ${p.reps} повт. (${p.count})</title></circle>`).join("");
  return `<figure class="load-chart"><figcaption>Повторы</figcaption><svg role="img" aria-label="Зависимость повторов от веса" class="chart" viewBox="0 0 320 138">${grid}${ticks}${dots}</svg><div class="load-axis">Вес, кг</div>
    <details class="load-table"><summary>Значения подходов</summary><table><thead><tr><th>Вес, кг</th><th>Повторы</th><th>Подходы</th></tr></thead><tbody>${points.map(p => `<tr><td>${fmt(p.weight)}</td><td>${p.reps}</td><td>${p.count}</td></tr>`).join("")}</tbody></table></details></figure>`;
}
