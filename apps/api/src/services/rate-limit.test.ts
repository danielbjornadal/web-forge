import { expect, it } from "vitest";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { actionLimiter, costlyActions } from "./rate-limit";

const agent: Principal = {
  kind: "api_key",
  keyId: "k1",
  workspaceId: "w",
  scopes: [],
  siteId: null,
};
const other: Principal = {
  kind: "api_key",
  keyId: "k2",
  workspaceId: "w",
  scopes: [],
  siteId: null,
};

it("holds a principal to its publishes per 10 minutes, apart from other principals", () => {
  let now = 0;
  const limiter = actionLimiter(() => now);
  for (let i = 0; i < costlyActions.publish; i++) limiter.take(agent, "publish");
  const refused = (() => {
    try {
      limiter.take(agent, "publish");
    } catch (error) {
      return error;
    }
  })();
  expect(refused).toBeInstanceOf(AppError);
  expect(refused).toMatchObject({ code: "rate_limited", details: { action: "publish" } });
  expect(() => limiter.take(other, "publish")).not.toThrow();
  expect(() => limiter.take(agent, "media")).not.toThrow();
  now += 10 * 60_000;
  expect(() => limiter.take(agent, "publish")).not.toThrow();
});
