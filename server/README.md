# Tracker API (сервер)

Node + JSON-файл (атомарная запись), без внешних зависимостей. Работает на Node ≥ 18.
Данные — один файл `data/tracker.json`; бэкап = копия этого файла.

## Локально
```bash
TRACKER_TOKEN=dev-token node index.js
# проверка: curl localhost:8787/health -> {"ok":true}
```

## Тесты
```bash
npm test
```

## Деплой без поддомена

1. Скопировать папку `server/` на сервер, напр. в `/opt/tracker/server`.
2. Сгенерировать токен: `openssl rand -hex 32` — сохранить.
3. Положить `tracker.service` в `/etc/systemd/system/tracker.service`, вписать токен и пути:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now tracker
   curl localhost:8787/health   # {"ok":true}
   ```
4. Прокинуть путь `/trackerapi/` в reverse-proxy домена.

   **nginx** — внутри существующего `server { ... }`:
   ```nginx
   location /trackerapi/ {
       proxy_pass http://127.0.0.1:8787/;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
   }
   ```
   затем `sudo nginx -t && sudo systemctl reload nginx`.

   **Caddy** — внутри существующего блока домена:
   ```
   handle_path /trackerapi/* {
       reverse_proxy 127.0.0.1:8787
   }
   ```
   затем `sudo systemctl reload caddy`.

5. Проверить снаружи: `curl https://ТВОЙ-ДОМЕН/trackerapi/health` → `{"ok":true}`.
6. В приложении (Настройки → Синхронизация): адрес `https://ТВОЙ-ДОМЕН/trackerapi`, ключ = токен.

Префикс `/trackerapi/` срезается прокси — Node видит `/health`, `/state`.

Для личной установки можно задать `TRACKER_LEGACY_DUOLINGO` с именем публичного профиля владельца. Трекер подхватит его при открытии с основным токеном синхронизации, если профиль Duolingo ещё не задан. Зарегистрированным аккаунтам эта настройка не передаётся.

## Дневник FatSecret

Задай на сервере `FATSECRET_OAUTH_KEY` и `FATSECRET_OAUTH_SECRET` для приложения с доступом к [трёхсторонней авторизации FatSecret OAuth 1.0](https://platform.fatsecret.com/docs/guides/authentication/oauth1/three-legged). Существующие `FATSECRET_CLIENT_ID` и `FATSECRET_CLIENT_SECRET` обслуживают поиск продуктов через OAuth 2.0. Для подключения личного дневника перезапусти сервер с новыми переменными и заверши авторизацию из «Настройки → Подключения».

Сервер хранит выданные FatSecret токены отдельно от состояния трекера. Ограничивай доступ к файлу данных и серверным копиям. Дневник передаётся по HTTPS для просмотра за выбранную дату. Данные ответа FatSecret не пишутся в локальное хранилище, серверный файл и экспорт трекера.
