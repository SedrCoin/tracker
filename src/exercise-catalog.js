// The first matching movement sets the statistics group. Assisting muscles only
// affect the diagram, so a compound lift counts once in the period totals.
const movements = [
  [/пресс.*брусь|подъем.*ног.*(вис|упор)|скручив|планк|^пресс(?:$| на | с )|sit.?up|crunch/i, "Кор", "abs", "obliques"],
  [/узк.*хват.*жим|жим.*узк.*хват/i, "Руки", "triceps", "chest"],
  [/трицепс|французск.*жим|разгибани.*рук/i, "Руки", "triceps"],
  [/обратн.*бабочк|разведени.*наклон/i, "Плечи", "deltoids", "upper-back"],
  [/предплеч|запяст/i, "Руки", "forearm"],
  [/жим.*ног|leg press/i, "Ноги", "quadriceps", "gluteal"],
  [/армейск|жим.*(плеч|вверх|стоя|над головой)|overhead/i, "Плечи", "deltoids", "triceps"],
  [/плеч|дельт|мах.*(рук|гантел)/i, "Плечи", "deltoids"],
  [/присед|пистолет|выпад|squat|lunge/i, "Ноги", "quadriceps", "gluteal"],
  [/становая|становую|румынск|deadlift/i, "Ноги", "hamstring", "gluteal", "lower-back"],
  [/сгибани.*ног/i, "Ноги", "hamstring"],
  [/ягодич|мостик/i, "Ноги", "gluteal", "hamstring"],
  [/икр|носк[иа]|calf/i, "Ноги", "calves"],
  [/разгибани.*ног/i, "Ноги", "quadriceps"],
  [/бабочк|кроссовер|сведени.*рук|разводк.*леж/i, "Грудь", "chest"],
  [/брусь|отжим|жим.*(леж|наклон|груд)|bench|push.?up|dip/i, "Грудь", "chest", "triceps", "deltoids"],
  [/турник|подтяг|тяга.*(блок|гантел|штанг|тренаж|наклон)|pull.?up|lat pull/i, "Спина", "upper-back", "biceps"],
  [/бицепс|молот|сгибани.*рук|curl/i, "Руки", "biceps", "forearm"],
  [/гиперэкстенз/i, "Спина", "lower-back", "gluteal"],
  [/синди|cindy|берпи|бурпи/i, "Всё тело", "quadriceps", "chest", "upper-back"],
  [/плиометр|бег|скакал|велосипед|ходьб/i, "Кардио", "quadriceps", "calves"],
  [/бокс/i, "Всё тело", "deltoids", "obliques", "calves"],
];

export const targetOptions = {
  chest: ["Грудь", "Грудь", "chest"], back: ["Спина", "Спина", "upper-back"],
  shoulders: ["Плечи", "Плечи", "deltoids"], biceps: ["Бицепс", "Руки", "biceps"],
  triceps: ["Трицепс", "Руки", "triceps"], forearms: ["Предплечья", "Руки", "forearm"],
  thighs: ["Передняя поверхность бедра", "Ноги", "quadriceps"], hamstrings: ["Задняя поверхность бедра", "Ноги", "hamstring"],
  glutes: ["Ягодицы", "Ноги", "gluteal"], calves: ["Икры", "Ноги", "calves"],
  core: ["Кор", "Кор", "abs", "obliques"], full: ["Всё тело", "Всё тело", "quadriceps", "chest", "upper-back", "abs"],
};

export function muscleProfile(exercise) {
  if (Object.hasOwn(targetOptions, exercise.target)) {
    const [, group, ...muscles] = targetOptions[exercise.target];
    return { group, muscles };
  }
  const name = String(exercise.name || "").toLowerCase().replaceAll("ё", "е");
  const match = movements.find(([pattern]) => pattern.test(name));
  if (!match) return { group: exercise.type === "cardio" ? "Кардио" : "Другое", muscles: [] };
  const [, group, ...muscles] = match;
  return { group, muscles };
}

export function frequentExercises(catalog, days, key) {
  const counts = new Map();
  for (const day of Object.values(days)) {
    for (const entry of day.workouts || []) {
      const name = key(entry.name);
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...catalog].sort((a, b) => (counts.get(key(b.name)) || 0) - (counts.get(key(a.name)) || 0)).slice(0, 3);
}

const backOnly = new Set(["upper-back", "lower-back", "gluteal", "hamstring"]);
const frontOnly = new Set(["biceps", "chest", "quadriceps", "abs", "obliques"]);

function muscleFigure(muscles, primary, view) {
  const visible = muscles.filter(muscle => !(view === "back" ? frontOnly : backOnly).has(muscle));
  const asset = "assets/anatomy/body.svg#";
  return `<svg class="muscle-figure" role="img" aria-label="Задействованные мышцы, вид ${view === "back" ? "сзади" : "спереди"}" viewBox="${view === "back" ? 750 : 30} 65 665 1310">
    <use href="${asset}${view}" fill="#6d7178"/>
    ${visible.map(muscle => `<use href="${asset}${view}-${muscle}" fill="${primary.has(muscle) ? "#fa5039" : "#b75445"}"/>`).join("")}
  </svg>`;
}

const muscleNames = {
  chest: "Грудные", triceps: "Трицепс", deltoids: "Дельтовидные", biceps: "Бицепс",
  forearm: "Предплечья", abs: "Прямая мышца живота", obliques: "Косые мышцы живота",
  "upper-back": "Мышцы верхней части спины", "lower-back": "Разгибатели спины",
  quadriceps: "Квадрицепсы", gluteal: "Ягодичные", hamstring: "Задняя поверхность бедра", calves: "Икроножные",
};

export function exerciseSearchTerms(exercise) {
  const { group, muscles } = muscleProfile(exercise);
  return [exercise.name, group, ...muscles.map(muscle => muscleNames[muscle])];
}

export function dayMuscles(workouts) {
  const muscles = new Set();
  const primary = new Set();
  const groups = new Set();
  for (const workout of workouts) {
    const done = workout.type === "cardio" ? !!String(workout.value || "").trim() || workout.cardio?.distance > 0 || workout.cardio?.minutes > 0
      : workout.sets?.some(reps => Number(reps) > 0);
    if (!done) continue;
    const profile = muscleProfile(workout);
    if (!profile.muscles.length) continue;
    groups.add(profile.group);
    primary.add(profile.muscles[0]);
    for (const muscle of profile.muscles) muscles.add(muscle);
  }
  return { muscles: [...muscles], primary, groups: [...groups] };
}

export function dayFigure(profile, side) {
  return muscleFigure(profile.muscles, profile.primary, side);
}
