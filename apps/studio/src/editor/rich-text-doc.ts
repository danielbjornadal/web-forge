import {
  externalHrefSchema,
  type RichTextBlock,
  type RichTextDocument,
  type RichTextInline,
  type RichTextLinkAttrs,
  type RichTextList,
  type RichTextListItem,
  type RichTextMark,
  type RichTextParagraph,
} from "@forge/schema";
import { Link } from "@tiptap/extension-link";
import type { Extensions, JSONContent } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";

/** Inside the editor a link to a page of the site has the address `page:<pageId>`. */
export const PAGE_LINK_PREFIX = "page:";

export function isAllowedHref(href: string): boolean {
  if (href.startsWith(PAGE_LINK_PREFIX)) return href.length > PAGE_LINK_PREFIX.length;
  return externalHrefSchema.safeParse(href).success;
}

/**
 * The editor's nodes and marks are exactly the schema's: paragraphs, headings 2-4,
 * bullet and numbered lists, line breaks, bold, italic and links. Anything else in
 * pasted content has no node to become and is dropped.
 */
export function richTextExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3, 4] },
      blockquote: false,
      code: false,
      codeBlock: false,
      horizontalRule: false,
      strike: false,
      underline: false,
      link: false,
      trailingNode: false,
      dropcursor: false,
    }),
    Link.configure({
      openOnClick: false,
      autolink: false,
      linkOnPaste: false,
      HTMLAttributes: { target: null, rel: null },
      isAllowedUri: (url) => isAllowedHref(url),
    }),
  ];
}

function linkAttrs(attrs: Record<string, unknown> | undefined): RichTextLinkAttrs | null {
  const href = typeof attrs?.href === "string" ? attrs.href.trim() : "";
  if (!isAllowedHref(href)) return null;
  const newTab = attrs?.target === "_blank" ? { newTab: true } : {};
  return href.startsWith(PAGE_LINK_PREFIX)
    ? { type: "page", pageId: href.slice(PAGE_LINK_PREFIX.length), ...newTab }
    : { type: "url", href, ...newTab };
}

function marksOf(node: JSONContent): RichTextMark[] {
  const marks: RichTextMark[] = [];
  const seen = new Set<string>();
  for (const mark of node.marks ?? []) {
    if (seen.has(mark.type)) continue;
    if (mark.type === "bold" || mark.type === "italic") marks.push({ type: mark.type });
    else if (mark.type === "link") {
      const attrs = linkAttrs(mark.attrs);
      if (attrs) marks.push({ type: "link", attrs });
      else continue;
    } else continue;
    seen.add(mark.type);
  }
  return marks;
}

function inline(nodes: JSONContent[] | undefined): RichTextInline[] {
  const result: RichTextInline[] = [];
  for (const node of nodes ?? []) {
    if (node.type === "hardBreak") result.push({ type: "hardBreak" });
    else if (node.type === "text" && node.text) {
      const marks = marksOf(node);
      result.push(
        marks.length > 0
          ? { type: "text", text: node.text, marks }
          : { type: "text", text: node.text },
      );
    } else if (node.content) result.push(...inline(node.content));
  }
  return result;
}

function paragraph(node: JSONContent): RichTextParagraph {
  const content = inline(node.content);
  return content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" };
}

function listItem(node: JSONContent): RichTextListItem {
  const content: RichTextListItem["content"] = [];
  for (const child of node.content ?? []) {
    if (child.type === "bulletList" || child.type === "orderedList") {
      const list = listOf(child);
      if (list) content.push(list);
    } else content.push(paragraph(child));
  }
  return { type: "listItem", content: content.length > 0 ? content : [{ type: "paragraph" }] };
}

function listOf(node: JSONContent): RichTextList | null {
  const items = (node.content ?? []).filter((c) => c.type === "listItem").map(listItem);
  if (items.length === 0) return null;
  return { type: node.type === "orderedList" ? "orderedList" : "bulletList", content: items };
}

function blocks(nodes: JSONContent[] | undefined): RichTextBlock[] {
  const result: RichTextBlock[] = [];
  for (const node of nodes ?? []) {
    switch (node.type) {
      case "paragraph":
        result.push(paragraph(node));
        break;
      case "heading": {
        const raw = Number(node.attrs?.level);
        const level = raw <= 2 ? 2 : raw >= 4 ? 4 : 3;
        const content = inline(node.content);
        result.push({
          type: "heading",
          attrs: { level },
          ...(content.length > 0 && { content }),
        });
        break;
      }
      case "bulletList":
      case "orderedList": {
        const list = listOf(node);
        if (list) result.push(list);
        break;
      }
      default:
        result.push(...blocks(node.content));
    }
  }
  return result;
}

const isEmptyParagraph = (block: RichTextBlock) =>
  block.type === "paragraph" && (block.content?.length ?? 0) === 0;

/** The editor's JSON as a schema rich text document; a document of empty paragraphs has no content. */
export function toRichText(json: JSONContent): RichTextDocument {
  const content = blocks(json.content);
  while (content.length > 0 && isEmptyParagraph(content.at(-1) as RichTextBlock)) content.pop();
  return { type: "doc", content };
}

function editorMarks(marks: RichTextMark[] | undefined): JSONContent["marks"] {
  return marks?.map((mark) => {
    if (mark.type !== "link") return { type: mark.type };
    const target = mark.attrs.newTab ? "_blank" : null;
    const href =
      mark.attrs.type === "page" ? `${PAGE_LINK_PREFIX}${mark.attrs.pageId}` : mark.attrs.href;
    return { type: "link", attrs: { href, target } };
  });
}

function editorNodes(nodes: readonly unknown[] | undefined): JSONContent[] | undefined {
  return nodes?.map((raw) => {
    const node = raw as RichTextBlock | RichTextInline | RichTextListItem;
    if (node.type === "text") {
      const marks = editorMarks(node.marks);
      return marks ? { type: "text", text: node.text, marks } : { type: "text", text: node.text };
    }
    if (node.type === "hardBreak") return { type: "hardBreak" };
    const result: JSONContent = { type: node.type };
    if (node.type === "heading") result.attrs = { level: node.attrs.level };
    const content = editorNodes(node.content);
    if (content) result.content = content;
    return result;
  });
}

/** A schema rich text document as the editor's JSON. */
export function fromRichText(doc: RichTextDocument | undefined): JSONContent {
  const content = editorNodes(doc?.content) ?? [];
  return { type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] };
}
