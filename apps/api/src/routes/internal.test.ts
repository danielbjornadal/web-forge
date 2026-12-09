import { createDb, eq, formSubmissions, pages, sites } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testAuth,
  testServices,
} from "../../test/support";
import { createApp } from "../app";
import type { MailMessage } from "../services/forms/mailer";
import { publishSite } from "../services/publish";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const token = "test-forms-internal-token-0123456789abcdef";
const sent: MailMessage[] = [];
let failMail = false;
let visitors = 0;
let target = { siteId: "", snapshotId: "" };
let olderSnapshotId = "";

const app = createApp({
  logger: pino({ level: "silent" }),
  readiness: {},
  services: testServices(db),
  auth: testAuth(),
  internal: {
    internalToken: token,
    live: testServices(db),
    db,
    clock: { now: () => new Date() },
    logger: pino({ level: "silent" }),
    forms: {
      ipSalt: "test-forms-ip-salt-0123456789abcdef0123",
      rateLimits: { perIp: 2, perSite: 100 },
    },
    mailer: {
      send: async (message) => {
        if (failMail)
          throw Object.assign(new Error("refused"), { code: "EENVELOPE", responseCode: 550 });
        sent.push(message);
      },
    },
    captcha: null,
    bookings: {
      ...testServices(db),
      ipSalt: "test-forms-ip-salt-0123456789abcdef0123",
      captcha: null,
    },
  },
});

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "forms");
  const { siteId, homeId } = await seedSite(db, workspaceId, "bakeri");
  await db
    .update(pages)
    .set({
      doc: {
        sections: [
          {
            id: "contact",
            type: "contact",
            props: { recipient: "post@bakeri.no", phoneInput: "optional" },
          },
        ],
      },
    })
    .where(eq(pages.id, homeId));
  await db
    .update(sites)
    .set({ status: "claimed", claimedAt: new Date() })
    .where(eq(sites.id, siteId));
  const publish = () => publishSite(testServices(db), keyPrincipal(workspaceId, allScopes), siteId);
  olderSnapshotId = (await publish()).id;
  target = { siteId, snapshotId: (await publish()).id };
});
afterAll(() => close());

const message = {
  name: "Kari Nordmann",
  email: "kari@example.no",
  message: "Har dere glutenfritt brød?",
};

const submit = (
  body: { fields: Record<string, string>; ip?: string; snapshotId?: string },
  authorization?: string,
) =>
  app.request("/internal/forms/submissions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization !== undefined && { authorization }),
    },
    body: JSON.stringify({
      ...target,
      sectionId: "contact",
      pagePath: "/",
      userAgent: "Mozilla/5.0 (test)",
      ...body,
    }),
  });

const stored = async (response: Response) => {
  const { id } = (await response.json()) as { id: string };
  const [row] = await db.select().from(formSubmissions).where(eq(formSubmissions.id, id));
  if (!row) throw new Error("The submission was not stored");
  return row;
};

it.each<{
  name: string;
  authorization?: string;
  fields: Record<string, string>;
  earlier?: number;
  /** The visitor's address in the earlier posts and the last one; by default one of their own. */
  ips?: [string | undefined, string | undefined];
  snapshotId?: () => string;
  mailFails?: boolean;
  unclaimed?: boolean;
  status: number;
  check?: (response: Response, ip: string) => Promise<void>;
}>([
  { name: "a request without the token", fields: message, status: 401 },
  {
    name: "a request with another token",
    authorization: "Bearer not-the-token",
    fields: message,
    status: 401,
  },
  {
    name: "a value of an input the form does not show, dropping it",
    fields: { ...message, website: "https://spam.example", role: "admin" },
    status: 201,
    check: async (response) => expect((await stored(response)).data).toEqual(message),
  },
  {
    name: "a missing required input",
    fields: { name: "Kari", message: "Hei" },
    status: 422,
    check: async (response) =>
      expect(await response.json()).toMatchObject({
        error: {
          code: "invalid_submission",
          details: { issues: [{ field: "email", reason: "required" }] },
        },
      }),
  },
  {
    name: "a value with a NUL character",
    fields: { ...message, name: "Kari\u0000Nordmann" },
    status: 422,
    check: async (response) =>
      expect(await response.json()).toMatchObject({
        error: { details: { issues: [{ field: "name", reason: "invalid" }] } },
      }),
  },
  { name: "a visitor's third message in 10 minutes", fields: message, earlier: 2, status: 429 },
  {
    name: "a third message in 10 minutes from visitors without a valid address",
    fields: message,
    earlier: 2,
    ips: ["not-an-address", undefined],
    status: 429,
  },
  {
    name: "a post from an older snapshot of the site",
    fields: message,
    snapshotId: () => olderSnapshotId,
    status: 404,
    check: async (response) =>
      expect(await response.json()).toMatchObject({ error: { code: "form_not_found" } }),
  },
  {
    name: "a message, storing it and e-mailing it with every value escaped",
    fields: { ...message, name: "<b>Kari</b>", phone: "+47 55 00 00 00" },
    status: 201,
    check: async (response, ip) => {
      const row = await stored(response);
      expect(row).toMatchObject({
        status: "new",
        mailStatus: "sent",
        pagePath: "/",
        sectionId: "contact",
      });
      expect(row.ipHash).toMatch(/^[0-9a-f]{32}$/);
      expect(row.ipHash).not.toContain(ip);
      const mail = sent.at(-1);
      expect(mail).toMatchObject({ to: "post@bakeri.no", replyTo: "kari@example.no" });
      expect(mail?.html).toContain("&lt;b&gt;Kari&lt;/b&gt;");
      expect(mail?.html).not.toContain("<b>Kari</b>");
    },
  },
  {
    name: "a message whose e-mail fails, keeping it",
    fields: message,
    mailFails: true,
    status: 201,
    check: async (response) =>
      expect(await stored(response)).toMatchObject({
        mailStatus: "failed",
        mailError: "EENVELOPE 550",
      }),
  },
  {
    name: "a message on a site nobody has claimed, keeping it without e-mail",
    fields: message,
    unclaimed: true,
    status: 201,
    check: async (response) => {
      expect(await stored(response)).toMatchObject({
        mailStatus: "skipped",
        mailError: "site_unclaimed",
      });
      expect(sent).toHaveLength(0);
    },
  },
])(
  "answers $name with $status",
  async ({
    authorization,
    fields,
    earlier = 0,
    ips,
    snapshotId,
    mailFails,
    unclaimed,
    status,
    check,
  }) => {
    sent.length = 0;
    if (unclaimed)
      await db.update(sites).set({ status: "draft" }).where(eq(sites.id, target.siteId));
    const ip = `198.51.100.${++visitors}`;
    const [earlierIp, lastIp] = ips ?? [ip, ip];
    const auth = authorization ?? (status === 401 ? undefined : `Bearer ${token}`);
    for (let i = 0; i < earlier; i++)
      expect((await submit({ fields, ip: earlierIp }, auth)).status).toBe(201);
    failMail = mailFails ?? false;
    let response: Response;
    try {
      response = await submit(
        { fields, ip: lastIp, ...(snapshotId && { snapshotId: snapshotId() }) },
        auth,
      );
    } finally {
      failMail = false;
      if (unclaimed)
        await db.update(sites).set({ status: "claimed" }).where(eq(sites.id, target.siteId));
    }
    expect(response.status).toBe(status);
    await check?.(response, ip);
  },
);

it("answers the live content of a snapshot to the internal token only", async () => {
  const path = `/internal/sites/${target.siteId}/snapshots/${target.snapshotId}/live`;
  expect((await app.request(path)).status).toBe(401);
  const response = await app.request(path, { headers: { authorization: `Bearer ${token}` } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: {}, rendered: {}, maxAgeSeconds: 3600 });
});

it("answers what a booking section offers to the internal token only", async () => {
  const path = `/internal/sites/${target.siteId}/snapshots/${target.snapshotId}/bookings/contact`;
  expect((await app.request(path)).status).toBe(401);
  const response = await app.request(path, { headers: { authorization: `Bearer ${token}` } });
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ error: { code: "booking_not_found" } });
});
