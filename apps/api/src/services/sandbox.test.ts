import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createSandboxClient } from "./sandbox";

describe("createSandboxClient", () => {
  it("reaches the sandbox with a deadline that is not whole milliseconds", async () => {
    const signals: AbortSignal[] = [];
    const client = createSandboxClient(
      { url: "http://sandbox:3300", token: "t".repeat(32) },
      {
        logger: pino({ level: "silent" }),
        fetch: (async (_url: string, init: RequestInit) => {
          if (init.signal) signals.push(init.signal);
          return Response.json({ results: [{ ok: true, html: "<p>x</p>" }] });
        }) as typeof fetch,
      },
    );
    const item = {
      bundle: "b",
      props: {},
      context: {
        locale: "en-GB" as const,
        mode: "published" as const,
        sectionId: "s",
        pages: {},
        media: {},
        currentPath: "/",
        today: "2026-12-03",
        renderedAt: 0,
      },
    };
    await expect(client.renderBatch([item], 7_999.6)).resolves.toEqual([
      { ok: true, html: "<p>x</p>" },
    ]);
    expect(signals).toHaveLength(1);
  });
});
