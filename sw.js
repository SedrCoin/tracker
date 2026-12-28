const CACHE = "tracker-v44";
const ASSETS = [
  ".",
  "index.html",
  "challenge.html?v=20261006-02",
  "challenge.html",
  "styles.css?v=20261127-05",
  "src/app.js?v=20261228-01",
  "src/account-ui.js?v=20261228-01",
  "src/starter-habits.js?v=20261228-01",
  "src/day-pager.js?v=20261227-02",
  "src/integrations.js?v=20261228-01",
  "src/challenge-lite.js?v=20261006-02",
  "src/challenge-catalog.js",
  "src/logic.js?v=20261220-02",
  "src/logic.js?v=20261228-01",
  "src/exercise-catalog.js?v=20261227-01",
  "src/exercise-log.js?v=20261227-01",
  "src/exercise-picker.js?v=20261227-02",
  "src/exercise-history-view.js?v=20261227-01",
  "src/workout-prompt.js?v=20261226-01",
  "workout.css?v=20261227-01",
  "exercise-history.css?v=20261227-01",
  "src/cardio.js",
  "src/glass-tabs.js",
  "interface.css?v=20261228-01",
  "src/vendor/liquid-glass/core.js",
  "src/vendor/liquid-glass/map.js",
  "assets/anatomy/body.svg",
  "src/storage.js?v=20261228-01",
  "src/charts.js?v=20261127-05",
  "src/progress-map.js?v=20261220-02",
  "assets/progress/summit.png",
  "src/progress-art.js",
  "src/map-phrases.js?v=20261006-02",
  "src/sync.js?v=20261228-01",
  "manifest.json?v=20261127-05",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(ASSETS.map(path => new Request(path, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

// Network-first для своих файлов: когда есть сеть — всегда свежее (без залипания
// на старой версии), кэш обновляется попутно и служит запасным для офлайна.
// Чужие origin (наш API на blitsplus.ru и т.п.) не трогаем — пропускаем как есть.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || req.headers.has("Authorization") ||
      url.pathname.startsWith("/trackerapi/")) return;
  e.respondWith(
    fetch(req, req.mode === "navigate" ? { cache: "reload" } : undefined)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req))
  );
});
