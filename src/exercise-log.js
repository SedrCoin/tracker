import { cardioMetrics } from "./cardio.js";

export function exerciseKey(name) {
  return String(name || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/gi, "");
}

// Only the old, unqualified preset is an alias. Grip and equipment variants stay separate.
function identity(exercise) {
  const name = exerciseKey(exercise.name);
  return (exercise.type || "reps") + ":" + (name === "турник" ? "подтягивания" : name);
}

export function setWeightAt(workout, index) {
  if (workout.weightEnabled === false) return null;
  const raw = workout.setWeights?.[index] ?? workout.weight;
  if (raw == null || raw === "") return null;
  const weight = Number(raw);
  return Number.isFinite(weight) && weight >= 0 ? weight : null;
}

export function hasTraining(day) {
  return !!day?.workouts?.some(workout => {
    if (workout.type !== "cardio") return workout.sets?.some(reps => Number(reps) > 0);
    const { distance, minutes, note } = cardioMetrics(workout);
    return distance || minutes || note.trim();
  });
}

export function recordedSession(workout, date) {
  const session = { date, sets: [], cardio: [] };
  if (workout.type === "cardio") {
    const metrics = cardioMetrics(workout);
    if (metrics.distance || metrics.minutes || metrics.note.trim()) session.cardio.push(metrics);
  } else {
    for (const [i, count] of (workout.sets || []).entries()) {
      const reps = Number(count);
      if (Number.isFinite(reps) && reps > 0) session.sets.push({ reps, weight: setWeightAt(workout, i) });
    }
  }
  return session;
}

// Build the index once per screen. Library templates are read-only until explicitly added.
// Resolve stable IDs first, then legacy names for entries without a surviving catalog ID.
export function exerciseLog(state, library = []) {
  const items = new Map(), byId = new Map();
  function insert(exercise, source) {
    const key = identity(exercise);
    if (!items.has(key)) items.set(key, { exercise, source, sessions: [] });
    const item = items.get(key);
    if (exercise.id) byId.set(exercise.id, item);
    if (source === "personal" && exerciseKey(item.exercise.name) === "турник") item.exercise = exercise;
    return item;
  }
  for (const exercise of state.exercises) insert(exercise, "personal");
  function find(workout) {
    const linked = byId.get(workout.exerciseId || workout.id);
    if (linked && (linked.exercise.type || "reps") === (workout.type || "reps")) return linked;
    return items.get(identity(workout));
  }
  for (const date of Object.keys(state.days).sort().reverse()) {
    for (const workout of state.days[date].workouts || []) {
      const session = recordedSession(workout, date);
      if (!session.sets.length && !session.cardio.length) continue;
      const item = find(workout) || insert({
        name: workout.name, type: workout.type, target: workout.target, muscleLevels: workout.muscleLevels,
      }, "archive");
      const latest = item.sessions.at(-1);
      if (latest?.date === date) {
        latest.sets.push(...session.sets);
        latest.cardio.push(...session.cardio);
      } else item.sessions.push(session);
    }
  }
  for (const exercise of library) insert(exercise, "library");
  return { items: [...items.values()], find };
}

export function quickExercises(log, workouts, date, since) {
  const added = new Set(workouts.map(log.find));
  return log.items
    .filter(item => item.source === "personal" && !added.has(item))
    .map(item => ({ item, last: item.sessions.find(session => session.date < date) }))
    .filter(({ last }) => last && last.date >= since)
    .sort((a, b) => b.last.date.localeCompare(a.last.date))
    .slice(0, 5);
}

export function bestSet(sets) {
  return sets.reduce((best, set) => {
    const delta = (set.weight || 0) - (best?.weight || 0);
    return !best || delta > 0 || (delta === 0 && set.reps > best.reps) ? set : best;
  }, null);
}

export function trainingHints(sessions, date) {
  const previous = sessions.filter(session => session.date < date);
  const recent = previous.slice(0, 3);
  const weights = recent.flatMap(s => s.sets.map(set => set.weight)).filter(w => w > 0);
  const average = weights.length ? Math.round(weights.reduce((a, b) => a + b) * 10 / weights.length) / 10 : null;
  const lastWeighted = previous.find(s => s.sets.some(set => set.weight > 0));
  const plan = lastWeighted?.sets.map(set => set.weight) || [];
  // Prefer the actual first light set, including an unweighted warm-up.
  // For a flat or descending session, offer half the last top weight, rounded down.
  const top = bestSet(lastWeighted?.sets || [])?.weight;
  if (top >= 1 && plan[0] === top) plan.unshift(Math.floor(top) / 2);
  return { last: previous[0], best: bestSet(previous.flatMap(s => s.sets)), average, plan };
}

export function nextSetWeight(plan, index, previous) {
  // Follow changes between sets, but keep today's correction for repeated loads.
  if (index >= plan.length || (index > 0 && plan[index] === plan[index - 1])) return previous;
  return plan[index];
}

export function promptEntries(state, date) {
  const log = exerciseLog(state);
  return (state.days[date]?.workouts || []).map(workout => {
    const item = log.find(workout);
    return {
      exercise: item?.exercise || workout,
      session: recordedSession(workout, date),
      previous: item?.sessions.filter(s => s.date < date).slice(0, 3) || [],
    };
  });
}
