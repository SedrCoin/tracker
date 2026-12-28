import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 32, SCRYPT);
  return { version: 1, salt: salt.toString("hex"), hash: hash.toString("hex") };
}

export async function passwordMatches(password, stored) {
  // Неизвестный логин требует тех же вычислений.
  const salt = stored ? Buffer.from(stored.salt, "hex") : Buffer.alloc(16);
  const expected = stored ? Buffer.from(stored.hash, "hex") : Buffer.alloc(32);
  const actual = await derive(password, salt, 32, SCRYPT);
  return expected.length === actual.length && timingSafeEqual(actual, expected) && stored?.version === 1;
}

export function extractBearer(headerValue) {
  if (!headerValue) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(headerValue);
  return m ? m[1] : null;
}

export function tokenMatches(expected, provided) {
  if (typeof expected !== "string" || !expected || typeof provided !== "string" || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false; // timingSafeEqual требует равной длины
  return timingSafeEqual(a, b);
}
