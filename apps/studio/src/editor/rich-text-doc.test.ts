import { richTextSchema } from "@forge/schema";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { richTextExtensions, toRichText } from "./rich-text-doc";

const editors: Editor[] = [];

function editorWith(html: string): Editor {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: richTextExtensions(),
    content: html,
  });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

const allowedNodes = new Set([
  "doc",
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "text",
  "hardBreak",
]);

function nodeTypes(node: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(node)) for (const child of node) nodeTypes(child, into);
  else if (node && typeof node === "object") {
    const { type, content } = node as { type?: string; content?: unknown };
    if (type) into.add(type);
    if (content) nodeTypes(content, into);
  }
  return into;
}

describe("rich text", () => {
  it("turns a paragraph with bold and a link, and a list, into the schema's JSON", () => {
    const editor = editorWith(
      '<p>Fresh <strong>bread</strong> and <a href="https://example.com" target="_blank">cakes</a></p><ul><li><p>Rye</p></li></ul>',
    );
    const doc = toRichText(editor.getJSON());
    expect(richTextSchema.safeParse(doc).success).toBe(true);
    expect(doc).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Fresh " },
            { type: "text", text: "bread", marks: [{ type: "bold" }] },
            { type: "text", text: " and " },
            {
              type: "text",
              text: "cakes",
              marks: [
                { type: "link", attrs: { type: "url", href: "https://example.com", newTab: true } },
              ],
            },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "Rye" }] }],
            },
          ],
        },
      ],
    });
  });

  it("drops pasted scripts, unknown nodes and unsafe links", () => {
    const editor = editorWith("<p>Safe</p>");
    editor.commands.insertContent(
      '<script>alert("x")</script><blockquote><p>Quoted</p></blockquote><table><tr><td>Cell</td></tr></table><img src="x" onerror="alert(1)"><p><a href="javascript:alert(1)">bad</a> <u>under</u></p>',
    );
    const doc = toRichText(editor.getJSON());
    expect(richTextSchema.safeParse(doc).success).toBe(true);
    expect([...nodeTypes(doc)].every((type) => allowedNodes.has(type))).toBe(true);
    const json = JSON.stringify(doc);
    expect(json).not.toContain("alert");
    expect(json).not.toContain("javascript:");
    expect(json).not.toContain('"link"');
  });
});
