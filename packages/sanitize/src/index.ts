import sanitizeHtml from "sanitize-html";

/**
 * The HTML a custom section may produce. Everything outside these lists is
 * removed; text is kept and escaped. No element or attribute can carry script,
 * styles or a resource from outside the site's media.
 */
const htmlTags = [
  "div",
  "span",
  "p",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "s",
  "small",
  "mark",
  "sup",
  "sub",
  "br",
  "hr",
  "blockquote",
  "figure",
  "figcaption",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "nav",
  "time",
  "address",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "details",
  "summary",
  "a",
  "img",
  "picture",
  "source",
  "button",
  "label",
  "input",
  "output",
];

const svgTags = [
  "svg",
  "g",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "title",
];

const allowedTags = new Set([...htmlTags, ...svgTags]);

/** Elements whose content is dropped with them, not kept as text. */
const nonTextTags = [
  "script",
  "style",
  "textarea",
  "option",
  "noscript",
  "noembed",
  "noframes",
  "iframe",
  "xmp",
  "template",
  "object",
  // The parser keeps the case of tag names inside <svg>.
  "foreignObject",
];

const globalAttributes = ["class", "id", "title", "lang", "dir", "role", "data-field"];

/** Attributes that refer to elements by id, as a space-separated list. */
const idReferenceAttributes = new Set([
  "aria-labelledby",
  "aria-describedby",
  "aria-controls",
  "aria-owns",
  "aria-details",
  "aria-errormessage",
  "aria-flowto",
  "aria-activedescendant",
]);

const svgAttributes = [
  "viewBox",
  "d",
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "points",
  "transform",
  "xmlns",
  "width",
  "height",
  "focusable",
];

const tagAttributes: Record<string, readonly string[]> = {
  a: ["href", "target", "rel"],
  img: ["src", "srcset", "sizes", "alt", "width", "height", "loading", "decoding", "fetchpriority"],
  source: ["src", "srcset", "sizes", "type", "width", "height"],
  time: ["datetime"],
  th: ["colspan", "rowspan", "scope"],
  td: ["colspan", "rowspan"],
  details: ["open"],
  button: ["type"],
  // The calculators of @forge/kit, which the site script enhances.
  div: ["data-calc", "data-calc-locale"],
  input: ["type", "name", "value", "min", "max", "step", "inputmode", "data-calc-input"],
  output: ["data-calc-terms", "data-calc-base", "data-calc-decimals"],
  ...Object.fromEntries(
    svgTags.filter((tag) => tag !== "title").map((tag) => [tag, svgAttributes]),
  ),
};

const svgTagSet = new Set(svgTags);

function attributeAllowed(tag: string, name: string): boolean {
  return (
    globalAttributes.includes(name) ||
    /^aria-[a-z]+$/.test(name) ||
    (tagAttributes[tag]?.includes(name) ?? false)
  );
}

/** Whitespace, control characters and backslashes, which browsers strip or read as `/` in URLs. */
function hasUnsafeUrlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f || char === "\\") return true;
  }
  return false;
}

/** `https:`, `http:`, `mailto:`, `tel:`, a root-relative path (not `//`) or a fragment. */
function hrefAllowed(value: string): boolean {
  if (hasUnsafeUrlCharacter(value)) return false;
  return /^(?:https?:\/\/[^/]|mailto:|tel:|\/(?!\/)|#)/i.test(value);
}

const mediaSegment = "[A-Za-z0-9\\-_.!~*'()%]+";
const mediaPath = new RegExp(`^/_media/${mediaSegment}/${mediaSegment}$`);

/** A root-relative address of the site's media: `/_media/<id>/<file>`. */
function mediaUrlAllowed(value: string): boolean {
  if (!mediaPath.test(value)) return false;
  return value.split("/").every((segment) => segment !== "." && segment !== "..");
}

/** Every candidate of a `srcset` (`url [descriptor]`, comma-separated) points into the site's media. */
function srcsetAllowed(value: string): boolean {
  const candidates = value.split(",").map((candidate) => candidate.trim());
  return candidates.every((candidate) => {
    const [url, ...descriptors] = candidate.split(/\s+/);
    return (
      url !== undefined &&
      mediaUrlAllowed(url) &&
      descriptors.length <= 1 &&
      descriptors.every((d) => /^\d+(?:\.\d+)?[wx]$/.test(d))
    );
  });
}

/** Calculator attributes hold numbers, a locale or terms as JSON; the site script parses them again. */
const calcValues: Record<string, RegExp> = {
  "data-calc-locale": /^[a-z]{2}-[A-Z]{2}$/,
  "data-calc-base": /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i,
  "data-calc-decimals": /^\d$/,
  "data-calc-terms": /^\{[^<>]{0,4000}\}$/,
};

/** SVG presentation values may not reference a resource or script. */
const unsafeSvgValue = /url\s*\(|javascript\s*:|data\s*:/i;

function valueAllowed(tag: string, name: string, value: string): boolean {
  if (name === "href") return hrefAllowed(value);
  if (name === "src") return mediaUrlAllowed(value);
  if (name === "srcset") return srcsetAllowed(value);
  if (Object.hasOwn(calcValues, name)) return calcValues[name]?.test(value) ?? false;
  if (svgTagSet.has(tag)) return !unsafeSvgValue.test(value);
  return true;
}

export type SanitizeOptions = {
  /**
   * The id of the section the HTML belongs to. Every `id` inside it becomes
   * `<sectionId>--<id>`, and fragment links and ARIA references to ids follow,
   * so section content cannot collide with the page's own ids.
   */
  sectionId: string;
};

export type SanitizeReport = {
  html: string;
  /** What was removed, such as `<script>` or `onclick on <button>`, each once in order of appearance. */
  removed: string[];
};

/**
 * Sanitizes the content a custom section rendered, keeping only the allow-list
 * above. `href` takes `https:`, `http:`, `mailto:`, `tel:`, root-relative paths
 * and fragments; `src` and `srcset` only the site's media (`/_media/...`);
 * `target` only `_blank`, which forces `rel="noopener noreferrer"`; a `button`
 * is always `type="button"`, and an `input` always `type="number"` (there are no
 * forms to submit it). `data-section-id` is removed: only the section's own
 * wrapper, added after sanitizing, carries it. Ids are namespaced with
 * `options.sectionId`. Sanitizing the output again returns it unchanged.
 */
export function sanitizeSectionHtmlWithReport(
  html: string,
  options: SanitizeOptions,
): SanitizeReport {
  const removed = new Set<string>();
  const prefix = `${options.sectionId}--`;
  const namespaced = (id: string) => (id.startsWith(prefix) ? id : `${prefix}${id}`);

  const output = sanitizeHtml(html, {
    allowedTags: [...allowedTags],
    allowedAttributes: Object.fromEntries(
      [...allowedTags].map((tag) => [
        tag,
        [...globalAttributes, "aria-*", ...(tagAttributes[tag] ?? [])],
      ]),
    ),
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesAppliedToAttributes: ["href", "src"],
    allowProtocolRelative: false,
    selfClosing: ["img", "br", "hr", "source", "input"],
    nonTextTags,
    disallowedTagsMode: "discard",
    parseStyleAttributes: false,
    // SVG attribute names keep their case (`viewBox`); HTML ones are lowercased
    // below, since React writes some in camel case (`srcSet`, `fetchPriority`).
    parser: { lowerCaseAttributeNames: false },
    onOpenTag(name) {
      if (!allowedTags.has(name)) removed.add(`<${name}>`);
    },
    transformTags: {
      "*": (tagName, attribs) => {
        const kept: sanitizeHtml.Attributes = {};
        for (const [original, value] of Object.entries(attribs)) {
          const name = svgTagSet.has(tagName) ? original : original.toLowerCase();
          if (attributeAllowed(tagName, name) && valueAllowed(tagName, name, value))
            kept[name] = value;
          else if (allowedTags.has(tagName)) removed.add(`${name} on <${tagName}>`);
        }
        if (kept.id) kept.id = namespaced(kept.id);
        for (const name of Object.keys(kept)) {
          if (!idReferenceAttributes.has(name)) continue;
          const ids = (kept[name] ?? "").split(/\s+/).filter(Boolean).map(namespaced);
          if (ids.length > 0) kept[name] = ids.join(" ");
          else delete kept[name];
        }
        if (tagName === "a") {
          if (kept.href && kept.href.length > 1 && kept.href.startsWith("#"))
            kept.href = `#${namespaced(kept.href.slice(1))}`;
          if (kept.target === "_blank") kept.rel = "noopener noreferrer";
          else {
            if (kept.target !== undefined) removed.add(`target on <a>`);
            delete kept.target;
            delete kept.rel;
          }
        }
        if (tagName === "button") kept.type = "button";
        if (tagName === "input") kept.type = "number";
        return { tagName, attribs: kept };
      },
    },
  });

  return { html: output, removed: [...removed] };
}

/** `sanitizeSectionHtmlWithReport` without the report. */
export function sanitizeSectionHtml(html: string, options: SanitizeOptions): string {
  return sanitizeSectionHtmlWithReport(html, options).html;
}
