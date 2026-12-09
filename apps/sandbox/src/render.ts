import { RenderContext, type RenderContextValue, Section } from "@forge/kit";
import { sanitizeSectionHtmlWithReport } from "@forge/sanitize";
import { defaultThemeTokens } from "@forge/schema";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MAX_PROPS_BYTES,
  type RenderContextInput,
  type RenderOutcome,
  type RenderRequestInput,
} from "./contract";
import type { PoolResult, RenderPool, RenderRequest } from "./engine/pool";
import type { EngineContext } from "./engine/prelude-entry";

export type Busy = { ok: false; code: "busy"; message: string };

/** Today in Norway as an ISO date. */
export function osloDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Oslo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The render context as the engine reads it, with the defaults of left-out values filled in. */
export function engineContext(context: RenderContextInput, now: Date): EngineContext {
  const site = {
    name: "",
    templateId: "custom",
    theme: defaultThemeTokens,
    ...context.site,
    locale: context.locale,
  } as EngineContext["site"];
  return {
    locale: context.locale,
    mode: context.mode,
    pages: context.pages,
    media: context.media,
    currentPath: context.currentPath ?? "/",
    today: context.today ?? osloDate(now),
    renderedAt: context.renderedAt ?? now.getTime(),
    site,
    ...(context.data && { data: context.data }),
  };
}

const CONTENT = "forge-section-content";

/**
 * Sanitizes what a section rendered and puts it in the kit's `Section`. The
 * wrapper is rendered here, outside the engine, after sanitizing: it is the only
 * element with the section's `id` and `data-section-id`, and agent code cannot
 * change it.
 */
export function sectionHtml(
  content: string,
  sectionId: string,
  mode: RenderContextValue["mode"],
): { html: string; removed: string[] } {
  const sanitized = sanitizeSectionHtmlWithReport(content, { sectionId });
  // Section reads only the mode from the render context.
  const value = { mode } as RenderContextValue;
  const wrapper = renderToStaticMarkup(
    createElement(RenderContext, { value }, createElement(Section, { id: sectionId }, CONTENT)),
  );
  // The section id is an attribute before the content, and may itself hold the marker.
  const at = wrapper.lastIndexOf(CONTENT);
  return {
    html: `${wrapper.slice(0, at)}${sanitized.html}${wrapper.slice(at + CONTENT.length)}`,
    removed: sanitized.removed,
  };
}

type Prepared =
  | { ok: true; request: RenderRequest; context: RenderContextInput }
  | Extract<RenderOutcome, { ok: false }>;

function prepare(input: RenderRequestInput, now: Date): Prepared {
  const { props } = input;
  if (typeof props !== "object" || props === null || Array.isArray(props))
    return { ok: false, code: "invalid_props", message: "props must be an object" };
  const propsJson = JSON.stringify(props);
  if (Buffer.byteLength(propsJson, "utf8") > MAX_PROPS_BYTES)
    return {
      ok: false,
      code: "invalid_props",
      message: `props exceed ${MAX_PROPS_BYTES} bytes as JSON`,
    };
  return {
    ok: true,
    context: input.context,
    request: {
      bundle: input.bundle,
      propsJson,
      contextJson: JSON.stringify(engineContext(input.context, now)),
    },
  };
}

function finish(result: PoolResult, context: RenderContextInput): RenderOutcome | Busy {
  if (!result.ok) return result;
  return { ok: true, html: sectionHtml(result.html, context.sectionId, context.mode).html };
}

/** Renders one section and sanitizes its HTML. */
export async function renderSection(
  pool: Pick<RenderPool, "render">,
  input: RenderRequestInput,
  now = new Date(),
): Promise<RenderOutcome | Busy> {
  const prepared = prepare(input, now);
  if (!prepared.ok) return prepared;
  return finish(await pool.render(prepared.request), prepared.context);
}

/** Renders the sections of a publish; busy for all when the pool cannot take them. */
export async function renderSections(
  pool: Pick<RenderPool, "renderBatch">,
  inputs: RenderRequestInput[],
  now = new Date(),
): Promise<Array<RenderOutcome> | Busy> {
  const prepared = inputs.map((input) => prepare(input, now));
  const requests = prepared.flatMap((p) => (p.ok ? [p.request] : []));
  const results = requests.length > 0 ? await pool.renderBatch(requests) : [];
  if (results.some((result) => !result.ok && result.code === "busy"))
    return { ok: false, code: "busy", message: "The renderer is busy" };
  let next = 0;
  return prepared.map((p) => {
    if (!p.ok) return p;
    const result = finish(results[next++] as PoolResult, p.context);
    return result as RenderOutcome;
  });
}
