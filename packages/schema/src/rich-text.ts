import { z } from "zod";
import { type RichTextLinkAttrs, richTextLinkAttrsSchema } from "./values";

/**
 * Rich text is a constrained JSON document shaped like ProseMirror/Tiptap JSON:
 * paragraphs, headings h2-h4, bullet and numbered lists, line breaks, and text
 * with bold, italic and link marks. It never carries HTML.
 */
export type RichTextMark =
  | { type: "bold" }
  | { type: "italic" }
  | { type: "link"; attrs: RichTextLinkAttrs };
export type RichTextText = { type: "text"; text: string; marks?: RichTextMark[] };
export type RichTextHardBreak = { type: "hardBreak" };
export type RichTextInline = RichTextText | RichTextHardBreak;
export type RichTextParagraph = { type: "paragraph"; content?: RichTextInline[] };
export type RichTextHeading = {
  type: "heading";
  attrs: { level: 2 | 3 | 4 };
  content?: RichTextInline[];
};
export type RichTextList = {
  type: "bulletList" | "orderedList";
  content: RichTextListItem[];
};
export type RichTextListItem = {
  type: "listItem";
  content: Array<RichTextParagraph | RichTextList>;
};
export type RichTextBlock = RichTextParagraph | RichTextHeading | RichTextList;
export type RichTextDocument = { type: "doc"; content: RichTextBlock[] };

const markSchema: z.ZodType<RichTextMark> = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("bold") }),
  z.strictObject({ type: z.literal("italic") }),
  z.strictObject({ type: z.literal("link"), attrs: richTextLinkAttrsSchema }),
]);

const inlineSchema: z.ZodType<RichTextInline> = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("text"),
    text: z.string().min(1).max(10_000),
    marks: z.array(markSchema).max(3).optional(),
  }),
  z.strictObject({ type: z.literal("hardBreak") }),
]);

const inlineContent = z.array(inlineSchema).max(500).optional();

const paragraphSchema: z.ZodType<RichTextParagraph> = z.strictObject({
  type: z.literal("paragraph"),
  content: inlineContent,
});

const headingSchema: z.ZodType<RichTextHeading> = z.strictObject({
  type: z.literal("heading"),
  attrs: z.strictObject({ level: z.union([z.literal(2), z.literal(3), z.literal(4)]) }),
  content: inlineContent,
});

const listItemSchema: z.ZodType<RichTextListItem> = z.strictObject({
  type: z.literal("listItem"),
  get content() {
    return z
      .array(z.union([paragraphSchema, listSchema]))
      .min(1)
      .max(20);
  },
});

const listSchema: z.ZodType<RichTextList> = z.strictObject({
  type: z.enum(["bulletList", "orderedList"]),
  content: z.array(listItemSchema).min(1).max(200),
});

const blockSchema: z.ZodType<RichTextBlock> = z.union([paragraphSchema, headingSchema, listSchema]);

export const richTextSchema = z.strictObject({
  type: z.literal("doc"),
  content: z.array(blockSchema).max(500),
}) satisfies z.ZodType<RichTextDocument>;

/** Every link target inside a rich text document, in document order. */
export function richTextLinks(doc: RichTextDocument): RichTextLinkAttrs[] {
  const links: RichTextLinkAttrs[] = [];
  const visitInline = (nodes: RichTextInline[] | undefined) => {
    for (const node of nodes ?? []) {
      if (node.type !== "text") continue;
      for (const mark of node.marks ?? []) if (mark.type === "link") links.push(mark.attrs);
    }
  };
  const visitBlocks = (blocks: Array<RichTextBlock | RichTextListItem>) => {
    for (const block of blocks) {
      if (block.type === "paragraph" || block.type === "heading") visitInline(block.content);
      else visitBlocks(block.content);
    }
  };
  visitBlocks(doc.content);
  return links;
}
