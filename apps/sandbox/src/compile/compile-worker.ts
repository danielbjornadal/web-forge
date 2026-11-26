/*
 * The compile worker: the static stages of a compile (syntax, import rules,
 * types, CSS). They run in a worker so the host can terminate a compile that
 * overruns its deadline, such as a type that takes the checker too long.
 *
 * The worker runs with Node's own type stripping, which keeps TypeScript's
 * memory to about half of what it takes under tsx: its modules import packages,
 * types and each other with `.ts` extensions only.
 */
import { parentPort, workerData } from "node:worker_threads";
import type { Diagnostic, DiagnosticStage } from "../contract.ts";
import { createSectionChecker, emitKitDeclarations, type SectionChecker } from "./checker.ts";
import { buildSectionCss, sectionStylesheet } from "./css.ts";
import { ambientDeclarations, propsTypeOf } from "./props-type.ts";
import type { CompileWorkerInit, CompileWorkerMessage, CompileWorkerRequest } from "./protocol.ts";

const init = workerData as CompileWorkerInit;
const port = parentPort;
const post = (message: CompileWorkerMessage) => port?.postMessage(message);

async function run(
  checker: SectionChecker,
  stylesheet: string,
  request: CompileWorkerRequest,
): Promise<CompileWorkerMessage> {
  const stage = (name: DiagnosticStage) => post({ type: "stage", id: request.id, stage: name });
  const failed = (diagnostics: Diagnostic[]): CompileWorkerMessage => ({
    type: "result",
    id: request.id,
    result: { ok: false, diagnostics },
  });

  stage("types");
  const problems = checker.check(request.source, ambientDeclarations(request.fields));
  if (problems.length > 0) return failed(problems);

  stage("css");
  const css = await buildSectionCss(stylesheet, request.source);
  if (!css.ok) return failed(css.diagnostics);

  return {
    type: "result",
    id: request.id,
    result: { ok: true, css: css.css, propsType: propsTypeOf(request.fields) },
  };
}

if (port && init.task === "emit")
  post({ type: "declarations", declarations: emitKitDeclarations() });

if (port && init.task === "compile") {
  const checker = createSectionChecker(init.declarations);
  const stylesheet = sectionStylesheet(init.siteStylesheet);
  port.on("message", async (request: CompileWorkerRequest) =>
    post(await run(checker, stylesheet, request)),
  );
  // Warms the checker and Tailwind, so the first real compile is a warm one.
  await run(checker, stylesheet, {
    id: "warm-up",
    source:
      'export default function Warm(props: Props) { return <p className="p-4">{props.title}</p>; }',
    fields: { title: { kind: "text", label: "Title", required: true } },
  });
  post({ type: "ready" });
}
