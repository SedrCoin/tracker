import { extractBearer, hashPassword, passwordMatches, tokenMatches } from "./auth.js";
import { clientIp, createRateLimiter } from "./rateLimit.js";
import { randomBytes } from "node:crypto";
import { createActivityReader, validActivityDate } from "./activity.js";

function sendJson(res, status, obj, cors) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors });
  res.end(JSON.stringify(obj));
}

function readBody(req, maxBody) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let aborted = false;
    req.on("data", (c) => {
      if (aborted) return;
      size += c.length;
      if (size > maxBody) {
        aborted = true;
        req.resume(); // дренируем остаток, но не копим — чтобы ответ 413 ушёл
        reject(Object.assign(new Error("too large"), { code: "TOO_LARGE" }));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createApp({ db, token, allowOrigin, maxBody, trustRealIp = false,
  allow = createRateLimiter({ max: 60, windowMs: 60_000 }),
  allowRegister = createRateLimiter({ max: 4, windowMs: 60_000 }),
  allowLogin = createRateLimiter({ max: 12, windowMs: 60_000 }),
  fatsecret = null, diary = null, activity = createActivityReader(), legacyDuolingo = "" }) {
  const handleCredentials = createCredentialsHandler({ db, maxBody });
  const cors = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  };

  return async function handler(req, res) {
    const url = new URL(req.url, "http://localhost");
    let path = url.pathname;
    if (path === "/trackerapi") path = "/";
    if (path.startsWith("/trackerapi/")) path = path.slice("/trackerapi".length);

    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }

    if (req.method === "GET" && path === "/health") {
      sendJson(res, 200, { ok: true }, cors);
      return;
    }

    const ip = clientIp(req, trustRealIp);
    if (path === "/auth/register" || path === "/auth/login") {
      const register = path === "/auth/register";
      if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" }, cors);
      if (!(register ? allowRegister : allowLogin)(ip)) {
        return sendJson(res, 429, { error: "rate limited" }, cors);
      }
      return handleCredentials(req, res, cors, register);
    }

    const provided = extractBearer(req.headers.authorization);
    const legacy = tokenMatches(token, provided);
    const user = legacy ? null : db.getUserByToken(provided);
    const account = legacy ? "legacy" : user?.id;
    const phoneUpload = ["/integrations/fitmind", "/integrations/chess"].includes(path) && req.method === "POST";
    const keyAccount = phoneUpload ? db.findPhoneAccount(provided) : null;
    const principal = keyAccount || account;
    if (!allow(principal ? "account:" + principal : "ip:" + ip)) {
      return sendJson(res, 429, { error: "rate limited" }, cors);
    }

    if (path === "/auth/logout") {
      if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" }, cors);
      if (!user || !db.revokeSession(provided)) return sendJson(res, 401, { error: "unauthorized" }, cors);
      return sendJson(res, 200, { ok: true }, cors);
    }

    if (path === "/auth/me") {
      if (req.method !== "GET") return sendJson(res, 405, { error: "method not allowed" }, cors);
      if (legacy) return sendJson(res, 200, { legacy: true, profile: null }, cors);
      if (!user) return sendJson(res, 401, { error: "unauthorized" }, cors);
      return sendJson(res, 200, { legacy: false, userId: user.id, login: user.login, profile: user.profile }, cors);
    }

    if (path === "/backup") {
      await handleBackup(req, res, { db, legacy, cors });
      return;
    }

    if (path === "/state") {
      await handleState(req, res, { db, legacy, user, provided, maxBody, cors });
      return;
    }

    if (path === "/rooms" || path.startsWith("/rooms/")) {
      await handleRooms(req, res, { db, legacy, user, maxBody, cors, path });
      return;
    }

    if (path === "/foods/search" || path === "/foods/get") {
      await handleFoods(req, res, { account, fatsecret, cors, path, url });
      return;
    }

    if (path.startsWith("/integrations/")) {
      res.setHeader("Cache-Control", "no-store");
      await handleIntegration(req, res, { db, account, provided, phoneUpload, keyAccount, maxBody, cors, path, url, diary, activity, legacyDuolingo });
      return;
    }

    sendJson(res, 404, { error: "not found" }, cors);
  };
}

async function handleIntegration(req, res, { db, account, provided, phoneUpload, keyAccount, maxBody, cors, path, url, diary, activity, legacyDuolingo }) {
  const send = (status, data) => sendJson(res, status, data, cors);
  if (phoneUpload ? !keyAccount : !account) return send(401, { error: "unauthorized" });
  let body = {};
  if (req.method === "POST") {
    try {
      body = await readJson(req, Math.min(maxBody, 8192)) || {};
    } catch (error) {
      return send(error.code === "TOO_LARGE" ? 413 : 400, { error: "invalid payload" });
    }
  }
  const linked = db.getIntegrations(keyAccount || account);
  const latest = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  try {
    if (phoneUpload && !db.findPhoneAccount(provided)) return send(401, { error: "unauthorized" });
    if (path === "/integrations/fitmind" && phoneUpload) {
      const dates = Array.isArray(body.dates) ? body.dates : [body.date];
      if (dates.length > 90 || !dates.every(date => validActivityDate(date) && date <= latest)) {
        return send(400, { error: "invalid dates" });
      }
      const previous = linked.fitmindDates || [];
      const merged = [...new Set([...previous, ...dates])].sort();
      if (merged.length !== previous.length) db.updateIntegrations(keyAccount, { fitmindDates: merged });
      return send(200, { ok: true });
    }
    if (path === "/integrations/fitmind" && req.method === "GET") {
      return send(200, { dates: linked.fitmindDates || [] });
    }
    if (path === "/integrations/chess" && phoneUpload) {
      const { date, count, done } = body;
      if (!validActivityDate(date) || date > latest || !Number.isSafeInteger(count) || count < 0 ||
          count > 100_000 || (done !== undefined && typeof done !== "boolean") || (done && count === 0)) {
        return send(400, { error: "invalid streak" });
      }
      const state = keyAccount === "legacy" ? db.getState().state : db.getUserState(keyAccount).state;
      const previous = linked.chessStreak || state?.chessSeries;
      if (!previous || date >= previous.date) {
        const incremented = previous && date <= addDays(previous.date, 1) && count === previous.count + 1;
        const completed = (done ?? incremented) || (previous?.date === date && previous.done && previous.count === count);
        db.updateIntegrations(keyAccount, { chessStreak: { date, count, done: !!completed } });
      }
      return send(200, { ok: true });
    }
    if (path === "/integrations/chess" && req.method === "GET") {
      return send(200, { streak: linked.chessStreak || null });
    }
    if (path === "/integrations/phone-key" && req.method === "POST") {
      const key = linked.phoneKey || "phone_" + randomBytes(32).toString("hex");
      if (!linked.phoneKey) db.updateIntegrations(account, { phoneKey: key });
      return send(200, { key });
    }
    if (path === "/integrations/activity" && req.method === "GET") {
      const username = (url.searchParams.get("username") ?? (account === "legacy" ? legacyDuolingo : "")).toLowerCase();
      if (!username) return send(200, { username: "", streak: null });
      if (!/^[a-z0-9_-][a-z0-9_.-]{0,39}$/.test(username)) return send(400, { error: "invalid username" });
      return send(200, { username, ...(await activity.duolingo(username)) });
    }
    if (path === "/integrations/fatsecret" && req.method === "GET") {
      const date = url.searchParams.get("date");
      if (!date) return send(200, { available: !!diary, connected: !!diary && !!linked.fatsecret });
      if (!diary || !linked.fatsecret) return send(409, { error: "diary not connected" });
      if (!validActivityDate(date) || date > latest) return send(400, { error: "invalid date" });
      return send(200, { meals: await diary.read(linked.fatsecret, date) });
    }
    if (path === "/integrations/fatsecret" && req.method === "POST") {
      if (!diary) return send(503, { error: "diary not configured" });
      if (body.action === "start") {
        const { pending, authorizeUrl } = await diary.start();
        db.updateIntegrations(account, { fatsecretPending: { ...pending, until: Date.now() + 15 * 60_000 } });
        return send(200, { authorizeUrl });
      }
      if (body.action === "disconnect") {
        db.updateIntegrations(account, { fatsecret: null, fatsecretPending: null });
        return send(200, { connected: false });
      }
      if (body.action === "finish") {
        const pending = linked.fatsecretPending;
        if (!pending || pending.until <= Date.now()) return send(409, { error: "authorization expired" });
        if (typeof body.verifier !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.verifier)) {
          return send(400, { error: "invalid code" });
        }
        const access = await diary.finish(pending, body.verifier);
        if (pending.token !== db.getIntegrations(account).fatsecretPending?.token) {
          return send(409, { error: "authorization expired" });
        }
        db.updateIntegrations(account, { fatsecret: access, fatsecretPending: null });
        return send(200, { connected: true });
      }
      return send(400, { error: "invalid action" });
    }
    return send(404, { error: "not found" });
  } catch (error) {
    return send(error.status === 404 ? 404 : 502, { error: "provider unavailable" });
  }
}

async function readJson(req, maxBody) {
  const raw = await readBody(req, maxBody);
  if (!raw) return {};
  return JSON.parse(raw);
}

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(iso, n) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function validISO(iso) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""));
}

function cleanRules(rules) {
  if (!Array.isArray(rules)) return [];
  return rules.map((r) => String(r || "").trim().slice(0, 120)).filter(Boolean).slice(0, 12);
}

function publicRoom(room) {
  const participants = {};
  for (const [id, p] of Object.entries((room && room.participants) || {})) {
    participants[id] = {
      name: p.name,
      checks: p.checks || {},
      status: p.status || "active",
      joinedAt: p.joinedAt,
    };
  }
  return {
    code: room.code,
    name: room.name,
    durationDays: room.durationDays,
    startDate: room.startDate,
    strict: !!room.strict,
    rules: room.rules || [],
    createdAt: room.createdAt,
    participants,
  };
}

async function handleRooms(req, res, { db, legacy, user, maxBody, cors, path }) {

  if (path === "/rooms") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" }, cors);
      return;
    }
    if (!legacy && !user) {
      sendJson(res, 401, { error: "unauthorized" }, cors);
      return;
    }
    let body;
    try {
      body = await readJson(req, maxBody);
    } catch (e) {
      sendJson(res, e.code === "TOO_LARGE" ? 413 : 400, { error: e.code === "TOO_LARGE" ? "too large" : "bad json" }, cors);
      return;
    }
    const durationDays = Math.max(1, Math.min(365, parseInt(body.durationDays, 10) || 0));
    const name = String(body.name || "").trim().slice(0, 80);
    const startDate = String(body.startDate || "").trim();
    if (!name || !durationDays || !validISO(startDate)) {
      sendJson(res, 400, { error: "bad room" }, cors);
      return;
    }
    try {
      const created = db.createRoom(
        {
          name,
          durationDays,
          startDate,
          strict: !!body.strict,
          rules: cleanRules(body.rules),
          checks: body.checks && typeof body.checks === "object" ? body.checks : {},
        },
        body.participantName || user?.profile?.name || "Участник"
      );
      sendJson(res, 200, { code: created.code, participantId: created.participantId, secret: created.secret, room: publicRoom(created.room) }, cors);
    } catch (e) {
      sendJson(res, e.code === "ROOM_LIMIT" ? 409 : 500, { error: e.code === "ROOM_LIMIT" ? "room limit" : "room create failed" }, cors);
    }
    return;
  }

  const match = /^\/rooms\/([A-Z0-9]{3,12})(?:\/(join|checkin|leave))?$/.exec(path);
  if (!match) {
    sendJson(res, 404, { error: "not found" }, cors);
    return;
  }
  const code = match[1].toUpperCase();
  const action = match[2] || "";

  if (!action && req.method === "GET") {
    const room = db.getRoom(code);
    if (!room) {
      sendJson(res, 404, { error: "room not found" }, cors);
      return;
    }
    sendJson(res, 200, { room: publicRoom(room) }, cors);
    return;
  }

  if (action === "join" && req.method === "POST") {
    let body;
    try {
      body = await readJson(req, maxBody);
    } catch {
      sendJson(res, 400, { error: "bad json" }, cors);
      return;
    }
    try {
      const joined = db.joinRoom(code, body.name);
      if (!joined) {
        sendJson(res, 404, { error: "room not found" }, cors);
        return;
      }
      sendJson(res, 200, { participantId: joined.participantId, secret: joined.secret, room: publicRoom(joined.room) }, cors);
    } catch (e) {
      const status = e.code === "BAD_NAME" ? 400 : 409;
      sendJson(res, status, { error: e.code === "ROOM_FULL" ? "room full" : e.code === "DUPLICATE_NAME" ? "duplicate name" : "bad name" }, cors);
    }
    return;
  }

  if ((action === "checkin" || action === "leave") && req.method === "POST") {
    let body;
    try {
      body = await readJson(req, maxBody);
    } catch {
      sendJson(res, 400, { error: "bad json" }, cors);
      return;
    }
    const room = db.getRoom(code);
    const participant = room && room.participants && room.participants[body.participantId];
    if (!room) {
      sendJson(res, 404, { error: "room not found" }, cors);
      return;
    }
    if (!participant || !tokenMatches(participant.secret, body.secret)) {
      sendJson(res, 401, { error: "unauthorized" }, cors);
      return;
    }
    if (action === "checkin") {
      const date = String(body.date || "");
      const endDate = addDays(room.startDate, (Number(room.durationDays) || 1) - 1);
      if (!validISO(date) || date < room.startDate || date > endDate || date > todayISO()) {
        sendJson(res, 400, { error: "bad date" }, cors);
        return;
      }
      const updated = db.updateRoomParticipant(code, body.participantId, (p) => {
        if (!p.checks || typeof p.checks !== "object") p.checks = {};
        p.checks[date] = !!body.done;
      });
      sendJson(res, 200, { room: publicRoom(updated) }, cors);
      return;
    }
    const updated = db.updateRoomParticipant(code, body.participantId, (p) => {
      p.status = "stopped";
    });
    sendJson(res, 200, { room: publicRoom(updated) }, cors);
    return;
  }

  sendJson(res, 405, { error: "method not allowed" }, cors);
}

async function handleBackup(req, res, { db, legacy, cors }) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "method not allowed" }, cors);
    return;
  }
  if (!legacy) {
    sendJson(res, 401, { error: "unauthorized" }, cors);
    return;
  }
  sendJson(res, 200, { ok: true, path: db.backup() }, cors);
}

function createCredentialsHandler({ db, maxBody }) {
  // Две параллельные операции scrypt занимают около 64 МиБ. Не копим очередь.
  let running = 0;
  return async function handleCredentials(req, res, cors, register) {
    const send = (status, data) => sendJson(res, status, data, cors);
    let parsed;
    try {
      parsed = await readJson(req, register ? maxBody : Math.min(maxBody, 4096));
    } catch (error) {
      return send(error.code === "TOO_LARGE" ? 413 : 400, { error: "invalid payload" });
    }
    const rawLogin = typeof parsed?.login === "string" ? parsed.login.trim() : "";
    const password = parsed?.password;
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(rawLogin) || typeof password !== "string" ||
        password.length < 8 || password.length > 128) {
      return send(400, { error: "invalid credentials" });
    }
    const login = rawLogin.toLowerCase();
    const { profile, state } = parsed;
    if (register && (!profile || typeof profile.name !== "string" || !profile.name.trim() ||
        !state || typeof state !== "object" || Array.isArray(state))) {
      return send(400, { error: "invalid profile or state" });
    }
    if (running >= 2) return send(429, { error: "rate limited" });
    running++;
    try {
      if (!register) {
        const user = db.getLogin(login);
        const valid = await passwordMatches(password, user?.credentials);
        const session = valid && user && db.startSession(user.id);
        return session ? send(200, session) : send(401, { error: "invalid credentials" });
      }

      const cleanProfile = {
        name: profile.name.trim().slice(0, 80),
        height: profile.height ? Number(profile.height) : null,
        weight: profile.weight ? Number(profile.weight) : null,
        photo: typeof profile.photo === "string" ? profile.photo : "",
        measurements: profile.measurements && typeof profile.measurements === "object" ? profile.measurements : {},
      };
      const credentials = await hashPassword(password);
      const session = db.createUser(cleanProfile, state, Date.now(), { login, credentials });
      return session ? send(200, session) : send(409, { error: "login taken" });
    } finally {
      running--;
    }
  };
}

async function handleFoods(req, res, { account, fatsecret, cors, path, url }) {
  if (!account) {
    sendJson(res, 401, { error: "unauthorized" }, cors);
    return;
  }
  if (!fatsecret) {
    sendJson(res, 503, { error: "fatsecret not configured" }, cors);
    return;
  }
  try {
    if (path === "/foods/search") {
      const q = (url.searchParams.get("q") || "").trim();
      if (!q) {
        sendJson(res, 400, { error: "empty query" }, cors);
        return;
      }
      sendJson(res, 200, { foods: await fatsecret.searchFoods(q) }, cors);
      return;
    }
    // /foods/get
    const id = (url.searchParams.get("id") || "").trim();
    if (!id) {
      sendJson(res, 400, { error: "no id" }, cors);
      return;
    }
    sendJson(res, 200, { food: await fatsecret.getFood(id) }, cors);
  } catch (e) {
    sendJson(res, 502, { error: String((e && e.message) || e) }, cors);
  }
}

async function handleState(req, res, { db, legacy, user, provided, maxBody, cors }) {

  if (!legacy && !user) {
    sendJson(res, 401, { error: "unauthorized" }, cors);
    return;
  }

  if (req.method === "GET") {
    sendJson(res, 200, legacy ? db.getState() : db.getUserState(user.id), cors);
    return;
  }

  if (req.method === "PUT") {
    let raw;
    try {
      raw = await readBody(req, maxBody);
    } catch (e) {
      if (e.code === "TOO_LARGE") {
        sendJson(res, 413, { error: "too large" }, cors);
        return;
      }
      sendJson(res, 400, { error: "bad body" }, cors);
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      sendJson(res, 400, { error: "invalid json" }, cors);
      return;
    }
    if (!parsed || typeof parsed !== "object" || !("state" in parsed)) {
      sendJson(res, 400, { error: "missing state" }, cors);
      return;
    }
    // Пока клиент передавал дневник, сессия могла завершиться.
    if (!legacy && db.getUserByToken(provided)?.id !== user.id) {
      return sendJson(res, 401, { error: "unauthorized" }, cors);
    }
    // Проверка версии и сохранение в однопроцессной БД выполняются без await.
    const current = legacy ? db.getState() : db.getUserState(user.id);
    if (Object.hasOwn(parsed, "baseUpdatedAt") && parsed.baseUpdatedAt !== current.updatedAt) {
      return sendJson(res, 409, { error: "state changed", updatedAt: current.updatedAt }, cors);
    }
    const incoming = Number(parsed.updatedAt);
    const updatedAt = Math.max(current.updatedAt + 1, Date.now(),
      Number.isSafeInteger(incoming) && incoming < Number.MAX_SAFE_INTEGER ? incoming : 0);
    if (legacy) db.setState(parsed.state, updatedAt);
    else db.setUserState(user.id, parsed.state, updatedAt);
    sendJson(res, 200, { updatedAt }, cors);
    return;
  }

  sendJson(res, 405, { error: "method not allowed" }, cors);
}
