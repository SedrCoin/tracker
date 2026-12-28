import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";

function sessionHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function issueSession(user) {
  const token = "trk_" + randomBytes(32).toString("hex");
  user.sessions = [...(user.sessions || []), sessionHash(token)].slice(-32);
  const { id: userId, login, profile, updatedAt } = user;
  return { userId, login, token, profile, updatedAt };
}

// Хранилище состояния — простой JSON-файл с атомарной записью (tmp + rename).
// Без внешних зависимостей и без node:sqlite, поэтому работает на Node ≥ 18.
// path === ":memory:" — состояние в памяти (для тестов).
export function openDb(path) {
  const isMem = path === ":memory:";
  let mem = null;
  if (!isMem) mkdirSync(dirname(path), { recursive: true });
  const backupDir = !isMem ? join(dirname(path), "backups") : null;

  function stamp() {
    return new Date().toISOString().replace(/[:.]/g, "-");
  }

  function backup() {
    if (isMem || !existsSync(path)) return null;
    mkdirSync(backupDir, { recursive: true });
    const p = join(backupDir, `tracker-${stamp()}.json`);
    copyFileSync(path, p);
    return p;
  }

  // Каждая копия содержит всю базу. Ограничиваем фоновые копии для всех
  // зарегистрированных пользователей и комнат вместе, без удаления старых файлов.
  let nextSharedBackup = 0;
  function backupShared() {
    const now = Date.now();
    if (now < nextSharedBackup) return;
    backup();
    nextSharedBackup = now + 3600_000;
  }

  function normalize(row) {
    if (!row) return { state: null, updatedAt: 0, users: {}, userStates: {}, rooms: {} };
    if (!row.users) row.users = {};
    for (const user of Object.values(row.users)) {
      // Перевод старых ключей в хеши без разрыва существующих сессий.
      if (typeof user.token === "string" && user.token.trim()) {
        user.sessions = [...(user.sessions || []), sessionHash(user.token)];
      }
      delete user.token;
    }
    if (!row.userStates) row.userStates = {};
    if (!row.rooms) row.rooms = {};
    if (!("state" in row)) row.state = null;
    if (!("updatedAt" in row)) row.updatedAt = 0;
    return row;
  }

  function isoToTime(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y || !m || !d) return NaN;
    return new Date(y, m - 1, d).getTime();
  }

  function cleanupRooms(row, now = Date.now()) {
    for (const [code, room] of Object.entries(row.rooms || {})) {
      const start = isoToTime(room.startDate);
      const ttl = ((Number(room.durationDays) || 1) + 60) * 86400000;
      if (Number.isFinite(start) && now - start > ttl) delete row.rooms[code];
    }
  }

  function roomCode(existing) {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (let tries = 0; tries < 100; tries++) {
      const bytes = randomBytes(8);
      const code = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
      if (!existing[code]) return code;
    }
    throw new Error("cannot allocate room code");
  }

  function participantId(existing) {
    let id;
    do {
      id = "p_" + randomBytes(3).toString("hex");
    } while (existing[id]);
    return id;
  }

  function participantSecret() {
    return randomBytes(32).toString("hex");
  }

  function read() {
    if (isMem) return mem;
    if (!existsSync(path)) return null;
    // Ошибка чтения базы не должна приводить к замене аккаунтов пустой базой.
    return JSON.parse(readFileSync(path, "utf8"));
  }
  function write(obj) {
    if (isMem) {
      mem = obj;
      return;
    }
    const tmp = path + ".tmp";
    writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
    renameSync(tmp, path); // атомарная замена — без частично записанного файла
  }

  return {
    getState() {
      const row = normalize(read());
      return row ? { state: row.state, updatedAt: row.updatedAt } : { state: null, updatedAt: 0 };
    },
    setState(stateObj, updatedAt) {
      const row = normalize(read());
      row.state = stateObj;
      row.updatedAt = updatedAt;
      backup();
      write(row);
      return updatedAt;
    },
    createUser(profile, initialState, updatedAt, { login, credentials } = {}) {
      const row = normalize(read());
      // После асинхронного scrypt проверяем уникальность и записываем без await.
      if (login && Object.values(row.users).some(user => user.login === login)) return null;
      const userId = randomUUID();
      row.users[userId] = { id: userId, login, credentials, profile, createdAt: updatedAt, updatedAt };
      const session = issueSession(row.users[userId]);
      row.userStates[userId] = { state: initialState, updatedAt };
      backupShared();
      write(row);
      return session;
    },
    getLogin(login) {
      const user = Object.values(normalize(read()).users).find(u => u.login === login);
      return user ? { id: user.id, credentials: user.credentials } : null;
    },
    startSession(userId) {
      const row = normalize(read());
      const user = row.users[userId];
      if (!user) return null;
      const session = issueSession(user);
      write(row);
      return session;
    },
    revokeSession(token) {
      if (typeof token !== "string" || !token.trim()) return false;
      const hash = sessionHash(token);
      const row = normalize(read());
      const user = Object.values(row.users).find(u => u.sessions?.includes(hash));
      if (!user) return false;
      user.sessions = user.sessions.filter(value => value !== hash);
      write(row);
      return true;
    },
    getUserByToken(token) {
      if (typeof token !== "string" || !token.trim()) return null;
      const hash = sessionHash(token);
      const user = Object.values(normalize(read()).users).find(u => u.sessions?.includes(hash));
      return user ? { id: user.id, login: user.login, profile: user.profile } : null;
    },
    getUserState(userId) {
      const row = normalize(read());
      const item = row.userStates[userId];
      return item ? { state: item.state, updatedAt: item.updatedAt } : { state: null, updatedAt: 0 };
    },
    setUserState(userId, stateObj, updatedAt) {
      const row = normalize(read());
      row.userStates[userId] = { state: stateObj, updatedAt };
      if (row.users[userId]) row.users[userId].updatedAt = updatedAt;
      backupShared();
      write(row);
      return updatedAt;
    },
    getIntegrations(account) {
      return normalize(read()).integrations?.[account] || {};
    },
    findPhoneAccount(key) {
      if (!/^phone_[a-f0-9]{64}$/.test(key || "")) return null;
      const entries = Object.entries(normalize(read()).integrations || {});
      return entries.find(([, data]) => data.phoneKey === key)?.[0] || null;
    },
    updateIntegrations(account, changes) {
      const row = normalize(read());
      row.integrations ||= {};
      row.integrations[account] = { ...row.integrations[account], ...changes };
      write(row);
    },
    createRoom(roomInput, creatorName, now = Date.now()) {
      const row = normalize(read());
      cleanupRooms(row, now);
      if (Object.keys(row.rooms).length >= 20) {
        const err = new Error("room limit");
        err.code = "ROOM_LIMIT";
        throw err;
      }
      const code = roomCode(row.rooms);
      const pId = participantId({});
      const secret = participantSecret();
      const cleanName = String(creatorName || "Участник").trim().slice(0, 30) || "Участник";
      row.rooms[code] = {
        code,
        name: roomInput.name,
        durationDays: roomInput.durationDays,
        startDate: roomInput.startDate,
        strict: !!roomInput.strict,
        rules: Array.isArray(roomInput.rules) ? roomInput.rules : [],
        createdAt: now,
        participants: {
          [pId]: { name: cleanName, secret, checks: roomInput.checks || {}, status: "active", joinedAt: now },
        },
      };
      backupShared();
      write(row);
      return { code, participantId: pId, secret, room: row.rooms[code] };
    },
    getRoom(code) {
      const row = normalize(read());
      cleanupRooms(row);
      return row.rooms[String(code || "").toUpperCase()] || null;
    },
    joinRoom(code, name, now = Date.now()) {
      const row = normalize(read());
      cleanupRooms(row, now);
      const room = row.rooms[String(code || "").toUpperCase()];
      if (!room) return null;
      const cleanName = String(name || "").trim().slice(0, 30);
      if (!cleanName) {
        const err = new Error("bad name");
        err.code = "BAD_NAME";
        throw err;
      }
      const participants = room.participants || (room.participants = {});
      if (Object.keys(participants).length >= 10) {
        const err = new Error("room full");
        err.code = "ROOM_FULL";
        throw err;
      }
      if (Object.values(participants).some((p) => p.name.toLowerCase() === cleanName.toLowerCase() && p.status !== "stopped")) {
        const err = new Error("duplicate name");
        err.code = "DUPLICATE_NAME";
        throw err;
      }
      const pId = participantId(participants);
      const secret = participantSecret();
      participants[pId] = { name: cleanName, secret, checks: {}, status: "active", joinedAt: now };
      backupShared();
      write(row);
      return { participantId: pId, secret, room };
    },
    updateRoomParticipant(code, participantId, update, now = Date.now()) {
      const row = normalize(read());
      cleanupRooms(row, now);
      const room = row.rooms[String(code || "").toUpperCase()];
      if (!room || !room.participants || !room.participants[participantId]) return null;
      const participant = room.participants[participantId];
      update(participant, room);
      backupShared();
      write(row);
      return room;
    },
    backup,
    close() {},
  };
}
