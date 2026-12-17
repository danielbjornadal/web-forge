import { createDb, eq, siteMembers, sites, users } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
} from "../../test/support";
import { AppError } from "../errors";
import { authorizeContentRead, authorizeSite } from "./authorize";
import { type Principal, type SiteAction, scopeForAction, scopes, siteActions } from "./principal";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });

const ids = {
  own: "",
  other: "",
  siteA: "",
  siteA2: "",
  archived: "",
  siteB: "",
  owner: "",
  editor: "",
  staff: "",
  editorStaff: "",
  outsider: "",
};

beforeAll(async () => {
  await truncateAll(db);
  ids.own = await seedWorkspace(db, "own");
  ids.other = await seedWorkspace(db, "other");
  ids.siteA = (await seedSite(db, ids.own, "site-a")).siteId;
  ids.siteA2 = (await seedSite(db, ids.own, "site-a2")).siteId;
  ids.archived = (await seedSite(db, ids.own, "archived")).siteId;
  ids.siteB = (await seedSite(db, ids.other, "site-b")).siteId;
  await db.update(sites).set({ status: "archived" }).where(eq(sites.id, ids.archived));
  const people = await db
    .insert(users)
    .values(
      ["owner", "editor", "staff", "editorStaff", "outsider"].map((name) => ({
        provider: "test",
        subject: name,
        email: `${name}@example.com`,
      })),
    )
    .returning();
  const userId = (sub: string) => people.find((u) => u.subject === sub)?.id ?? "";
  ids.owner = userId("owner");
  ids.editor = userId("editor");
  ids.staff = userId("staff");
  ids.editorStaff = userId("editorStaff");
  ids.outsider = userId("outsider");
  await db.insert(siteMembers).values([
    { siteId: ids.siteA, userId: ids.owner, roles: ["owner"] },
    { siteId: ids.siteA, userId: ids.editor, roles: ["editor"] },
    { siteId: ids.siteA, userId: ids.staff, roles: ["staff"] },
    { siteId: ids.siteA, userId: ids.editorStaff, roles: ["editor", "staff"] },
    { siteId: ids.archived, userId: ids.owner, roles: ["owner"] },
  ]);
});
afterAll(() => close());

const user = (id: keyof typeof ids, isPlatformAdmin = false): Principal => ({
  kind: "user",
  userId: ids[id],
  email: `${id}@example.com`,
  isPlatformAdmin,
});

type Site = "siteA" | "siteA2" | "archived" | "siteB";
type Row = {
  who: string;
  principal: () => Principal;
  site: Site;
  action: SiteAction;
  expected: "allowed" | "forbidden" | "not_found";
};

/** What each kind of member may do on their site; every other action is forbidden. */
const memberMatrix: Record<"owner" | "editor" | "staff" | "editorStaff", SiteAction[]> = {
  owner: [...siteActions],
  editor: ["read", "write", "media", "publish", "inbox", "bookings_setup"],
  staff: ["read", "inbox", "bookings"],
  editorStaff: ["read", "write", "media", "publish", "inbox", "bookings", "bookings_setup"],
};
const fullKey = () => keyPrincipal(ids.own, allScopes);

const rows: Row[] = [
  ...siteActions.map(
    (action): Row => ({
      who: "full key",
      principal: fullKey,
      site: "siteA",
      action,
      expected: "allowed",
    }),
  ),
  ...siteActions.map(
    (action): Row => ({
      who: "full key, other workspace",
      principal: fullKey,
      site: "siteB",
      action,
      expected: "not_found",
    }),
  ),
  ...Object.entries(scopeForAction).flatMap(([action, scope]): Row[] => [
    {
      who: `key with only ${scope}`,
      principal: () => keyPrincipal(ids.own, [scope]),
      site: "siteA",
      action: action as SiteAction,
      expected: "allowed",
    },
    {
      who: `key with every scope but ${scope}`,
      principal: () =>
        keyPrincipal(
          ids.own,
          scopes.filter((s) => s !== scope),
        ),
      site: "siteA",
      action: action as SiteAction,
      expected: "forbidden",
    },
  ]),
  {
    who: "content:read key",
    principal: () => keyPrincipal(ids.own, ["content:read"]),
    site: "siteA",
    action: "read",
    expected: "forbidden",
  },
  {
    who: "key scoped to site A",
    principal: () => keyPrincipal(ids.own, allScopes, ids.siteA),
    site: "siteA",
    action: "write",
    expected: "allowed",
  },
  {
    who: "key scoped to site A",
    principal: () => keyPrincipal(ids.own, allScopes, ids.siteA),
    site: "siteA2",
    action: "read",
    expected: "not_found",
  },
  {
    who: "full key, archived site",
    principal: fullKey,
    site: "archived",
    action: "read",
    expected: "allowed",
  },
  {
    who: "full key, archived site",
    principal: fullKey,
    site: "archived",
    action: "write",
    expected: "forbidden",
  },
  ...Object.entries(memberMatrix).flatMap(([who, allowed]) =>
    siteActions.map(
      (action): Row => ({
        who,
        principal: () => user(who as keyof typeof memberMatrix),
        site: "siteA",
        action,
        expected: allowed.includes(action) ? "allowed" : "forbidden",
      }),
    ),
  ),
  {
    who: "editor of another site",
    principal: () => user("editor"),
    site: "siteA2",
    action: "read",
    expected: "not_found",
  },
  {
    who: "outsider",
    principal: () => user("outsider"),
    site: "siteA",
    action: "read",
    expected: "not_found",
  },
  {
    who: "owner, archived site",
    principal: () => user("owner"),
    site: "archived",
    action: "publish",
    expected: "forbidden",
  },
  {
    who: "platform admin",
    principal: () => user("outsider", true),
    site: "siteB",
    action: "manage_members",
    expected: "allowed",
  },
];

it.each(rows)(
  "$who: $action on $site is $expected",
  async ({ principal, site, action, expected }) => {
    const outcome = await authorizeSite(db, principal(), ids[site], action).then(
      () => "allowed",
      (error: unknown) => (error instanceof AppError ? error.code : error),
    );
    expect(outcome).toBe(expected);
  },
);

it.each([
  {
    who: "content:read key",
    principal: () => keyPrincipal(ids.own, ["content:read"]),
    site: "siteA" as Site,
    expected: "allowed",
  },
  {
    who: "content:read key, other workspace",
    principal: () => keyPrincipal(ids.own, ["content:read"]),
    site: "siteB" as Site,
    expected: "not_found",
  },
  {
    who: "content:read key scoped to site A",
    principal: () => keyPrincipal(ids.own, ["content:read"], ids.siteA),
    site: "siteA2" as Site,
    expected: "not_found",
  },
  {
    who: "media-only key",
    principal: () => keyPrincipal(ids.own, ["media:write"]),
    site: "siteA" as Site,
    expected: "forbidden",
  },
])("published content: $who on $site is $expected", async ({ principal, site, expected }) => {
  const outcome = await authorizeContentRead(db, principal(), ids[site]).then(
    () => "allowed",
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );
  expect(outcome).toBe(expected);
});

it.each(["00000000-0000-4000-8000-000000000000", "not-a-uuid"])(
  "an unknown site id %s is not_found",
  async (siteId) => {
    await expect(authorizeSite(db, fullKey(), siteId, "read")).rejects.toMatchObject({
      code: "not_found",
    });
  },
);
