import type { SiteDocument } from "@forge/schema";
import { itemSummary } from "../../../editor/fields/list-widget";
import type { DisplaySection } from "../../../editor/page-session";
import { useI18n } from "../../../i18n";
import { Button, IconButton } from "../../../ui/button";
import { cx } from "../../../ui/cx";
import { Badge, Icon } from "../../../ui/misc";
import { SortableList } from "../../../ui/sortable";
import { sectionTypeInfo } from "../data";

function sectionSubtitle(section: DisplaySection): string | undefined {
  return itemSummary({ kind: "group", label: "", fields: {} }, section.props);
}

export function SectionList({
  sections,
  document,
  errors,
  onSelect,
  onMove,
  onDuplicate,
  onRemove,
  onAdd,
  onSelectChrome,
  hasHeader,
  hasFooter,
}: {
  sections: DisplaySection[];
  document: SiteDocument | undefined;
  errors: Record<string, unknown>;
  onSelect: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
  onSelectChrome: (which: "header" | "footer") => void;
  hasHeader: boolean;
  hasFooter: boolean;
}) {
  const { t, schemaText } = useI18n();
  const chrome = (which: "header" | "footer", present: boolean) => (
    <button
      type="button"
      onClick={() => onSelectChrome(which)}
      className="flex w-full items-center gap-2 rounded-lg border border-dashed border-line bg-white/60 px-3 py-2 text-left text-sm hover:border-brand/50"
    >
      <span className="font-medium">{which === "header" ? t.editor.header : t.editor.footer}</span>
      <span className="text-xs text-ink-soft">
        {present ? t.editor.everyPage : t.editor.notSet}
      </span>
      <Icon name="chevronRight" className="ml-auto text-ink-soft" />
    </button>
  );
  return (
    <div className="space-y-3">
      {chrome("header", hasHeader)}
      {sections.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-ink-soft">
          {t.editor.noSections}
        </p>
      ) : (
        <SortableList
          items={sections}
          getId={(section) => section.id}
          className="space-y-2"
          onMove={(from, to) => {
            const moved = sections[from];
            const target = sections[to];
            if (!moved || !target || moved.isNew || target.isNew) return;
            const storedIndex = sections
              .filter((s) => !s.isNew)
              .findIndex((s) => s.id === target.id);
            onMove(moved.id, storedIndex);
          }}
          renderItem={(section, _index, handle) => {
            const info = sectionTypeInfo(section.type, document);
            const label = info ? schemaText(info.label) : section.type;
            const subtitle = sectionSubtitle(section);
            const invalid = Boolean(errors[section.id]);
            return (
              <div
                className={cx(
                  "group flex items-center gap-1 rounded-lg border bg-white px-1.5 py-1.5",
                  invalid ? "border-danger/60" : "border-line",
                )}
              >
                {section.isNew ? <span className="w-7" /> : handle(t.editor.dragSection(label))}
                <button
                  type="button"
                  onClick={() => onSelect(section.id)}
                  className="min-w-0 flex-1 rounded px-1 py-0.5 text-left"
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {label}
                    {section.isNew && <Badge tone="warn">{t.editor.notAddedYet}</Badge>}
                    {invalid && !section.isNew && (
                      <Badge tone="danger">{t.fields.needsAttention}</Badge>
                    )}
                  </span>
                  {subtitle && (
                    <span className="block truncate text-xs text-ink-soft">{subtitle}</span>
                  )}
                </button>
                {!section.isNew && (
                  <IconButton
                    label={t.editor.duplicate(label)}
                    onClick={() => onDuplicate(section.id)}
                  >
                    <Icon name="copy" />
                  </IconButton>
                )}
                <IconButton label={t.editor.remove(label)} onClick={() => onRemove(section.id)}>
                  <Icon name="trash" />
                </IconButton>
              </div>
            );
          }}
        />
      )}
      <Button className="w-full" icon={<Icon name="plus" />} onClick={onAdd}>
        {t.editor.addSection}
      </Button>
      {chrome("footer", hasFooter)}
    </div>
  );
}
