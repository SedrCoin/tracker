// Отпечатки шести исходных записей routineVersion 1. Сравниваем все поля,
// включая дополнительные, независимо от порядка ключей после синхронизации.
const originals = new Map([
  ["pushups", "af71af8072bf8350"],
  ["abs", "717be2b6e73102c8"],
  ["chess", "b6fda842047988a7"],
  ["fr", "8ecbdae72d43832b"],
  ["reading", "e4f37ea4ea79e6c7"],
  ["meditation", "fe8718e96c63a359"],
]);

function fingerprint(habit) {
  const fields = Object.keys(habit).sort().map(key => [key, habit[key]]);
  // FNV-1a 64 для сравнения с прежним шаблоном.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(JSON.stringify(fields))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Ссылка на ID в любом другом разделе дневника, включая ключ с отметкой
// false в habits или automaticHabits, исключает привычку из очистки.
function keepReferences(value, candidates) {
  if (typeof value === "string") {
    candidates.delete(value.startsWith("habit:") ? value.slice(6) : value);
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      candidates.delete(key);
      keepReferences(entry, candidates);
    }
  }
}

export function removableStarterIds(state) {
  if (state?.settings?.routineVersion !== 1 || !Array.isArray(state.habits) || !isRecord(state.days)) return [];
  const { habits, ...diary } = state;
  const seen = new Set();
  const candidates = new Set();
  for (const habit of habits) {
    if (!isRecord(habit) || typeof habit.id !== "string" || seen.has(habit.id)) return [];
    seen.add(habit.id);
    if (originals.has(habit.id) && originals.get(habit.id) === fingerprint(habit)) candidates.add(habit.id);
  }
  for (const id of originals.keys()) if (!seen.has(id)) return [];

  for (const day of Object.values(state.days)) {
    if (!isRecord(day) || ("habits" in day && !isRecord(day.habits)) ||
        ("automaticHabits" in day && !isRecord(day.automaticHabits))) return [];
  }
  const links = state.settings.integrations ?? {};
  if (!isRecord(links)) return [];
  if ("duolingo" in links || "duolingoSeries" in state) candidates.delete("fr");
  if ("chess" in links || "chessSeries" in state) candidates.delete("chess");
  if ("fitmind" in links || "fitmindSeries" in state) candidates.delete("meditation");
  keepReferences(diary, candidates);
  return [...candidates];
}

export function withoutUnusedStarters(state) {
  const remove = new Set(removableStarterIds(state));
  const copy = structuredClone(state);
  if (remove.size) copy.habits = copy.habits.filter(habit => !remove.has(habit.id));
  return copy;
}
