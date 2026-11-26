import ts from "typescript";
import type { Diagnostic } from "../contract.ts";
import { allowedImports } from "./allowed-imports.ts";

const importHelp = "a custom section may import only react and @forge/kit";

function at(sourceFile: ts.SourceFile, node: ts.Node, message: string, stage: Diagnostic["stage"]) {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { stage, message, line: line + 1, column: character + 1 } satisfies Diagnostic;
}

const functionKinds = new Set([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.Constructor,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
]);

function hasDefaultExport(sourceFile: ts.SourceFile): boolean {
  return sourceFile.statements.some((statement) => {
    if (ts.isExportAssignment(statement)) return !statement.isExportEquals;
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    )
      return statement.exportClause.elements.some((element) => element.name.text === "default");
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    return modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ?? false;
  });
}

/**
 * Refuses what a section may not use: imports of other modules, dynamic
 * `import()`, `require`, `import.meta`, top-level `await` and triple-slash
 * directives; and a module without a default export.
 */
export function checkSource(sourceFile: ts.SourceFile): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const refuse = (node: ts.Node, message: string) =>
    diagnostics.push(at(sourceFile, node, message, "imports"));

  for (const directive of [
    ...sourceFile.referencedFiles,
    ...sourceFile.typeReferenceDirectives,
    ...sourceFile.libReferenceDirectives,
  ]) {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(directive.pos);
    diagnostics.push({
      stage: "imports",
      message: "Triple-slash directives are not allowed",
      line: line + 1,
      column: character + 1,
    });
  }

  const checkSpecifier = (specifier: ts.Expression | undefined) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    if (!allowedImports.has(specifier.text))
      refuse(specifier, `Import of "${specifier.text}" is not allowed: ${importHelp}`);
  };

  const visit = (node: ts.Node, depth: number) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      checkSpecifier(node.moduleSpecifier);
    else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    )
      refuse(node, `\`import = require()\` is not allowed: use \`import\`; ${importHelp}`);
    else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      if (ts.isLiteralTypeNode(argument)) checkSpecifier(argument.literal);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
        refuse(node, `Dynamic import() is not allowed: ${importHelp} at the top of the file`);
      else if (ts.isIdentifier(node.expression) && node.expression.text === "require")
        refuse(node, `require() is not allowed: use \`import\`; ${importHelp}`);
    } else if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword)
      refuse(node, "import.meta is not allowed");
    else if (
      depth === 0 &&
      (ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier))
    )
      refuse(node, "Top-level await is not allowed: a section renders synchronously");
    const inner = functionKinds.has(node.kind) ? depth + 1 : depth;
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  ts.forEachChild(sourceFile, (child) => visit(child, 0));

  if (!hasDefaultExport(sourceFile))
    diagnostics.push({
      stage: "syntax",
      message:
        "The section has no default export: `export default function MySection(props: Props) { … }`",
      line: 1,
      column: 1,
    });
  return diagnostics;
}
