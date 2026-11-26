import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";

const reactDomDir = dirname(fileURLToPath(import.meta.resolve("react-dom/package.json")));

/**
 * `react-dom/server.browser` also loads the streaming build, which needs
 * MessageChannel at load time. The legacy static build is synchronous and needs
 * no host API; react-dom does not export its path, so it is aliased.
 */
const legacyServer: Plugin = {
  name: "react-dom-server-legacy",
  setup(context) {
    context.onResolve({ filter: /^forge:react-dom-server-legacy$/ }, () => ({
      path: join(reactDomDir, "cjs", "react-dom-server-legacy.browser.production.js"),
    }));
  },
};

/**
 * Bundles React's static renderer, @forge/kit from its source and the render
 * harness (`prelude-entry.ts`) into one script for the engine.
 */
export async function buildPrelude(): Promise<string> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("./prelude-entry.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "neutral",
    mainFields: ["browser", "module", "main"],
    conditions: ["browser"],
    target: "es2023",
    jsx: "automatic",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [legacyServer],
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error("The prelude build produced no output");
  return output.text;
}
