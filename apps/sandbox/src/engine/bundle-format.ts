/**
 * A section bundle is one expression that evaluates to the module's exports,
 * with `default` the component. It wraps esbuild's CommonJS output, whose
 * `require` is the prelude's `__forgeRequire`.
 */
export function wrapBundle(commonJs: string): string {
  return `(function(){var module={exports:{}},exports=module.exports,require=globalThis.__forgeRequire;\n${commonJs}\nreturn module.exports;})()`;
}
