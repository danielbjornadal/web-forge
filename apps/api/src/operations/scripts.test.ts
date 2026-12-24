import { setTimeout } from "node:timers/promises";
import { createDb, customers, eq, formSubmissions, pages, sites } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeSandbox,
  fakeTransport,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
} from "../../test/support";
import type { Scope } from "../auth/principal";
import { AppError } from "../errors";
import { createRenderCache } from "../services/custom-render";
import type { ServiceDeps } from "../services/deps";
import type { ScriptAnswer, ScriptStep } from "../services/sandbox";
import { runScript, type ScriptAccess } from "./scripts";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let workspaceId = "";
let siteId = "";
let submissionId = "";

beforeAll(async () => {
  await truncateAll(db);
  workspaceId = await seedWorkspace(db, "scripts");
  ({ siteId } = await seedSite(db, workspaceId, "scripts-site"));
  const [message] = await db
    .insert(formSubmissions)
    .values({ siteId, pagePath: "/", sectionId: "contact", data: { name: "Kari" } })
    .returning();
  submissionId = message?.id ?? "";
});
afterAll(() => close());

type Call = [name: string, input: Record<string, unknown>];

/** Runs a script that makes the calls one after another and then takes the last step. */
async function run(options: {
  access: ScriptAccess;
  calls: Call[];
  scopes?: Scope[];
  last?: () => ScriptStep;
  /** The script starts all its calls at once. */
  together?: boolean;
  services?: Partial<ServiceDeps>;
}) {
  const { access, calls, scopes = allScopes, last, together = false, services } = options;
  const answers: { id: number; ok: boolean; value?: unknown; error?: { code: string } }[] = [];
  let next = 0;
  const step = (): ScriptStep => {
    const started = calls.slice(next, together ? undefined : next + 1);
    if (started.length > 0)
      return {
        state: "paused",
        calls: started.map(([name, input]) => ({ id: ++next, name, input: JSON.stringify(input) })),
      };
    return last?.() ?? { state: "finished", result: '"done"' };
  };
  const sandbox = fakeSandbox();
  sandbox.startScript.mockImplementation(async () => ({ id: "script", step: step() }));
  sandbox.answerScript.mockImplementation(async (_id: string, given: ScriptAnswer[]) => {
    answers.push(...given.map(({ id, answer }) => ({ id, ...JSON.parse(answer) })));
    return step();
  });
  const deps = testServices(db, {
    customSections: { sandbox, cache: createRenderCache() },
    ...services,
  });
  const outcome = await runScript(
    { deps, principal: keyPrincipal(workspaceId, scopes), logger: pino({ level: "silent" }) },
    access,
    "async () => {}",
  );
  return { outcome, answers, sandbox };
}

it.each<{ name: string; access: ScriptAccess; call: () => Call; scopes?: Scope[]; code: string }>([
  {
    name: "a write function in forge_read",
    access: "read",
    call: () => ["updateMessage", { siteId, submissionId, status: "spam" }],
    code: "read_only",
  },
  {
    name: "a function that needs forge_confirm",
    access: "write",
    call: () => ["deleteMessage", { siteId, submissionId }],
    code: "needs_confirm",
  },
  {
    name: "a function the key lacks the scope for",
    access: "write",
    call: () => ["updateMessage", { siteId, submissionId, status: "spam" }],
    scopes: ["sites:read", "bookings"],
    code: "forbidden",
  },
  {
    name: "input the function does not take",
    access: "write",
    call: () => ["updateMessage", { siteId, submissionId, status: "junk" }],
    code: "validation_failed",
  },
])("refuses a script $name", async ({ access, call, scopes, code }) => {
  const { outcome, answers } = await run({ access, calls: [call()], ...(scopes && { scopes }) });
  expect(answers).toMatchObject([{ ok: false, error: { code } }]);
  expect(outcome.calls).toEqual([expect.objectContaining({ ok: false })]);
  const [message] = await db
    .select()
    .from(formSubmissions)
    .where(eq(formSubmissions.id, submissionId));
  expect(message?.status).toBe("new");
});

it("reports a site as created to a key that may not read it", async () => {
  const header = { props: { navigation: [] } };
  const { outcome, answers } = await run({
    access: "write",
    calls: [["createSite", { name: "Bakeri", home: { title: "Bakeri" }, settings: { header } }]],
    scopes: ["sites:write"],
  });
  const [site] = await db.select().from(sites).where(eq(sites.name, "Bakeri"));
  expect(site?.settings).toMatchObject({ header: { type: "header" } });
  expect(outcome.calls).toEqual([{ name: "createSite", created: site?.id, ok: true }]);
  expect(answers).toMatchObject([{ ok: true }]);
});

it("records what each call of a script is about and what it created", async () => {
  const [page] = await db.select().from(pages).where(eq(pages.siteId, siteId));
  const type = { siteId, slug: "tavle", name: "Tavle", fields: {}, source: "x" };
  const section = { type: "map", props: {} };
  const { outcome } = await run({
    access: "write",
    calls: [
      ["saveCustomSection", type],
      ["saveCustomSection", { ...type, revision: 1 }],
      ["addSection", { siteId, pageId: page?.id, revision: page?.revision, section }],
      ["setPageSections", { siteId, pageId: page?.id, revision: 1, sections: [] }],
    ],
  });
  const [changed] = await db.select().from(pages).where(eq(pages.siteId, siteId));
  expect(outcome.calls).toEqual([
    { name: "saveCustomSection", ids: { slug: "tavle" }, created: expect.any(String), ok: true },
    { name: "saveCustomSection", ids: { slug: "tavle" }, ok: true },
    {
      name: "addSection",
      ids: { pageId: page?.id },
      created: changed?.doc.sections.at(-1)?.id,
      ok: true,
    },
    expect.objectContaining({ name: "setPageSections", ids: { pageId: page?.id }, ok: false }),
  ]);
});

it("makes imports a script starts together two at a time, each with its own answer", async () => {
  const { transport } = fakeTransport((url) => ({ body: JSON.stringify(url.pathname) }));
  let running = 0;
  let most = 0;
  const slow: typeof transport = {
    ...transport,
    async request(url, ...rest) {
      most = Math.max(most, ++running);
      await setTimeout(url.pathname === "/a.json" ? 60 : 10);
      running--;
      return transport.request(url, ...rest);
    },
  };
  const files = ["a.json", "b.json", "c.json"];
  const { answers } = await run({
    access: "write",
    together: true,
    calls: files.map((file): Call => ["importMedia", { siteId, url: `https://a.example/${file}` }]),
    services: { fetchTransport: slow },
  });
  expect(answers).toMatchObject(
    files.map((filename, index) => ({ id: index + 1, ok: true, value: { media: { filename } } })),
  );
  expect(most).toBe(2);
});

it("says that time ran out when a call took what was left of it", async () => {
  const { transport } = fakeTransport(() => ({ body: "{}" }));
  const started = performance.now();
  const now = vi.spyOn(performance, "now");
  const late: typeof transport = {
    ...transport,
    async request(...asked) {
      now.mockReturnValue(started + 3_600_000);
      return transport.request(...asked);
    },
  };
  const { outcome } = await run({
    access: "write",
    calls: [["importMedia", { siteId, url: "https://a.example/late.json" }]],
    services: { fetchTransport: late },
  }).finally(() => now.mockRestore());
  expect(outcome).toMatchObject({ ok: false, reason: "timeout", calls: [{ ok: true }] });
});

it("ends a script at its 101st call", async () => {
  const calls = Array.from({ length: 101 }, (): Call => ["listCustomerTags", { siteId }]);
  const { outcome, sandbox } = await run({ access: "read", calls });
  expect(outcome).toMatchObject({ ok: false, reason: "call_limit" });
  expect(outcome.calls).toHaveLength(100);
  expect(sandbox.stopScript).toHaveBeenCalled();
});

it.each<{ name: string; last: () => ScriptStep; reason: string }>([
  {
    name: "fails",
    last: () => ({ state: "failed", code: "runtime_error", message: "TypeError: x" }),
    reason: "runtime_error",
  },
  {
    name: "loses the sandbox",
    last: () => {
      throw new AppError("sandbox_unavailable", "The sandbox cannot be reached");
    },
    reason: "sandbox",
  },
])("reports the changes of a script that $name midway", async ({ name, last, reason }) => {
  const { outcome } = await run({
    access: "write",
    calls: [
      ["createCustomer", { siteId, name }],
      ["updateMessage", { siteId, submissionId, status: "new" }],
    ],
    last,
  });
  const [customer] = await db.select().from(customers).where(eq(customers.name, name));
  expect(outcome).toEqual({
    ok: false,
    reason,
    message: expect.any(String),
    calls: [
      { name: "createCustomer", created: customer?.id, ok: true },
      { name: "updateMessage", ids: { submissionId }, ok: true },
    ],
  });
});
