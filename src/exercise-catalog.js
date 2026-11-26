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

export function muscleProfile(exercise) {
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

function muscleFigure(profile, view) {
  const { muscles } = profile;
  if (!muscles.length) return "";
  const visible = muscles.filter(muscle => !(view === "back" ? frontOnly : backOnly).has(muscle));
  const asset = "assets/anatomy/body.svg#";
  return `<svg class="muscle-figure" role="img" aria-label="Задействованные мышцы, вид ${view === "back" ? "сзади" : "спереди"}" viewBox="${view === "back" ? 750 : 30} 65 665 1310">
    <use href="${asset}${view}" fill="#bdbdbb"/>
    ${visible.map(muscle => `<use href="${asset}${view}-${muscle}" fill="${muscle === muscles[0] ? "#c43832" : "#e68b79"}"/>`).join("")}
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

export function musclePanel(exercise) {
  const profile = muscleProfile(exercise);
  if (!profile.muscles.length) return "";
  const labels = profile.muscles.map((m, i) => `<li class="${i ? "assisting" : "primary"}">${muscleNames[m]}</li>`).join("");
  const back = backOnly.has(profile.muscles[0]) || profile.muscles[0] === "triceps";
  return `<div class="muscle-panel" data-initial="${back ? "back" : "front"}">
    <div class="body-views">${muscleFigure(profile, "front")}${muscleFigure(profile, "back")}</div>
    <div><strong>${profile.group}</strong><ul>${labels}</ul><button type="button" data-turn-body>${back ? "Вид спереди" : "Вид сзади"}</button></div>
  </div>`;
}
