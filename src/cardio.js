// Older backups contain entries such as "5 км / 30 мин", or a free-form note.
const legacyDistance = /^(\d+(?:[.,]\d+)?)\s*(?:км|km)(?:\s*(?:\/|·|,)\s*(\d+(?:[.,]\d+)?)\s*(?:мин|min))?$/i;
const legacyTime = /^(\d+(?:[.,]\d+)?)\s*(?:мин|min)$/i;
const positive = value => {
  const n = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const localized = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
export const cardioNumber = value => localized.format(value);

export function cardioMetrics(entry) {
  if (entry.cardio) return {
    distance: positive(entry.cardio.distance), minutes: positive(entry.cardio.minutes),
    note: String(entry.cardio.note || ""),
  };
  const text = String(entry.value || "").trim();
  const distance = legacyDistance.exec(text);
  if (distance) return { distance: positive(distance[1]), minutes: positive(distance[2]), note: "" };
  const time = legacyTime.exec(text);
  if (time) return { distance: null, minutes: positive(time[1]), note: "" };
  return { distance: null, minutes: null, note: text };
}

export function cardioSpeed({ distance, minutes }) {
  return distance > 0 && minutes > 0 ? 60 * distance / minutes : null;
}

export function cardioSummary(entry) {
  const metrics = cardioMetrics(entry);
  const speed = cardioSpeed(metrics);
  return [
    metrics.distance && `${cardioNumber(metrics.distance)} км`,
    metrics.minutes && `${cardioNumber(metrics.minutes)} мин`,
    speed && `${cardioNumber(speed)} км/ч`, metrics.note,
  ].filter(Boolean).join(" · ");
}
