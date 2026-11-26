// Bundles a TypeScript entry point, with the workspace packages (@forge/*) it imports, into one
// ES module. Every other package stays an import that Node resolves from node_modules at runtime.
//
//   node docker/bundle.mjs <entry> <outfile>
import { build } from "esbuild";

const [entry, outfile] = process.argv.slice(2);
if (!entry || !outfile) {
  console.error("Usage: node docker/bundle.mjs <entry> <outfile>");
  process.exit(2);
}

/** @type {import("esbuild").Plugin} */
const externalPackages = {
  name: "external-packages",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.kind === "entry-point" || args.path.startsWith("@forge/")) return undefined;
      return { path: args.path, external: true };
    });
  },
};

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  jsx: "automatic",
  sourcemap: true,
  logLevel: "warning",
  plugins: [externalPackages],
});
