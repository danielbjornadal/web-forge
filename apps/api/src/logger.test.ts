import { Writable } from "node:stream";
import { createDb, sql } from "@forge/db";
import { afterAll, expect, it } from "vitest";
import { apiTestDatabaseUrl } from "../test/support";
import { createLogger } from "./logger";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 1 });
afterAll(() => close());

it("logs a failed query with its statement and without the values it was sent with", async () => {
  const error = await db
    .execute(sql`select ${"kari.nordmann@example.no\u0000"}::text as value`)
    .then(
      () => null,
      (failure: unknown) => failure,
    );
  expect(error).toBeInstanceOf(Error);

  let output = "";
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk.toString();
      done();
    },
  });
  createLogger("info", destination).error({ err: error }, "Unhandled error");

  expect(output).toContain("select $1::text");
  expect(output).not.toContain("kari.nordmann");
});
