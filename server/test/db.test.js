import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { openDb } from "../db.js";
import { hashPassword, passwordMatches } from "../auth.js";

function tmpDbPath() {
  return join(tmpdir(), `tracker-test-${randomUUID()}.json`);
}

function isolatedPath(t) {
  const dir = mkdtempSync(join(tmpdir(), "tracker-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "tracker.json");
}

test("пустая база отдаёт null-состояние", () => {
  const p = tmpDbPath();
  const db = openDb(p);
  assert.deepEqual(db.getState(), { state: null, updatedAt: 0 });
  db.close();
  rmSync(p, { force: true });
});

test("setState/getState роундтрип и upsert", () => {
  const p = tmpDbPath();
  const db = openDb(p);
  db.setState({ a: 1 }, 1000);
  assert.deepEqual(db.getState(), { state: { a: 1 }, updatedAt: 1000 });
  db.setState({ a: 2 }, 2000);
  assert.deepEqual(db.getState(), { state: { a: 2 }, updatedAt: 2000 });
  db.close();
  rmSync(p, { force: true });
});

test("состояние переживает переоткрытие базы", () => {
  const p = tmpDbPath();
  const db1 = openDb(p);
  db1.setState({ k: "v" }, 5);
  db1.close();
  const db2 = openDb(p);
  assert.deepEqual(db2.getState(), { state: { k: "v" }, updatedAt: 5 });
  db2.close();
  rmSync(p, { force: true });
});

test("файловая база хранит только хеши паролей и сессий, выход сохраняется после перезапуска", async t => {
  const path = isolatedPath(t);
  const password = "sample passphrase";
  const db = openDb(path);
  const credentials = await hashPassword(password);
  const again = await hashPassword(password);
  assert.notEqual(credentials.salt, again.salt);
  assert.notEqual(credentials.hash, again.hash);
  const first = db.createUser({ name: "One" }, {}, 1000, { login: "one", credentials });
  const second = db.startSession(first.userId);
  const saved = readFileSync(path, "utf8");
  for (const secret of [password, first.token, second.token]) assert.equal(saved.includes(secret), false);
  assert.equal(db.revokeSession(first.token), true);

  const reopened = openDb(path);
  assert.equal(reopened.getUserByToken(first.token), null);
  assert.equal(reopened.getUserByToken(second.token).id, first.userId);
  assert.equal(await passwordMatches(password, reopened.getLogin("one").credentials), true);
  for (const key of [null, undefined, "", " "]) assert.equal(reopened.getUserByToken(key), null);
});

test("старые токены работают и заменяются хешами при следующей записи", t => {
  const path = isolatedPath(t);
  writeFileSync(path, JSON.stringify({
    users: { old: { id: "old", token: "old-session", profile: {} }, bad: { id: "bad", token: null } },
    userStates: { old: { state: { private: true }, updatedAt: 1 } },
  }));
  const db = openDb(path);
  assert.equal(db.getUserByToken(null), null);
  assert.equal(db.getUserByToken("old-session").id, "old");
  db.setUserState("old", { private: true }, 2);
  assert.equal(readFileSync(path, "utf8").includes("old-session"), false);
  assert.equal(openDb(path).getUserByToken("old-session").id, "old");
  assert.equal(db.revokeSession("old-session"), true);
  assert.equal(db.getUserByToken("old-session"), null);
});

test("частые сохранения пользователей ограничивают только новые фоновые копии", t => {
  const path = isolatedPath(t);
  const db = openDb(path);
  db.setState({ first: true }, 1);
  const user = db.createUser({}, {}, 2);
  const dir = join(path, "..", "backups");
  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  for (let n = 3; n < 20; n++) db.setUserState(user.userId, { n }, n);
  assert.deepEqual(readdirSync(dir), files);
  assert.deepEqual(db.getUserState(user.userId).state, { n: 19 });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, files[0]), "utf8")).state, { first: true });
});
