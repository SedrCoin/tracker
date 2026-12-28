import { defaultState, toISO } from "./logic.js?v=20261228-01";
import { authenticate, connectAccount, loadSyncConfig } from "./sync.js?v=20261228-01";
import { removableStarterIds, withoutUnusedStarters } from "./starter-habits.js?v=20261228-01";

const authError = error => {
  if (error.registered) return "Аккаунт создан. Войди с тем же логином и паролем.";
  if (error.name === "QuotaExceededError") return "Не хватает места на устройстве для копии дневника.";
  return ({
    400: "Проверь имя, логин и пароль.",
    401: "Не удалось войти. Проверь данные для входа.",
    409: "Логин занят. Выбери другой или войди в аккаунт.",
    413: "Для переноса уменьши размер фотографий в профиле.",
    429: "Слишком много попыток. Попробуй через минуту.",
  })[error.status] || "Нет связи с сервером. Проверь интернет и повтори попытку.";
};

function buildDiary(form, local) {
  const state = local
    ? (form.get("clean") ? withoutUnusedStarters(local) : structuredClone(local))
    : defaultState();
  const profile = state.settings.profile;
  profile.name = form.get("display").trim();
  if (local) return state;
  const date = toISO(new Date());
  for (const field of ["weight", "height", "biceps", "waist", "thigh", "chest"]) {
    const value = Number(form.get(field));
    if (!(value > 0) || !Number.isFinite(value)) continue;
    if (field === "weight" || field === "height") profile[field] = value;
    else profile.measurements[field] = value;
  }
  if (profile.weight) state.weighIns.push({ date, weight: profile.weight });
  if (Object.keys(profile.measurements).length) state.measurements.push({ date, ...profile.measurements });
  return state;
}

// Данные старого профиля используются только по кнопке «Создать и перенести».
// Вход отправляет только логин и пароль, даже при наличии дневника на устройстве.
export function showAccountForm(root, { apiUrl, local, initialLogin, onDone, onSkip, measurements }) {
  const removable = local ? removableStarterIds(local) : [];
  const fetcher = window.fetch.bind(window);
  let name = local?.settings.profile?.name || "";
  let login = "";
  function render(signIn, keyMode = false) {
    const register = !signIn && !keyMode;
    const transfer = register && local;
    const title = keyMode ? "Вход по ключу" : signIn ? "Вход" : transfer ? "Перенос дневника" : "Регистрация";
    const submit = register ? (transfer ? "Создать и перенести" : "Создать аккаунт") : "Войти";
    root.innerHTML = `
      <form class="auth-form" method="post">
        <div class="auth-brand"><svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
          <rect x="1" y="1" width="30" height="30" rx="9" fill="currentColor"/>
          <path d="m8 16 5 5 11-11" fill="none" stroke="#181818" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.3"/>
        </svg>Трекер</div>
        <h1>${title}</h1>
        ${transfer ? '<p>Здесь уже есть записи. Создай аккаунт, чтобы перенести их на сервер и открыть на других устройствах.</p>'
          : signIn && local ? '<p>Откроется дневник этого аккаунта. Записи из браузера в него не попадут.</p>' : ""}
        ${register ? '<label class="onboard-field">Имя<input id="auth-name" name="display" required maxlength="80" autocomplete="name"></label>' : ""}
        ${keyMode ? '<label class="onboard-field">Ключ синхронизации<input id="auth-key" type="password" name="key" autocomplete="off" required></label>'
          : `<label class="onboard-field">Логин<input id="auth-login" name="login" required maxlength="40" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username" ${register ? 'placeholder="Латиница, цифры, точка, _ или -"' : ""}></label>
          <label class="onboard-field">Пароль<input id="auth-password" name="password" type="password" required maxlength="128" autocomplete="${register ? "new-password" : "current-password"}" ${register ? 'placeholder="Минимум 8 символов"' : ""}></label>`}
        ${register && !local ? `<details class="auth-optional"><summary>Рост, вес и замеры</summary><div class="onboard-grid">
          ${[["height","Рост, см"],["weight","Вес, кг"],...measurements.map(f => [f.key, f.name + ", см"])].map(([key,label]) =>
            `<label class="onboard-field">${label}<input type="number" min="0.1" max="999" step="0.1" inputmode="decimal" name="${key}"></label>`).join("")}
        </div></details>` : ""}
        ${transfer && removable.length ? `<label class="auth-clean"><input type="checkbox" name="clean" id="auth-clean"><span>Убрать привычки из шаблона (${removable.length})<small></small></span></label>` : ""}
        ${register ? '<p class="auth-privacy">Дневник хранится на сервере. Администратор имеет доступ к записям.</p>' : ""}
        <p role="alert" id="auth-error"></p>
        <button id="auth-submit" class="btn" type="submit">${submit}</button>
        <button type="button" class="auth-link" id="auth-switch">${keyMode ? "Войти по логину" : register ? "Уже есть аккаунт? Войти" : local ? "Перенести дневник с устройства" : "Создать аккаунт"}</button>
        ${signIn && !keyMode ? '<button type="button" class="auth-link secondary" id="auth-by-key">Войти по ключу</button>' : ""}
        ${onSkip ? '<button type="button" class="auth-link secondary" id="auth-skip">Пока без синхронизации</button>' : ""}
      </form>`;
    const form = root.querySelector("form");
    const error = form.querySelector("#auth-error");
    if (register) form.elements.display.value = name;
    if (!keyMode) form.elements.login.value = login;
    const list = form.querySelector(".auth-clean small");
    if (list) list.textContent = local.habits.filter(h => removable.includes(h.id)).map(h => h.name).join(", ");
    form.querySelector("#auth-switch").onclick = () => {
      if (register) name = form.elements.display.value;
      if (!keyMode) login = form.elements.login.value;
      render(keyMode || !signIn);
    };
    if (onSkip) form.querySelector("#auth-skip").onclick = onSkip;
    if (signIn && !keyMode) form.querySelector("#auth-by-key").onclick = () => render(true, true);
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.getAttribute("aria-busy") === "true") return;
      const data = new FormData(form);
      error.textContent = "";
      if (register && !data.get("display").trim()) { error.textContent = "Введи имя."; return; }
      if (!keyMode) {
        login = data.get("login").trim();
        if (!/^[a-zA-Z0-9._-]{3,40}$/.test(login)) {
          error.textContent = "Логин от 3 до 40 символов. Подойдут латинские буквы, цифры, точка, _ и -.";
          return;
        }
        if (data.get("password").length < 8) { error.textContent = "В пароле должно быть хотя бы 8 символов."; return; }
      }
      form.setAttribute("aria-busy", "true");
      for (const field of form.elements) field.disabled = true;
      try {
        if (keyMode) {
          await connectAccount(localStorage, { apiUrl, token: data.get("key").trim() }, fetcher);
        } else {
          const diary = register ? buildDiary(data, local) : null;
          await authenticate(localStorage, apiUrl, { login, password: data.get("password") }, diary, fetcher);
        }
        if (loadSyncConfig(localStorage).token) onDone();
      } catch (e) {
        if (e.registered) render(true);
        root.querySelector("#auth-error").textContent = authError(e);
        form.setAttribute("aria-busy", "false");
        for (const field of form.elements) field.disabled = false;
      }
    };
  }
  render(initialLogin);
}
