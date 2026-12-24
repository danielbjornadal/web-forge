import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import { expect, it } from "vitest";
import { allScopes, keyPrincipal, testAuth, testServices } from "../../test/support";
import { operations } from "../operations";
import { v1Routes } from "../routes/v1";
import { createForgeMcpServer } from "./server";
import { toolsScriptsReplace } from "./tools/scripts";

/** Why a route has no tool. */
const person = "acts on the account of the person signed in to the Studio";
const readApi = "the read API of outside frontends; forge_get_snapshot answers the same content";

/**
 * The tools that do what each handwritten `/v1` route does, or why it has none. A route made
 * from a definition in `src/operations/` is not listed: its `agents` says what agents get.
 */
const toolsOf: Record<string, string[] | string> = {
  "GET /me": person,
  "POST /claims/lookup": person,
  "POST /claims/redeem": person,
  "POST /invites/lookup": person,
  "POST /invites/accept": person,
  "GET /status": "for uptime monitors, without a key",
  "GET /preview/document": "for the renderer, with a preview token",
  "GET /screenshots/:id/:file": "the address forge_screenshot_page answers with link",
  "GET /content/sites/:siteId": readApi,
  "GET /content/sites/:siteId/collections/:slug": readApi,

  "GET /sites/:siteId/thumbnail": ["forge_screenshot_page"],

  "POST /sites/:siteId/media": ["forge_upload_media"],
  "GET /sites/:siteId/media/:mediaId/content": ["forge_get_media"],

  "GET /sites/:siteId/customers/export": ["forge_export_customers"],
};

/** Neither the routes nor the tools touch the database until they are called. */
const services = testServices(undefined as never);

async function registeredTools(scripts = false): Promise<Set<string>> {
  const server = createForgeMcpServer(
    {
      deps: services,
      principal: keyPrincipal("workspace", allScopes),
      logger: pino({ level: "silent" }),
      options: {
        allowedHosts: [],
        sitesBaseUrl: "http://localhost:3200",
        screenshot: {} as never,
      },
    },
    { scripts },
  );
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(theirs), client.connect(ours)]);
  const { tools } = await client.listTools();
  await client.close();
  return new Set(tools.map((tool) => tool.name));
}

it("has a tool for every route, or a reason for none", async () => {
  const defined = new Set<string | null>(operations.map((operation) => operation.route));
  const handwritten = v1Routes(services, testAuth())
    .routes.filter((route) => route.method !== "ALL")
    .map((route) => `${route.method} ${route.path}`)
    .filter((route) => !defined.has(route));
  expect(Object.keys(toolsOf).toSorted()).toEqual([...new Set(handwritten)].toSorted());

  const registered = await registeredTools();
  const ownTools = operations.flatMap(({ agents }) =>
    typeof agents === "object" && "tool" in agents ? [agents.tool] : [],
  );
  const missing = Object.values(toolsOf)
    .flatMap((tools) => (typeof tools === "string" ? [] : tools))
    .concat(ownTools)
    .filter((tool) => !registered.has(tool));
  expect(missing).toEqual([]);
});

it("puts scripts in the place of the tools they cover and leaves the others", async () => {
  const usual = await registeredTools();
  const scripts = ["forge_search", "forge_read", "forge_write", "forge_confirm"];
  expect([...(await registeredTools(true))].toSorted()).toEqual(
    [...usual, ...scripts].filter((tool) => !toolsScriptsReplace.has(tool)).toSorted(),
  );
  expect([...toolsScriptsReplace].filter((tool) => !usual.has(tool))).toEqual([]);
});
