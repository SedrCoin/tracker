import { addDays, daysBetween, habitDone, habitStreak } from "./logic.js?v=20261228-01";

// Сохраняем привязки старых записей и привычек с пользовательскими ID.
const integrationNames = { fr: "Французский", chess: "Шахматы", meditation: "Медитация" };

export function integrationHabit(state, id) {
  const name = integrationNames[id];
  return state.habits.find(habit => habit.id === id) || state.habits.find(habit => name && habit.name === name);
}

export function markImportedDates(state, id, source, dates, today) {
  const habit = integrationHabit(state, id);
  if (!habit) return false;
  let changed = false;
  for (const date of dates) {
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) || date > today) continue;
    const day = state.days[date] ||= { workouts: [], habits: {}, note: "" };
    day.automaticHabits ||= {};
    if (day.automaticHabits[habit.id] === source) continue;
    day.automaticHabits[habit.id] = source;
    changed = true;
  }
  return changed;
}

export function applyDuolingo(state, username, streak, today) {
  const old = state.duolingoSeries;
  const previous = old?.username === username ? old.streak : null;
  if (streak?.date > today) return false;
  if (old?.username === username && JSON.stringify(previous) === JSON.stringify(streak)) return false;
  // A freeze can preserve the series without a new lesson. Only a new count
  // (including the first snapshot or a restarted series) confirms its end day.
  if (streak && (!previous || streak.count !== previous.count)) {
    markImportedDates(state, "fr", "Duolingo", [streak.date], today);
  }
  state.duolingoSeries = { username, streak };
  return true;
}

export function applyChess(state, streak, today) {
  if (!streak || streak.date > today || streak.date < (state.chessSeries?.date || "")) return false;
  let changed = streak.done && markImportedDates(state, "chess", "Chess.com", [streak.date], today);
  if (JSON.stringify(state.chessSeries) !== JSON.stringify(streak)) {
    state.chessSeries = streak;
    changed = true;
  }
  return changed;
}

export function displayedHabitStreak(state, id, date, today) {
  const local = habitStreak(state.days, id, date);
  if (id === integrationHabit(state, "fr")?.id && date <= today &&
      state.settings.integrations?.duolingo === state.duolingoSeries?.username) {
    const snapshot = state.duolingoSeries?.streak;
    if (!snapshot || snapshot.date > date) return local;
    let count = snapshot.count;
    for (let day = addDays(snapshot.date, 1); day <= date && state.days[day]?.habits?.[id] === true; day = addDays(day, 1)) {
      count += 1;
    }
    return count;
  }
  if (id !== integrationHabit(state, "chess")?.id) return local;
  const seed = state.chessSeries;
  if (!seed || seed.date > date || !seed.count) return local;
  let last = seed.date;
  let count = seed.count;
  const checkedDays = Object.keys(state.days).filter(day => day > seed.date && day <= date).sort();
  for (const day of checkedDays) {
    if (!habitDone(state.days[day], id)) continue;
    count = daysBetween(last, day) <= 3 ? count + 1 : 1;
    last = day;
  }
  return daysBetween(last, date) <= 3 ? Math.max(count, local) : local;
}

export function withDiaryMeals(day, diaryMeals) {
  if (!diaryMeals) return day;
  const localMeals = manualNutritionMeals(day?.nutrition);
  const meals = Object.fromEntries(Object.entries(diaryMeals).map(([key, entries]) =>
    [key, [...(localMeals[key] || []), ...entries]]));
  return { ...day, nutrition: { meals } };
}

export function manualNutritionMeals(nutrition) {
  if (nutrition?.meals) return nutrition.meals;
  const legacy = ["kcal", "p", "f", "c"].some(key => Number(nutrition?.[key]) > 0) ? [{
    name: "Запись питания",
    kcal: Number(nutrition.kcal) || 0,
    p: Number(nutrition.p) || 0,
    f: Number(nutrition.f) || 0,
    c: Number(nutrition.c) || 0,
  }] : [];
  return { breakfast: [], lunch: [], dinner: [], snack: legacy };
}

export async function fetchIntegration(config, path, body) {
  const response = await fetch(config.apiUrl.replace(/\/$/, "") + "/integrations/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw Object.assign(new Error("integration unavailable"), { status: response.status });
  return response.json();
}
