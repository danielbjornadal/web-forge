import { pino } from "pino";
import { expect, it } from "vitest";
import { turnstileVerifier } from "./turnstile";

const answering = (body: object) => (async () => Response.json(body)) as typeof fetch;

it.each([
  {
    name: "a token solved on the post's hostname",
    answer: { success: true, hostname: "bakeri.no" },
    hostname: "bakeri.no",
    accepted: true,
  },
  {
    name: "a token solved on another site",
    answer: { success: true, hostname: "frisor.no" },
    hostname: "bakeri.no",
    accepted: false,
  },
  {
    name: "a post without its hostname",
    answer: { success: true, hostname: "bakeri.no" },
    hostname: undefined,
    accepted: false,
  },
  {
    name: "a token Siteverify refuses",
    answer: { success: false, hostname: "bakeri.no" },
    hostname: "bakeri.no",
    accepted: false,
  },
])("accepts $name: $accepted", async ({ answer, hostname, accepted }) => {
  const verifier = turnstileVerifier({
    secretKey: "secret",
    logger: pino({ level: "silent" }),
    fetch: answering(answer),
  });
  expect(await verifier.verify("token", { ip: "203.0.113.7", hostname })).toBe(accepted);
});
