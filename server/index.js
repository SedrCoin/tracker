import { createServer } from "node:http";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { createApp } from "./app.js";
import { createRateLimiter } from "./rateLimit.js";
import { createFatSecret } from "./fatsecret.js";
import { createFatSecretDiary } from "./fatsecret-diary.js";

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const allow = createRateLimiter({ max: 60, windowMs: 60_000 });
const fatsecret = cfg.fatsecret ? createFatSecret(cfg.fatsecret) : null;
const app = createApp({
  db,
  token: cfg.token,
  trustRealIp: cfg.trustRealIp,
  allowOrigin: cfg.allowOrigin,
  maxBody: cfg.maxBody,
  allow,
  fatsecret,
  legacyDuolingo: cfg.legacyDuolingo,
  diary: cfg.fatsecretDiary ? createFatSecretDiary(cfg.fatsecretDiary) : null,
});

createServer((req, res) => {
  app(req, res).catch(error => {
    console.error("tracker request failed:", error.code || error.name);
    if (res.headersSent) return res.destroy();
    res.writeHead(500, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": cfg.allowOrigin,
    });
    res.end(JSON.stringify({ error: "tracker request failed" }));
  });
}).listen(cfg.port, "127.0.0.1", () => {
  console.log(
    `tracker-server on 127.0.0.1:${cfg.port}, db=${cfg.dbPath}, fatsecret=${fatsecret ? "on" : "off"}`
  );
});
