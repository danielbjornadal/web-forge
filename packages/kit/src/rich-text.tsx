import type {
  RichTextBlock,
  RichTextDocument,
  RichTextInline,
  RichTextListItem,
  RichTextMark,
} from "@forge/schema";
import { Fragment, type ReactNode } from "react";
import { Link } from "./link";

export type RichTextProps = {
  value: RichTextDocument | undefined;
  className?: string;
  "data-field"?: string;
};

function renderText(text: string, marks: readonly RichTextMark[] | undefined): ReactNode {
  let node: ReactNode = text;
  for (const mark of marks ?? []) {
    if (mark.type === "bold") node = <strong>{node}</strong>;
    else if (mark.type === "italic") node = <em>{node}</em>;
    else if (mark.type === "link") node = <Link to={mark.attrs}>{node}</Link>;
  }
  return node;
}

function renderInline(nodes: readonly RichTextInline[] | undefined): ReactNode[] {
  return (nodes ?? []).map((node, index) => {
    const key = `${index}`;
    if (node.type === "text" && typeof node.text === "string")
      return <Fragment key={key}>{renderText(node.text, node.marks)}</Fragment>;
    if (node.type === "hardBreak") return <br key={key} />;
    return null;
  });
}

const headingTags = { 2: "h2", 3: "h3", 4: "h4" } as const;

function renderBlock(block: RichTextBlock | RichTextListItem, key: string): ReactNode {
  switch (block.type) {
    case "paragraph":
      return <p key={key}>{renderInline(block.content)}</p>;
    case "heading": {
      const Tag = headingTags[block.attrs?.level] ?? "h2";
      return <Tag key={key}>{renderInline(block.content)}</Tag>;
    }
    case "bulletList":
    case "orderedList": {
      const Tag = block.type === "bulletList" ? "ul" : "ol";
      return <Tag key={key}>{renderBlocks(block.content)}</Tag>;
    }
    case "listItem":
      return <li key={key}>{renderBlocks(block.content)}</li>;
    default:
      return null;
  }
}

function renderBlocks(blocks: ReadonlyArray<RichTextBlock | RichTextListItem> | undefined) {
  return (blocks ?? []).map((block, index) => renderBlock(block, `${index}`));
}

/**
 * Renders a rich text document to elements: paragraphs, headings, lists, line
 * breaks, bold, italic and links, in a `<div class="rich-text">` that spaces and
 * styles them. Nodes and marks outside that vocabulary are left out; the
 * document is never treated as HTML.
 */
export function RichText({ value, className, ...rest }: RichTextProps) {
  if (value?.type !== "doc") return null;
  return (
    <div className={className ? `rich-text ${className}` : "rich-text"} {...rest}>
      {renderBlocks(value.content)}
    </div>
  );
}
