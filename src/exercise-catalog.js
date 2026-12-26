// SVG region → short label, statistics group and other searchable names.
const regions = {
  chest: ["Грудь", "Грудь", "Грудные"],
  "upper-back": ["Спина", "Спина", "Мышцы верхней части спины", "Широчайшие"],
  "lower-back": ["Поясница", "Спина", "Разгибатели спины"],
  deltoids: ["Плечи", "Плечи", "Дельтовидные", "Дельты"],
  biceps: ["Бицепс", "Руки"],
  triceps: ["Трицепс", "Руки"],
  forearm: ["Предплечья", "Руки"],
  abs: ["Пресс", "Кор", "Прямая мышца живота"],
  obliques: ["Косые мышцы", "Кор", "Косые мышцы живота"],
  quadriceps: ["Квадрицепсы", "Ноги", "Передняя поверхность бедра"],
  hamstring: ["Бедро сзади", "Ноги", "Задняя поверхность бедра"],
  gluteal: ["Ягодицы", "Ноги", "Ягодичные"],
  calves: ["Икры", "Ноги", "Икроножные"],
};
export const muscleLabels = Object.fromEntries(Object.entries(regions).map(([key, [label]]) => [key, label]));

// Relative involvement, not measured percentages. A movement still counts in
// one statistics group. Exact library names take precedence over free-text rules.
function movement(pattern, group, levels, names, aliases = []) {
  return { pattern, group, levels, names, aliases };
}

const movements = [
  movement(/боков.*планк|поворот.*корпус|русск.*(твист|поворот)|дровосек/, "Кор",
    { obliques: 3, abs: 2 }, ["Боковые скручивания", "Русский твист", "Дровосек в кроссовере"]),
  movement(/пресс.*брусь|подъем.*(ног|колен).*(вис|упор|леж|турник|брусь)|скручив|планк|^пресс|sit.?up|crunch/, "Кор",
    { abs: 3, obliques: 2 }, [
      "Скручивания", "Обратные скручивания", "Скручивания в кроссовере", "Скручивания на наклонной скамье",
      "Подъём ног в висе", "Подъём коленей на брусьях", "Подъём ног лёжа", "Ситапы", "Велосипед на пресс",
    ]),
  movement(/ролик.*пресс|колесо.*пресс/, "Кор",
    { abs: 3, obliques: 2, deltoids: 1, "upper-back": 1 }, ["Выкаты с роликом для пресса"]),
  movement(/узк.*хват.*жим|жим.*узк.*хват|отжима.*(узк|алмаз|от скамь)|(?:обратн|алмазн).*отжим/, "Руки",
    { triceps: 3, chest: 2, deltoids: 1 }, ["Жим узким хватом", "Алмазные отжимания", "Обратные отжимания от скамьи"]),
  movement(/трицепс|французск.*жим|разгибани.*рук|разгибани.*блок/, "Руки",
    { triceps: 3 }, [
      "Французский жим лёжа", "Французский жим сидя", "Разгибание рук на блоке", "Разгибание рук с канатом",
      "Разгибание руки с гантелью в наклоне", "Разгибание рук из-за головы",
    ]),
  movement(/предплеч|запяст|эспандер.*кист|кистев.*эспандер/, "Руки",
    { forearm: 3 }, ["Сгибание запястий", "Разгибание запястий", "Кистевой эспандер"]),
  movement(/обратн.*бабочк|разведени.*наклон|тяга.*(лиц|подбород|задн.*дельт)|face.?pull/, "Плечи",
    { deltoids: 3, "upper-back": 2, biceps: 1 }, [
      "Тяга каната к лицу", "Тяга штанги к подбородку", "Обратная бабочка", "Разведение гантелей в наклоне",
    ]),
  movement(/(?:^|[^а-я])жим.*ног|leg press/, "Ноги", { quadriceps: 3, gluteal: 2, hamstring: 1 },
    ["Жим ногами", "Жим одной ногой", "Горизонтальный жим ногами"]),
  movement(/армейск|жим.*(плеч|вверх|стоя|сидя|над головой|арнольд)|overhead/, "Плечи",
    { deltoids: 3, triceps: 2, chest: 1 }, [
      "Армейский жим", "Жим гантелей сидя", "Жим гантелей стоя", "Жим Арнольда",
      "Жим на плечи в тренажёре", "Жим штанги сидя", "Жим гири над головой",
    ]),
  movement(/присед|пистолет|выпад|зашагив|запрыгив|squat|lunge/, "Ноги",
    { quadriceps: 3, gluteal: 2, hamstring: 1, abs: 1 }, [
      "Приседания", "Приседания со штангой", "Фронтальные приседания", "Приседания с гантелями",
      "Приседания в Смите", "Гакк-приседания", "Гоблет-присед", "Приседания сумо", "Пистолет",
      "Выпады", "Обратные выпады", "Выпады с гантелями", "Болгарские выпады", "Зашагивания на тумбу",
    ]),
  movement(/становая|становую|становой|румынск|мертв.*тяг|тяг.*прям.*ног|deadlift|наклон.*штанг.*плеч/, "Ноги",
    { hamstring: 3, gluteal: 3, "lower-back": 2, forearm: 1 }, [
      "Становая тяга", "Становая тяга сумо", "Румынская тяга", "Румынская тяга с гантелями",
      "Тяга на прямых ногах", "Наклоны со штангой на плечах",
    ]),
  movement(/сгибани.*ног|бицепс.*бедр|leg curl/, "Ноги",
    { hamstring: 3, calves: 1 }, ["Сгибание ног лёжа", "Сгибание ног сидя", "Сгибание одной ноги стоя"]),
  movement(/ягодич|мостик|отведени.*(ног|бедр)|разведени.*ног|хип.?траст|hip thrust/, "Ноги",
    { gluteal: 3, hamstring: 2 }, [
      "Ягодичный мост", "Ягодичный мост со штангой", "Ягодичный мост на одной ноге",
      "Разведение ног в тренажёре", "Отведение ноги назад в кроссовере",
    ]),
  movement(/икр|носк[иа]|calf/, "Ноги", { calves: 3 },
    ["Подъёмы на носки стоя", "Подъёмы на носки сидя", "Жим носками в тренажёре"]),
  movement(/разгибани.*ног/, "Ноги", { quadriceps: 3 }, ["Разгибание ног в тренажёре"]),
  movement(/гиперэкстенз/, "Спина", { "lower-back": 3, gluteal: 2, hamstring: 2 },
    ["Гиперэкстензия", "Обратная гиперэкстензия"]),
  movement(/пуловер|тяг.*прям.*рук/, "Спина", { "upper-back": 3, chest: 2, triceps: 1 },
    ["Пуловер с гантелью", "Пуловер в кроссовере", "Тяга верхнего блока прямыми руками"]),
  movement(/турник|подтяг|pull.?up|chin.?up/, "Спина",
    { "upper-back": 3, biceps: 2, forearm: 1 }, [
      "Подтягивания", "Подтягивания обратным хватом", "Подтягивания широким хватом",
      "Подтягивания нейтральным хватом", "Подтягивания в гравитроне", "Австралийские подтягивания",
    ], ["Турник", "Подтягивания", "Pull-up"]),
  movement(/шраг/, "Спина", { "upper-back": 3, forearm: 1 }, ["Шраги с гантелями", "Шраги со штангой"]),
  movement(/тяг[аиу]|lat pull|barbell row/, "Спина",
    { "upper-back": 3, biceps: 2, deltoids: 1, forearm: 1 }, [
      "Тяга верхнего блока", "Тяга верхнего блока обратным хватом", "Тяга верхнего блока узким хватом",
      "Тяга горизонтального блока", "Тяга штанги в наклоне", "Тяга гантели в наклоне",
      "Тяга гантелей с упором на скамью", "Тяга Т-грифа", "Тяга в рычажном тренажёре",
    ]),
  movement(/бицепс|молот|сгибани.*рук|curl/, "Руки",
    { biceps: 3, forearm: 2 }, [
      "Подъём штанги на бицепс", "Подъём гантелей на бицепс", "Сгибание рук с EZ-грифом",
      "Сгибание рук на скамье Скотта", "Сгибание рук на нижнем блоке", "Концентрированные сгибания",
      "Молотковые сгибания", "Сгибания обратным хватом",
    ]),
  movement(/бабочк|кроссовер|сведени.*рук|разводк.*леж/, "Грудь",
    { chest: 3, deltoids: 1 }, [
      "Бабочка", "Сведение рук в кроссовере", "Разведение гантелей лёжа", "Разведение гантелей на наклонной скамье",
    ]),
  movement(/плеч|дельт|мах.*(рук|гантел)|разведени.*гантел.*сторон/, "Плечи",
    { deltoids: 3, "upper-back": 1 }, [
      "Махи гантелями в стороны", "Подъём гантелей перед собой", "Махи в кроссовере", "Разведение рук в тренажёре на плечи",
    ]),
  movement(/брусь|\bdips?\b/, "Грудь", { chest: 3, triceps: 2, deltoids: 2 },
    ["Брусья", "Отжимания в гравитроне"], ["Отжимания на брусьях", "Dips"]),
  movement(/(?:^|[^а-я])(?:от)?жим|bench|push.?up/, "Грудь",
    { chest: 3, triceps: 2, deltoids: 2 }, [
      "Жим лёжа", "Жим штанги на наклонной скамье", "Жим гантелей лёжа", "Жим гантелей на наклонной скамье",
      "Жим в Смите лёжа", "Жим от груди в тренажёре", "Отжимания", "Отжимания с колен", "Отжимания с ногами на возвышении",
    ]),
  movement(/синди|cindy|берпи|бурпи/, "Всё тело",
    { quadriceps: 3, chest: 2, triceps: 2, abs: 1 }, ["Бёрпи", "Синди"]),
  movement(/мах.*гир|рывок.*гир|взятие.*груд/, "Всё тело",
    { gluteal: 3, hamstring: 2, "lower-back": 2, deltoids: 1 }, ["Махи гирей", "Рывок гири", "Взятие штанги на грудь"]),
  movement(/бокс/, "Всё тело", { deltoids: 3, obliques: 2, calves: 1 }, ["Удары по груше"]),
  movement(/гребл|гребн/, "Кардио", { "upper-back": 3, quadriceps: 2, biceps: 2, abs: 1 }, ["Гребной тренажёр"], ["Гребля"]),
  movement(/плаван|бассейн/, "Кардио", { "upper-back": 3, deltoids: 2, triceps: 2, quadriceps: 1 }, ["Плавание"]),
  movement(/скакал/, "Кардио", { calves: 3, quadriceps: 2, forearm: 1 }, ["Прыжки на скакалке"]),
  movement(/велосипед|велотренаж|сайкл/, "Кардио", { quadriceps: 3, gluteal: 2, calves: 1 }, ["Велосипед", "Велотренажёр"]),
  movement(/плиометр|бег|ходьб|эллипс|степпер|лыж/, "Кардио",
    { quadriceps: 3, calves: 2, gluteal: 2, hamstring: 1 },
    ["Бег", "Бег на дорожке", "Ходьба", "Ходьба в гору", "Эллипс", "Степпер", "Беговые лыжи"]),
];

const normalize = name => String(name || "").trim().toLowerCase().replaceAll("ё", "е");
const synonyms = new Map();
for (const names of [
  ["Жим лёжа", "Жим штанги лёжа", "Жим лёжа со штангой", "Bench press"],
  ["Подъём штанги на бицепс", "Подъём на бицепс", "Сгибание рук со штангой"],
  ["Тяга горизонтального блока", "Тяга нижнего блока", "Горизонтальная тяга"],
  ["Тяга верхнего блока", "Тяга блока к груди", "Вертикальная тяга"],
  ["Тяга штанги в наклоне", "Тяга штанги к поясу"],
  ["Тяга гантели в наклоне", "Тяга гантели к поясу"],
  ["Сгибание ног лёжа", "Бицепс бедра"],
  ["Тяга каната к лицу", "Лицевая тяга", "Face pull"],
  ["Ягодичный мост", "Хип траст", "Hip thrust"],
  ["Молотковые сгибания", "Молотки"],
  ["Разведение гантелей лёжа", "Разводка гантелей"],
  ["Бёрпи", "Бурпи"],
  ["Бег на дорожке", "Беговая дорожка"],
  ["Плавание", "Бассейн"],
]) {
  for (const name of names) synonyms.set(normalize(name), names);
}
const byName = new Map();
export const exerciseLibrary = movements.flatMap(item => item.names.map(name => {
  for (const alias of synonyms.get(normalize(name)) || [name]) byName.set(normalize(alias), item);
  return { name, type: item.group === "Кардио" ? "cardio" : "reps" };
}));

function movementByName(name) {
  const key = normalize(name);
  return byName.get(key) || movements.find(item => item.pattern.test(key));
}

// Kept for previously saved exercises with a single target.
export const targetOptions = {
  chest: ["Грудь", "Грудь", "chest"], back: ["Спина", "Спина", "upper-back"],
  shoulders: ["Плечи", "Плечи", "deltoids"], biceps: ["Бицепс", "Руки", "biceps"],
  triceps: ["Трицепс", "Руки", "triceps"], forearms: ["Предплечья", "Руки", "forearm"],
  thighs: ["Передняя поверхность бедра", "Ноги", "quadriceps"], hamstrings: ["Задняя поверхность бедра", "Ноги", "hamstring"],
  glutes: ["Ягодицы", "Ноги", "gluteal"], calves: ["Икры", "Ноги", "calves"],
  core: ["Кор", "Кор", "abs", "obliques"], full: ["Всё тело", "Всё тело", "quadriceps", "chest", "upper-back", "abs"],
};

function profile(exercise, automatic = movementByName(exercise.name)) {
  const manual = exercise.muscleLevels;
  const fallback = exercise.type === "cardio" ? "Кардио" : "Другое";
  if (manual && typeof manual === "object" && !Array.isArray(manual)) {
    const entries = Object.entries(manual)
      .filter(([id, level]) => Object.hasOwn(regions, id) && [1, 2, 3].includes(level))
      .sort((a, b) => b[1] - a[1]);
    // For ties, keep the first selected muscle as the statistics group.
    const group = entries.length && exercise.type !== "cardio" ? regions[entries[0][0]][1] : fallback;
    return { group, levels: Object.fromEntries(entries) };
  }
  if (Object.hasOwn(targetOptions, exercise.target)) {
    const [, group, primary, ...others] = targetOptions[exercise.target];
    // A previous single-group selection still benefits from known assistants
    // when the movement agrees with that selection.
    if (automatic?.group === group && automatic.levels[primary] === 3) return automatic;
    const levels = { [primary]: 3 };
    for (const id of others) levels[id] = 2;
    return { group, levels };
  }
  return automatic || { group: fallback, levels: {} };
}

export function muscleLevels(exercise) {
  return { ...profile(exercise).levels };
}

export function muscleProfile(exercise) {
  const { group, levels } = profile(exercise);
  return { group, muscles: Object.keys(levels) };
}

// Group each exercise once, using the strongest muscle for arm isolation work.
export function exerciseCategory(exercise) {
  if (exercise.type === "cardio") return "Кардио";
  const { group, muscles } = muscleProfile(exercise);
  return group === "Руки" ? muscleLabels[muscles[0]] || group : group;
}

export function exerciseSearchTerms(exercise) {
  const automatic = movementByName(exercise.name);
  const { group, levels } = profile(exercise, automatic);
  const aliases = synonyms.get(normalize(exercise.name)) || [];
  return [exercise.name, group, ...Object.keys(levels).flatMap(id => regions[id]), ...(automatic?.aliases || []), ...aliases];
}

export function dayMuscles(workouts) {
  const levels = {};
  const groups = new Set();
  for (const workout of workouts) {
    const done = workout.type === "cardio" ? !!String(workout.value || "").trim() || workout.cardio?.distance > 0 || workout.cardio?.minutes > 0
      : workout.sets?.some(reps => Number(reps) > 0);
    if (!done) continue;
    const entry = profile(workout);
    for (const [id, level] of Object.entries(entry.levels)) {
      groups.add(entry.group);
      levels[id] = Math.max(levels[id] || 0, level);
    }
  }
  const muscles = Object.keys(levels);
  const primary = new Set(muscles.filter(id => levels[id] === 3));
  return { muscles, primary, groups: [...groups], levels };
}

const backOnly = new Set(["upper-back", "lower-back", "gluteal", "hamstring"]);
const frontOnly = new Set(["biceps", "chest", "quadriceps", "abs", "obliques"]);
const colors = { 1: "#9b645d", 2: "#d95942", 3: "#ff492e" };

export function dayFigure(profile, side) {
  const view = side === "back" ? "back" : "front";
  const hidden = view === "back" ? frontOnly : backOnly;
  const levels = profile.levels || Object.fromEntries(profile.muscles.map(id => [id, profile.primary.has(id) ? 3 : 2]));
  const visible = Object.keys(regions).filter(id => !hidden.has(id) && Object.hasOwn(colors, levels[id]));
  const asset = "assets/anatomy/body.svg#";
  return `<svg class="muscle-figure" role="img" aria-label="Задействованные мышцы, вид ${view === "back" ? "сзади" : "спереди"}" viewBox="${view === "back" ? 750 : 30} 65 665 1310">
    <use href="${asset}${view}" fill="#6d7178"/>
    ${visible.map(id => `<use href="${asset}${view}-${id}" fill="${colors[levels[id]]}"/>`).join("")}
  </svg>`;
}
