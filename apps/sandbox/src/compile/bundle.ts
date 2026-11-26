import { build, type Message, type Plugin } from "esbuild";
import type { Diagnostic } from "../contract";
import { wrapBundle } from "../engine/bundle-format";
import { allowedImports } from "./allowed-imports";

/** Marks the allowed modules external (the prelude provides them) and refuses every other import. */
const restrictImports: Plugin = {
  name: "restrict-imports",
  setup(context) {
    context.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === "entry-point") return undefined;
      if (args.kind === "import-statement" && allowedImports.has(args.path))
        return { path: args.path, external: true };
      return {
        errors: [
          {
            text: `Import of "${args.path}" is not allowed: a custom section may import only react and @forge/kit`,
          },
        ],
      };
    });
  },
};

function toDiagnostic(message: Message, stage: Diagnostic["stage"]): Diagnostic {
  const location = message.location;
  return location
    ? { stage, message: message.text, line: location.line, column: location.column + 1 }
    : { stage, message: message.text };
}

export type BundleResult =
  | { ok: true; bundle: string; warnings: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };

/** Bundles a section's source into the engine's bundle format. */
export async function bundleSection(source: string): Promise<BundleResult> {
  try {
    const result = await build({
      stdin: { contents: source, loader: "tsx", sourcefile: "section.tsx" },
      bundle: true,
      write: false,
      format: "cjs",
      platform: "neutral",
      target: "es2023",
      jsx: "automatic",
      minifyWhitespace: true,
      minifySyntax: true,
      plugins: [restrictImports],
      logLevel: "silent",
    });
    const output = result.outputFiles[0];
    if (!output) return { ok: false, diagnostics: [{ stage: "syntax", message: "No output" }] };
    return {
      ok: true,
      bundle: wrapBundle(output.text),
      warnings: result.warnings.map((w) => toDiagnostic(w, "syntax")),
    };
  } catch (error) {
    const errors = (error as { errors?: Message[] }).errors ?? [];
    if (errors.length === 0) throw error;
    return {
      ok: false,
      diagnostics: errors.map((e) =>
        toDiagnostic(e, e.pluginName === "restrict-imports" ? "imports" : "syntax"),
      ),
    };
  }
}
