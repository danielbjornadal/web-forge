import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Diagnostic } from "../contract.ts";
import { checkSource } from "./source-checks.ts";

const require = createRequire(import.meta.url);
const packageDir = (name: string) => dirname(require.resolve(`${name}/package.json`));

/** Paths the compiler sees but that never exist on disk. */
const virtualDir = join(dirname(fileURLToPath(import.meta.url)), ".forge-virtual");
const sectionFile = join(virtualDir, "section.tsx");
const ambientFile = join(virtualDir, "props.d.ts");
const declarationsDir = join(virtualDir, "kit");
const kitDeclarations = join(declarationsDir, "index.d.ts");

const kitEntry = fileURLToPath(import.meta.resolve("@forge/kit"));
const schemaEntry = fileURLToPath(import.meta.resolve("@forge/schema"));
const typesReactDir = packageDir("@types/react");
const libDir = dirname(require.resolve("typescript"));

/**
 * The only directories the type check may read: the TypeScript libraries,
 * React's and zod's types and the source of @forge/schema, whose types the
 * checker reads lazily, as far as a section uses them.
 */
const readableRoots = [
  libDir,
  typesReactDir,
  dirname(createRequire(join(typesReactDir, "index.d.ts")).resolve("csstype/package.json")),
  packageDir("zod"),
  dirname(schemaEntry),
].map((dir) => dir + sep);

const checkOptions: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2023,
  lib: ["lib.es2023.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  isolatedModules: true,
  types: [],
  paths: { "@forge/kit": [kitDeclarations], "@forge/schema": [schemaEntry] },
};

/** Emits the declarations of @forge/kit in memory, keyed by their virtual path. */
export function emitKitDeclarations(): Record<string, string> {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2023,
    // React's types declare the DOM element interfaces they need when the DOM library is absent.
    lib: ["lib.es2024.d.ts"],
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    skipLibCheck: true,
    declaration: true,
    emitDeclarationOnly: true,
    rootDir: dirname(kitEntry),
    outDir: declarationsDir,
    types: [],
  };
  const output: Record<string, string> = {};
  const host = ts.createCompilerHost(options);
  host.writeFile = (fileName, text) => {
    output[fileName] = text;
  };
  // @forge/schema, found through node_modules, counts as a library and is not emitted.
  const result = ts
    .createProgram([kitEntry], options, host)
    .emit(undefined, undefined, undefined, true);
  if (result.emitSkipped || !output[kitDeclarations]) {
    const problems = ts.formatDiagnostics(result.diagnostics, host).slice(0, 2000);
    throw new Error(
      `Emitting the declarations of @forge/kit failed (${Object.keys(output).join(", ")}): ${problems}`,
    );
  }
  return output;
}

/** Absolute paths in compiler messages, rewritten to the module names the section knows. */
function cleanPaths(message: string): string {
  return message
    .replaceAll(`${declarationsDir}${sep}`, "@forge/kit/")
    .replaceAll(`${dirname(schemaEntry)}${sep}`, "@forge/schema/")
    .replaceAll(`${virtualDir}${sep}`, "")
    .replace(/[^\s"'(]*[\\/]node_modules[\\/](?:@types[\\/])?/g, "");
}

function toDiagnostic(diagnostic: ts.Diagnostic, stage: Diagnostic["stage"]): Diagnostic {
  const message = cleanPaths(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
  const code = `TS${diagnostic.code}`;
  if (!diagnostic.file || diagnostic.start === undefined) return { stage, message, code };
  const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
  return { stage, message, line: line + 1, column: character + 1, code };
}

export type SectionChecker = {
  /** Syntax, then import rules, then types; the diagnostics of the first stage that fails. */
  check(source: string, ambient: string): Diagnostic[];
};

/**
 * A type checker for section sources against the real types of React and the
 * kit. Library files are parsed once and reused by every check.
 */
export function createSectionChecker(declarations: Record<string, string>): SectionChecker {
  const cache = new Map<string, ts.SourceFile>();
  const current = { source: "", ambient: "" };
  const readable = (fileName: string) => readableRoots.some((root) => fileName.startsWith(root));
  const readFile = (fileName: string): string | undefined => {
    if (fileName === sectionFile) return current.source;
    if (fileName === ambientFile) return current.ambient;
    if (Object.hasOwn(declarations, fileName)) return declarations[fileName];
    return readable(fileName) ? ts.sys.readFile(fileName) : undefined;
  };

  const host: ts.CompilerHost = {
    getSourceFile(fileName, languageVersion) {
      const text = readFile(fileName);
      if (text === undefined) return undefined;
      if (fileName === sectionFile || fileName === ambientFile)
        return ts.createSourceFile(fileName, text, languageVersion, true);
      let file = cache.get(fileName);
      if (!file) {
        file = ts.createSourceFile(fileName, text, languageVersion);
        cache.set(fileName, file);
      }
      return file;
    },
    getDefaultLibFileName: (options) => join(libDir, ts.getDefaultLibFileName(options)),
    getDefaultLibLocation: () => libDir,
    writeFile: () => {},
    getCurrentDirectory: () => virtualDir,
    getCanonicalFileName: (fileName) => fileName,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (fileName) => readFile(fileName) !== undefined,
    readFile,
    directoryExists: (dir) =>
      dir.startsWith(virtualDir) || (ts.sys.directoryExists?.(dir) ?? false),
    realpath: (path) => (readable(path) ? (ts.sys.realpath?.(path) ?? path) : path),
    getDirectories: () => [],
  };

  let previous: ts.Program | undefined;

  return {
    check(source, ambient) {
      current.source = source;
      current.ambient = ambient;
      const program = ts.createProgram({
        rootNames: [ambientFile, sectionFile],
        options: checkOptions,
        host,
        oldProgram: previous,
      });
      previous = program;
      const file = program.getSourceFile(sectionFile);
      if (!file) return [{ stage: "syntax", message: "The source could not be read" }];

      const syntax = program.getSyntacticDiagnostics(file);
      if (syntax.length > 0) return syntax.map((d) => toDiagnostic(d, "syntax"));

      const rules = checkSource(file);
      if (rules.length > 0) return rules;

      const ambientSource = program.getSourceFile(ambientFile);
      return [
        ...program.getGlobalDiagnostics(),
        ...(ambientSource ? program.getSemanticDiagnostics(ambientSource) : []),
        ...program.getSemanticDiagnostics(file),
      ].map((d) => toDiagnostic(d, "types"));
    },
  };
}
