/*
 * The prelude: everything a section bundle runs on inside the engine. It is
 * bundled once at start (see prelude.ts) and evaluated in every render before
 * the section. It defines three globals:
 *
 *   __forgeRequire(name)                                       the modules a section may import
 *   __forgeRender(exports, propsJson, contextJson, maxChars)   -> html | { tooLarge: n }
 *   __forgeErrorText(error, maxChars)                          -> a short string
 *
 * The engine has no Intl: the locale methods throw, so a section that relies on
 * them fails its test render at save time instead of rendering wrong formats.
 */

import { renderToStaticMarkup } from "forge:react-dom-server-legacy";
import * as kit from "@forge/kit";
import { RenderContext, type RenderContextValue, type ResolvedMedia } from "@forge/kit";
import type { MediaRef } from "@forge/schema";
import React from "react";
import jsxRuntime from "react/jsx-runtime";

/** What the host passes as `contextJson`. */
export type EngineContext = {
  locale: RenderContextValue["locale"];
  mode: RenderContextValue["mode"];
  pages: Record<string, string>;
  media: Record<string, MediaRef>;
  currentPath: string;
  today: string;
  renderedAt: number;
  site: RenderContextValue["site"];
  data?: RenderContextValue["data"];
};

const hasOwn = (object: object, key: string) => Object.hasOwn(object, key);
const createElement = React.createElement;
const parseJson = JSON.parse;

function refuse(name: string) {
  return function refused(): never {
    throw new TypeError(
      `${name} is not available in custom sections: use formatNumber, formatPrice or formatDate from @forge/kit`,
    );
  };
}

const typedArrayPrototype = Object.getPrototypeOf(Int8Array.prototype) as object;
const localeMethods: Array<[object, string, string[]]> = [
  [Object.prototype, "Object", ["toLocaleString"]],
  [Number.prototype, "Number", ["toLocaleString"]],
  [BigInt.prototype, "BigInt", ["toLocaleString"]],
  [Array.prototype, "Array", ["toLocaleString"]],
  [typedArrayPrototype, "TypedArray", ["toLocaleString"]],
  [Date.prototype, "Date", ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]],
  [String.prototype, "String", ["toLocaleUpperCase", "toLocaleLowerCase", "localeCompare"]],
];
for (const [prototype, owner, names] of localeMethods)
  for (const name of names)
    Object.defineProperty(prototype, name, {
      value: refuse(`${owner}.prototype.${name}`),
      writable: true,
      configurable: true,
    });

const modules: Record<string, unknown> = {
  react: Object.freeze(React),
  "react/jsx-runtime": Object.freeze(jsxRuntime),
  "@forge/kit": Object.freeze(kit),
};

function mediaFileName(variant?: { width: number; format: string }): string {
  return variant ? `w${variant.width}.${variant.format}` : "original";
}

function renderContext(input: EngineContext): RenderContextValue {
  const resolved: Record<string, ResolvedMedia> = {};
  return {
    locale: input.locale,
    mode: input.mode,
    resolvePage: (pageId) => (hasOwn(input.pages, pageId) ? input.pages[pageId] : undefined),
    resolvePath: (path) => path,
    resolveMedia(mediaId) {
      if (hasOwn(resolved, mediaId)) return resolved[mediaId];
      if (!hasOwn(input.media, mediaId)) return undefined;
      const ref = input.media[mediaId] as MediaRef;
      const value: ResolvedMedia = {
        ...ref,
        url: (variant) => `/_media/${encodeURIComponent(ref.id)}/${mediaFileName(variant)}`,
      };
      resolved[mediaId] = value;
      return value;
    },
    formAction: (sectionId) => `/_forge/forms/${encodeURIComponent(sectionId)}`,
    currentPath: input.currentPath,
    today: input.today,
    renderedAt: input.renderedAt,
    site: input.site,
    theme: input.site.theme,
    ...(input.data && { data: input.data }),
  };
}

const globals = globalThis as Record<string, unknown>;

globals.__forgeRequire = (name: string) => {
  if (hasOwn(modules, name)) return modules[name];
  throw new Error(`Cannot import "${name}" in a custom section`);
};

globals.__forgeRender = (
  exports: { default?: unknown } | undefined,
  propsJson: string,
  contextJson: string,
  maxChars: number,
) => {
  const component = exports?.default;
  if (typeof component !== "function" && (typeof component !== "object" || component === null))
    throw new TypeError("The section has no default export component");
  const props = parseJson(propsJson) as Record<string, unknown>;
  const input = parseJson(contextJson) as EngineContext;
  const html = renderToStaticMarkup(
    createElement(
      RenderContext,
      { value: renderContext(input) },
      createElement(component as React.ElementType, props),
    ),
  );
  return html.length > maxChars ? { tooLarge: html.length } : html;
};

globals.__forgeErrorText = (error: unknown, maxChars: number) => {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.length > maxChars ? text.slice(0, maxChars) : text;
};
