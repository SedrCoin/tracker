import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter, clientIp } from "../rateLimit.js";

test("пропускает до лимита, блокирует сверх, сбрасывается через окно", () => {
  let now = 0;
  const clock = () => now;
  const limit = createRateLimiter({ max: 3, windowMs: 1000, clock });
  assert.equal(limit("ip1"), true);
  assert.equal(limit("ip1"), true);
  assert.equal(limit("ip1"), true);
  assert.equal(limit("ip1"), false); // 4-й в окне — блок
  assert.equal(limit("ip2"), true); // другой IP не затронут
  now = 1001; // окно прошло
  assert.equal(limit("ip1"), true);
});

test("X-Real-IP принимается только от доверенного локального прокси", () => {
  const req = (remoteAddress, ip) => ({ socket: { remoteAddress }, headers: { "x-real-ip": ip } });
  assert.equal(clientIp(req("127.0.0.1", "192.0.2.1")), "127.0.0.1");
  assert.equal(clientIp(req("203.0.113.1", "192.0.2.1"), true), "203.0.113.1");
  assert.equal(clientIp(req("127.0.0.1", "192.0.2.1, 192.0.2.2"), true), "127.0.0.1");
  assert.equal(clientIp(req("::1", "192.0.2.1"), true), "192.0.2.1");
});
