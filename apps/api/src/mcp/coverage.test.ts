import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import { expect, it } from "vitest";
import { allScopes, keyPrincipal, testAuth, testServices } from "../../test/support";
import { operations } from "../operations";
import { domainGuide } from "../operations/domain-guide";
import { agentFunctions } from "../operations/functions";
import { allHints } from "../operations/hints";
import { signature } from "../operations/signature";
import { v1Routes } from "../routes/v1";
import type { DomainView } from "../services/domains";
import { createForgeMcpServer } from "./server";
import { toolHints } from "./tool";

const person = "acts on the account of the person signed in to the Studio";
const readApi = "the read API of outside frontends; getSnapshot answers the same content";

/** Why each handwritten `/v1` route is not a function in `src/operations/`, or the tool that does the same. */
const handwritten: Record<string, string> = {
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
  "GET /sites/:siteId/thumbnail": "an image: forge_screenshot_page",
  "POST /sites/:siteId/media": "takes a file: forge_upload_media",
  "GET /sites/:siteId/media/:mediaId/content": "answers a file: forge_get_media",
  "GET /sites/:siteId/customers/export": "answers a file: exportCustomers",
};

/** Neither the routes nor the tools touch the database until they are called. */
const services = testServices(undefined as never);

it("has every route as a function, or a reason for none", () => {
  const defined = new Set<string | null>(operations.map((operation) => operation.route));
  const others = v1Routes(services, testAuth())
    .routes.filter((route) => route.method !== "ALL")
    .map((route) => `${route.method} ${route.path}`)
    .filter((route) => !defined.has(route));
  expect(Object.keys(handwritten).toSorted()).toEqual([...new Set(others)].toSorted());
});

const domain = {
  kind: "custom",
  hostname: "www.example.no",
  failureReason: "ownership_not_verified",
  records: [],
} as unknown as DomainView;

/** The tools, and every text an agent reads that may name a tool or a function. */
async function readAsAgent() {
  const server = createForgeMcpServer({
    deps: services,
    principal: keyPrincipal("workspace", allScopes),
    logger: pino({ level: "silent" }),
    options: { allowedHosts: [], screenshot: {} as never },
  });
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(theirs), client.connect(ours)]);
  const { tools } = await client.listTools();
  const guides = await Promise.all(
    ["sites", "custom-sections"].map((topic) =>
      client.callTool({ name: "forge_get_guide", arguments: { topic } }),
    ),
  );
  const prompt = await client.getPrompt({
    name: "rebuild_site",
    arguments: { sourceUrl: "https://www.example.no", businessName: "Example" },
  });
  const texts = [client.getInstructions(), tools, guides, prompt];
  await client.close();
  const steps = (["pending", "failed", "active"] as const).map((status) =>
    domainGuide({ ...domain, status }),
  );
  return {
    tools: new Set(tools.map((tool) => tool.name)),
    texts: [...texts, [...agentFunctions.values()].map(signature), allHints, toolHints, steps],
  };
}

it("names only tools and functions that exist in what agents read", async () => {
  const { tools, texts } = await readAsAgent();
  const reasons = [handwritten, operations.map(({ agents }) => agents)];
  const verbs = new Set([...agentFunctions.keys()].map((name) => /^[a-z]+/.exec(name)?.[0]));
  const named = JSON.stringify([texts, reasons]).match(
    new RegExp(`\\bforge_[a-z_]+|\\b(?:${[...verbs].join("|")})[A-Z]\\w*`, "g"),
  );
  const inputs = operations.flatMap(({ input }) => Object.keys(input.shape));
  const known = new Set([...tools, ...agentFunctions.keys(), ...inputs]);
  expect([...new Set(named)].filter((name) => !known.has(name))).toEqual([]);
});
