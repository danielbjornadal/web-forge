import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { siteStylesheet } from "@forge/kit";
import { compile, optimize } from "@tailwindcss/node";

export type Asset = {
  /** Address under `/_forge/assets/`, named by a hash of the content: `site.3f2a9c0d1e4b.css`. */
  path: string;
  contentType: string;
  body: string;
};

/** `previewScript` runs only on draft previews, inside the Studio's frame. */
export type SiteAssets = { stylesheet: Asset; script: Asset; previewScript: Asset };

const packageDir = (specifier: string) =>
  dirname(dirname(fileURLToPath(import.meta.resolve(specifier))));

/** The directories whose source holds the class names of every site. */
function sourceDirs(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  return [
    join(packageDir("@forge/kit"), "src"),
    join(packageDir("@forge/sections"), "src"),
    join(here, "render"),
    join(here, "client"),
  ];
}

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));
}

/**
 * Candidate class names in source text: every run of characters between
 * whitespace, quotes and backticks. Tailwind ignores the ones that are no class.
 */
export function extractCandidates(source: string): string[] {
  return source.split(/[\s"'`]+/).filter((token) => token.length > 0 && token.length < 200);
}

function asset(name: string, extension: string, contentType: string, body: string): Asset {
  const hash = createHash("sha256").update(body).digest("hex").slice(0, 12);
  return { path: `/_forge/assets/${name}.${hash}.${extension}`, contentType, body };
}

/** Compiles the Tailwind stylesheet from the class names used by the kit, the sections and the renderer. */
export async function buildStylesheet(): Promise<Asset> {
  const candidates = new Set<string>();
  for (const dir of sourceDirs())
    for (const file of await sourceFiles(dir))
      for (const candidate of extractCandidates(await readFile(file, "utf8")))
        candidates.add(candidate);
  const compiler = await compile(siteStylesheet, {
    base: packageDir("@forge/kit"),
    onDependency: () => {},
  });
  const css = optimize(compiler.build([...candidates]), { minify: true }).code;
  return asset("site", "css", "text/css; charset=utf-8", css);
}

/** Bundles a script of `src/client/` (`site` or `preview`) with esbuild. */
export async function buildScript(name: "site" | "preview" = "site"): Promise<Asset> {
  const { transform } = await import("esbuild");
  const file = join(dirname(fileURLToPath(import.meta.url)), "client", `${name}.ts`);
  const result = await transform(await readFile(file, "utf8"), {
    loader: "ts",
    format: "iife",
    target: "es2020",
    minify: true,
  });
  return asset(name, "js", "text/javascript; charset=utf-8", result.code);
}

export async function buildAssets(): Promise<SiteAssets> {
  const [stylesheet, script, previewScript] = await Promise.all([
    buildStylesheet(),
    buildScript("site"),
    buildScript("preview"),
  ]);
  return { stylesheet, script, previewScript };
}
