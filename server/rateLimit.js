import { isIP } from "node:net";

export function clientIp(req, trustRealIp = false) {
  const peer = req.socket.remoteAddress || "unknown";
  const real = req.headers["x-real-ip"];
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer);
  return trustRealIp && loopback && typeof real === "string" && isIP(real) ? real : peer;
}

// Фиксированное окно по ключу. Записи расположены по времени создания окна.
export function createRateLimiter({ max, windowMs, clock = Date.now, maxKeys = 10000 }) {
  const hits = new Map();
  return function allow(key) {
    const now = clock();
    for (const [oldKey, rec] of hits) {
      if (now - rec.windowStart < windowMs) break;
      hits.delete(oldKey);
    }
    const rec = hits.get(key);
    if (!rec) {
      if (hits.size >= maxKeys) return false;
      hits.set(key, { count: 1, windowStart: now });
      return true;
    }
    if (rec.count >= max) return false;
    rec.count += 1;
    return true;
  };
}
