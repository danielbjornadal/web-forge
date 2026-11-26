import { use } from "react";
import { RenderContext } from "./context";

/**
 * Marks the element that shows a field, so a click in the Studio's preview jumps
 * to the field's input: `<h2 {...field("heading")}>`. Nested fields use dotted
 * paths: `field("items.0.title")`. Returns `{}` outside preview mode. Call it
 * while rendering, like a hook.
 */
export function field(name: string): { "data-field"?: string } {
  return use(RenderContext)?.mode === "preview" ? { "data-field": name } : {};
}
