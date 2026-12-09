import { Hono } from "hono";
import { pino } from "pino";
import { expect, it } from "vitest";
import type { AppEnv } from "../env";
import { onError } from "../errors";
import { addressLimiter } from "./rate-limit";

const app = new Hono<AppEnv>();
app.use(async (c, next) => {
  c.set("logger", pino({ level: "silent" }));
  await next();
});
app.onError(onError);
app.use(addressLimiter({ burst: 1, windowMs: 60_000 }));
app.get("*", (c) => c.text("ok"));

let run = 0;
const request = (peer: string, realIp?: string) =>
  app.request(
    `http://api.test/v1/me?run=${run}`,
    { headers: realIp ? { "x-real-ip": realIp } : {} },
    { incoming: { socket: { remoteAddress: peer, remotePort: 40_000 } } },
  );

it.each([
  {
    name: "visitors behind the ingress by their X-Real-IP",
    first: ["10.0.0.5", "203.0.113.1"],
    second: ["10.0.0.5", "203.0.113.2"],
    status: 200,
  },
  {
    name: "one visitor behind the ingress once",
    first: ["10.0.0.5", "203.0.113.3"],
    second: ["10.0.0.6", "203.0.113.3"],
    status: 429,
  },
  {
    name: "a public peer by its own address, whatever X-Real-IP it sends",
    first: ["198.51.100.4", "203.0.113.4"],
    second: ["198.51.100.4", "203.0.113.5"],
    status: 429,
  },
  {
    name: "an IPv6 visitor by their /64",
    first: ["10.0.0.5", "2001:db8:1:1::1"],
    second: ["10.0.0.5", "2001:db8:1:1::2"],
    status: 429,
  },
])("counts $name", async ({ first, second, status }) => {
  run++;
  expect((await request(first[0] ?? "", first[1])).status).toBe(200);
  const response = await request(second[0] ?? "", second[1]);
  expect(response.status).toBe(status);
  if (status === 429) expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
});
