import type { RichTextDocument } from "@forge/schema";
import { type Editor, EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import { useFieldId } from "../../ui/field";
import { Icon, type IconName } from "../../ui/misc";
import {
  fromRichText,
  isAllowedHref,
  PAGE_LINK_PREFIX,
  richTextExtensions,
  toRichText,
} from "../rich-text-doc";
import { deepEqual } from "../values";
import type { WidgetProps } from "./fields-form";
import { draftOf, type LinkDraft, LinkTargetFields, targetOf } from "./link-widget";

export function RichTextWidget({ def, value, onChange, label, help, error }: WidgetProps) {
  const id = useFieldId();
  const latest = useRef(onChange);
  latest.current = onChange;
  const doc = value as RichTextDocument | undefined;
  const editor = useEditor({
    extensions: richTextExtensions(),
    content: fromRichText(doc),
    editorProps: {
      attributes: {
        id,
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": `${id}-label`,
        ...(error ? { "aria-invalid": "true" } : {}),
      },
    },
    onUpdate: ({ editor: instance }) => {
      const next = toRichText(instance.getJSON());
      latest.current(next.content.length === 0 && !def.required ? undefined : next);
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const current = toRichText(editor.getJSON());
    const incoming = doc ?? { type: "doc", content: [] };
    if (!deepEqual(current, incoming))
      editor.commands.setContent(fromRichText(doc), { emitUpdate: false });
  }, [editor, doc]);

  return (
    <div className="space-y-1">
      <span id={`${id}-label`} className="block text-sm font-medium">
        {label}
        {def.required && (
          <span aria-hidden="true" className="ml-0.5 text-danger">
            *
          </span>
        )}
      </span>
      <div
        className={cx(
          "prose-editor overflow-hidden rounded-md border bg-white text-sm",
          error ? "border-danger" : "border-line",
        )}
      >
        {editor && <Toolbar editor={editor} />}
        <EditorContent editor={editor} />
      </div>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : help ? (
        <p className="truncate text-xs text-ink-soft" title={help}>
          {help}
        </p>
      ) : null}
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const { t } = useI18n();
  const [linkOpen, setLinkOpen] = useState(false);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      link: e.isActive("link"),
      level: ([2, 3, 4] as const).find((level) => e.isActive("heading", { level })) ?? 0,
    }),
  });
  const button = (icon: IconName, labelText: string, active: boolean, run: () => void) => (
    <button
      type="button"
      aria-label={labelText}
      title={labelText}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
      className={cx(
        "inline-flex size-8 items-center justify-center rounded",
        active ? "bg-brand-soft text-brand" : "text-ink-soft hover:bg-ink/5",
      )}
    >
      <Icon name={icon} />
    </button>
  );
  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-line bg-canvas px-1.5 py-1">
      <select
        aria-label={t.richText.style}
        value={state.level}
        onChange={(e) => {
          const level = Number(e.target.value);
          const chain = editor.chain().focus();
          if (level === 0) chain.setParagraph().run();
          else chain.setHeading({ level: level as 2 | 3 | 4 }).run();
        }}
        className="h-8 rounded border border-line bg-white px-1.5 text-xs"
      >
        <option value={0}>{t.richText.paragraph}</option>
        <option value={2}>{t.richText.heading(2)}</option>
        <option value={3}>{t.richText.heading(3)}</option>
        <option value={4}>{t.richText.heading(4)}</option>
      </select>
      {button("bold", t.richText.bold, state.bold, () => editor.chain().focus().toggleBold().run())}
      {button("italic", t.richText.italic, state.italic, () =>
        editor.chain().focus().toggleItalic().run(),
      )}
      {button("list", t.richText.bulletList, state.bullet, () =>
        editor.chain().focus().toggleBulletList().run(),
      )}
      {button("listOrdered", t.richText.orderedList, state.ordered, () =>
        editor.chain().focus().toggleOrderedList().run(),
      )}
      {button("link", t.richText.link, state.link, () => setLinkOpen(true))}
      {state.link &&
        button("unlink", t.richText.unlink, false, () =>
          editor.chain().focus().extendMarkRange("link").unsetLink().run(),
        )}
      <LinkDialog editor={editor} open={linkOpen} onClose={() => setLinkOpen(false)} />
    </div>
  );
}

function LinkDialog({
  editor,
  open,
  onClose,
}: {
  editor: Editor;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<LinkDraft | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!open) return;
    const attrs = editor.getAttributes("link") as { href?: string; target?: string | null };
    const href = attrs.href ?? "";
    const target = href.startsWith(PAGE_LINK_PREFIX)
      ? { type: "page" as const, pageId: href.slice(PAGE_LINK_PREFIX.length) }
      : { type: "url" as const, href };
    setDraft(href ? draftOf({ ...target, newTab: attrs.target === "_blank" }) : draftOf(undefined));
    setError(undefined);
  }, [open, editor]);

  const apply = () => {
    if (!draft) return;
    const target = targetOf(draft);
    const href = target.type === "page" ? `${PAGE_LINK_PREFIX}${target.pageId}` : target.href;
    if (!isAllowedHref(href)) return setError(t.errors.href);
    const chain = editor.chain().focus().extendMarkRange("link");
    if (editor.state.selection.empty && !editor.isActive("link")) {
      const text = draft.kind === "page" ? t.richText.linkText : draft.text.trim();
      chain
        .insertContent({
          type: "text",
          text,
          marks: [{ type: "link", attrs: { href, target: draft.newTab ? "_blank" : null } }],
        })
        .run();
    } else chain.setLink({ href, target: draft.newTab ? "_blank" : null }).run();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t.richText.link}
      size="sm"
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" onClick={apply}>
            {t.common.apply}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <LinkTargetFields draft={draft} onChange={setDraft} error={error} />
        {error && (
          <p role="alert" className="mt-2 text-xs text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
