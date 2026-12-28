import { expect, it } from "vitest";
import { z } from "zod";
import { type AgentFunction, operation } from "./operation";
import { signature } from "./signature";

it("writes a function as a signature an agent can call it by", () => {
  const save = operation({
    name: "saveThing",
    route: "PUT /things/:slug",
    agents: "write",
    module: null,
    description: "Saves a thing.",
    input: z.strictObject({
      slug: z.string().describe("from listThings"),
      status: z.enum(["on", "off"]).nullable().optional(),
      shown: z.boolean().nullable(),
      colour: z.enum(["red", "blue"]).meta({ title: "Colour", description: "from listColours" }),
      limit: z.number().int().default(50),
      labels: z.record(z.string(), z.string()).optional(),
      hours: z
        .strictObject({
          monday: z.array(z.strictObject({ opens: z.string(), closes: z.string() })),
          sunday: z.array(z.strictObject({ opens: z.string(), closes: z.string() })),
        })
        .describe("Norwegian time")
        .nullable(),
      parts: z.array(z.strictObject({ id: z.string(), size: z.number().describe("in cm") })),
    }),
    run: async () => ({
      thing: { name: "Bord", tags: ["ny"], size: 3 },
      log: [
        { kind: "note", body: "x" },
        { kind: "sale", price: 5 },
      ],
    }),
    example: {
      thing: { name: "Bord", tags: ["ny"], size: 3 },
      log: [
        { kind: "note", body: "x" },
        { kind: "sale", price: 5 },
      ],
    },
  });
  expect(signature(save as AgentFunction)).toBe(
    `/** write. Saves a thing.
 * slug: from listThings
 * colour: from listColours
 * hours: Norwegian time
 * parts.size: in cm */
saveThing({ slug, status?: "on" | "off" | null, shown: boolean | null, colour: Colour, limit?: number = 50, labels?: Record<string, string>, hours: Record<"monday" | "sunday", { opens, closes }[]> | null, parts: { id, size: number }[] }): { thing: { name, tags: string[], size: number }, log: ({ kind: "note", body } | { kind: "sale", price: number })[] }`,
  );
});
