import { cardioSummary } from "./cardio.js";

const dateLabel = iso => iso.split("-").reverse().join(".");
const weightHint = "Подходы записаны в формате «вес × повторы». Если есть только повторы, вес не записан.";

function result(exercise, session) {
  if (exercise.type === "cardio") {
    return (session.cardio || [])
      .map(item => cardioSummary({ cardio: { ...item, note: item.note?.trim() } }))
      .filter(Boolean).join(" / ");
  }
  return (session.sets || [])
    .filter(set => set.reps > 0)
    .map(({ reps, weight }) => weight == null
      ? `${reps} повт.`
      : `${String(weight).replace(".", ",")} кг × ${reps}`)
    .join(" · ");
}

function historyLines(exercise, sessions) {
  return sessions.map(session => {
    const text = result(exercise, session);
    return text && `${dateLabel(session.date)} — ${text}`;
  }).filter(Boolean);
}

export function workoutPrompt(date, entries) {
  const blocks = [];
  let hasSets = false;
  for (const { exercise, session, previous = [] } of entries) {
    const text = result(exercise, session);
    if (!text) continue;
    if (exercise.type !== "cardio") hasSets = true;
    const earlier = previous.filter(item => item.date < date);
    blocks.push([
      `${blocks.length + 1}. ${exercise.name}`,
      `${dateLabel(date)} — ${text}`,
      ...historyLines(exercise, earlier).slice(0, 3),
    ].join("\n"));
  }
  if (!blocks.length) return "";
  return [
    `Тренировка от ${dateLabel(date)}`,
    hasSets && weightHint,
    ...blocks,
    "Сравни эту тренировку с предыдущими по каждому упражнению. Учти порядок упражнений и подходов. Покажи изменения в цифрах и отметь, где данных для вывода мало.",
  ].filter(Boolean).join("\n\n");
}

export function exercisePrompt(exercise, sessions) {
  const lines = historyLines(exercise, sessions);
  if (!lines.length) return "";
  return [
    `История упражнения «${exercise.name}»`,
    exercise.type !== "cardio" && weightHint,
    lines.join("\n"),
    "Оцени мой прогресс за весь период. Сравни последнюю тренировку с предыдущими, выдели лучшие результаты с датами и укажи, где данных для вывода мало.",
  ].filter(Boolean).join("\n\n");
}
