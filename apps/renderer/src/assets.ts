import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { siteStylesheet } from "@forge/kit";
import type { FontFamily } from "@forge/schema";
import { compile, optimize } from "@tailwindcss/node";
import type { FontFile } from "./render/fonts";

export type Asset = {
  /** Address under `/_forge/assets/`, named by a hash of the content: `site.3f2a9c0d1e4b.css`. */
  path: string;
  contentType: string;
  body: string | Buffer<ArrayBuffer>;
};

/**
 * `previewScript` runs only on draft previews, inside the Studio's frame. `fonts`
 * holds the files of every theme font family.
 */
export type SiteAssets = {
  stylesheet: Asset;
  script: Asset;
  previewScript: Asset;
  /** The booking sections' script, on published pages that have one. */
  bookingScript: Asset;
  fonts: (Asset & FontFile)[];
};

const resolvePath = (specifier: string) => fileURLToPath(import.meta.resolve(specifier));
const packageDir = (specifier: string) => dirname(dirname(resolvePath(specifier)));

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

function asset(name: string, extension: string, contentType: string, body: Asset["body"]): Asset {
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

/**
 * Bundles a script of `src/client/` (`site`, `preview` or `booking`) with esbuild, with the modules it
 * imports, such as `@forge/kit/calc`. `tsconfigRaw` keeps esbuild from reading the packages'
 * tsconfig files, whose base config the renderer's image does not hold.
 */
export async function buildScript(name: "site" | "preview" | "booking" = "site"): Promise<Asset> {
  const { build } = await import("esbuild");
  const file = join(dirname(fileURLToPath(import.meta.url)), "client", `${name}.ts`);
  const result = await build({
    entryPoints: [file],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2020",
    minify: true,
    tsconfigRaw: {},
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error(`Bundling ${name}.ts gave no output`);
  return asset(name, "js", "text/javascript; charset=utf-8", output.text);
}

/**
 * The Fontsource package of each theme family: a variable font where one exists,
 * else the static weights the kit and the sections use (`font-normal` to `font-extrabold`).
 */
const fontPackages: Record<FontFamily, { name: string; weights?: number[] }> = {
  Inter: { name: "@fontsource-variable/inter" },
  Lora: { name: "@fontsource-variable/lora" },
  "Playfair Display": { name: "@fontsource-variable/playfair-display" },
  Montserrat: { name: "@fontsource-variable/montserrat" },
  "Source Sans 3": { name: "@fontsource-variable/source-sans-3" },
  Merriweather: { name: "@fontsource-variable/merriweather" },
  Poppins: { name: "@fontsource/poppins", weights: [400, 500, 600, 700, 800] },
  "DM Sans": { name: "@fontsource-variable/dm-sans" },
  "Work Sans": { name: "@fontsource-variable/work-sans" },
  Fraunces: { name: "@fontsource-variable/fraunces" },
};

const fontSubsets = ["latin", "latin-ext"] as const;
const fontStyles = ["normal", "italic"] as const;

type FontMetadata = {
  id: string;
  subsets: string[];
  styles: string[];
  variable?: { wght?: { min: string; max: string } };
};

const readJson = async <T>(specifier: string): Promise<T> =>
  JSON.parse(await readFile(resolvePath(specifier), "utf8")) as T;

/** The WOFF2 files of the Latin subsets of one family, normal and italic where the package has them. */
async function buildFamilyFonts(family: FontFamily): Promise<(Asset & FontFile)[]> {
  const { name, weights } = fontPackages[family];
  const metadata = await readJson<FontMetadata>(`${name}/metadata.json`);
  const unicode = await readJson<Record<string, string>>(`${name}/unicode.json`);
  const wght = metadata.variable?.wght;
  const variants =
    weights?.map((weight) => ({ key: String(weight), weight: String(weight) })) ??
    (wght ? [{ key: "wght", weight: `${wght.min} ${wght.max}` }] : []);
  if (variants.length === 0) throw new Error(`${name} has neither a weight axis nor weights`);
  const files = fontSubsets
    .filter((subset) => metadata.subsets.includes(subset))
    .flatMap((subset) =>
      fontStyles
        .filter((style) => metadata.styles.includes(style))
        .flatMap((style) => variants.map((variant) => ({ subset, style, ...variant }))),
    );
  return Promise.all(
    files.map(async ({ subset, style, key, weight }) => {
      const file = `${metadata.id}-${subset}-${key}-${style}`;
      const unicodeRange = unicode[subset];
      if (!unicodeRange) throw new Error(`${name} has no unicode-range for ${subset}`);
      const body = await readFile(resolvePath(`${name}/files/${file}.woff2`));
      return {
        ...asset(file, "woff2", "font/woff2", body),
        family,
        subset,
        style,
        weight,
        unicodeRange,
      };
    }),
  );
}

/** Reads the font files of every theme family from their Fontsource packages. */
export async function buildFonts(): Promise<(Asset & FontFile)[]> {
  const families = Object.keys(fontPackages) as FontFamily[];
  return (await Promise.all(families.map(buildFamilyFonts))).flat();
}

export async function buildAssets(): Promise<SiteAssets> {
  const [stylesheet, script, previewScript, bookingScript, fonts] = await Promise.all([
    buildStylesheet(),
    buildScript("site"),
    buildScript("preview"),
    buildScript("booking"),
    buildFonts(),
  ]);
  return { stylesheet, script, previewScript, bookingScript, fonts };
}
