import { siteStylesheet } from "@forge/kit";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRenderPool, type RenderPool } from "../engine/pool";
import { buildPrelude } from "../engine/prelude";
import { type Compiler, createCompiler } from "./compiler";

const fields = {
  title: { kind: "text", label: "Title", required: true },
  intro: { kind: "richText", label: "Intro" },
  items: {
    kind: "list",
    label: "Items",
    of: {
      kind: "group",
      label: "Item",
      fields: {
        name: { kind: "text", label: "Name", required: true },
        price: { kind: "number", label: "Price" },
      },
    },
  },
};

const example = `import { Container, RichText, field, formatPrice } from "@forge/kit";

export default function PriceBoard({ title, intro, items }: Props) {
  return (
    <Container className="py-16">
      <h2 className="font-heading text-3xl text-primary" {...field("title")}>{title}</h2>
      {intro ? <RichText value={intro} {...field("intro")} /> : null}
      <ul className="mt-8 grid gap-4 md:grid-cols-2">
        {(items ?? []).map((item) => <li key={item.name}>{item.name} {item.price != null ? formatPrice(item.price, "nb-NO") : null}</li>)}
      </ul>
    </Container>
  );
}
`;

const refusals: Array<[name: string, source: string, expected: object]> = [
  [
    "an import of fs",
    `import fs from "fs";\nexport default () => <p>{String(fs)}</p>;`,
    { stage: "imports", line: 1, column: 16 },
  ],
  [
    "a dynamic import",
    `export default function S() {\n  void import("@forge/kit");\n  return null;\n}`,
    { stage: "imports", line: 2, column: 8 },
  ],
  [
    "a type error, at its line and column in the source",
    example.replace("{title}</h2>", "{title.size}</h2>"),
    { stage: "types", line: 6, column: 85, code: "TS2339" },
  ],
  ["a source over 64 KB", `${example}//${"x".repeat(64 * 1024)}`, { stage: "size" }],
  [
    "CSS with url(",
    `export default () => <div className="bg-[url(/x.png)]" />;`,
    { stage: "css", line: 1, column: 38 },
  ],
  [
    "a test render that fails",
    `export default () => <p>{(1234.5).toLocaleString("nb-NO")}</p>;`,
    { stage: "render", code: "runtime_error" },
  ],
];

describe("compile", () => {
  let pool: RenderPool;
  let compiler: Compiler;

  beforeAll(async () => {
    pool = createRenderPool({
      prelude: await buildPrelude(),
      workers: 1,
      maxQueue: 8,
      recycleAfter: 1000,
      limits: { timeoutMs: 250, memoryMb: 64, maxOutputBytes: 512 * 1024 },
    });
    compiler = createCompiler({
      siteStylesheet,
      pool,
      timeoutMs: 30_000,
      maxQueue: 8,
      logger: pino({ level: "silent" }),
    });
  });

  afterAll(async () => {
    await compiler.close();
    await pool.close();
  });

  it.each(refusals)("refuses %s", async (_name, source, expected) => {
    const result = await compiler.compile({ slug: "s", source, fields });
    expect(result.ok).toBe(false);
    expect(result).toHaveProperty("diagnostics");
    if (!("diagnostics" in result)) return;
    expect(result.diagnostics[0]).toMatchObject(expected);
  });

  it("compiles the example with the Props type of its fields", async () => {
    const result = await compiler.compile({ slug: "price-board", source: example, fields });
    expect(result).toMatchObject({ ok: true, warnings: [] });
    if (!result.ok) return;
    expect(result.propsType).toBe(
      [
        "type Props = {",
        "  title: string;",
        "  intro?: RichTextDocument;",
        "  items?: {",
        "    name: string;",
        "    price?: number;",
        "  }[];",
        "};",
      ].join("\n"),
    );
    expect(result.css).toContain(".md\\:grid-cols-2");
    expect(result.css).toContain("var(--color-primary");
    expect(result.css).not.toContain(":root");
    expect(result.sampleHtml).toContain('data-section-id="custom-price-board"');
    expect(result.sampleHtml).toContain("Name 1 kr\u00a043");
  });

  it("test-renders a dataRef field with a value of the data it is given", async () => {
    const result = await compiler.compile({
      slug: "availability",
      fields: { figure: { kind: "dataRef", label: "Figure", required: true } },
      source: `import { useDataRef } from "@forge/kit";
export default function Availability({ figure }: Props) {
  const found = useDataRef(figure);
  return <p>{figure.source}: {String(found?.value)}</p>;
}`,
      data: { bookings: { value: { available_today: 46 }, fetchedAt: "2026-12-03T14:30:07Z" } },
    });
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.sampleHtml).toContain("bookings: 46");
  });

  it("renders the kit's QR code and keeps all of it through the sanitizer", async () => {
    const result = await compiler.compile({
      slug: "join",
      fields: { link: { kind: "text", label: "Link", required: true, translate: false } },
      source: `import { QrCode } from "@forge/kit";
export default function Join({ link }: Props) {
  return <QrCode value={link} label="Scan for open data: bookings" className="h-40 w-40" />;
}`,
    });
    expect(result).toMatchObject({ ok: true, warnings: [] });
    if (!result.ok) return;
    expect(result.sampleHtml).toMatch(
      /<svg[^>]*role="img"[^>]*><title>Scan for open data: bookings<\/title>/,
    );
    expect(result.sampleHtml).toMatch(/<path d="M\d+ \d+h\d+v1h-\d+z/);
  });
});
