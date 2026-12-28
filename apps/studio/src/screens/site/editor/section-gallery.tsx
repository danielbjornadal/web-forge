import { type SiteDocument, sectionTypeModule, sectionTypeNames } from "@forge/schema";
import type { SiteDetails } from "../../../api/types";
import { useI18n } from "../../../i18n";
import { Dialog } from "../../../ui/dialog";
import { Badge } from "../../../ui/misc";
import { type SectionTypeInfo, sectionTypeInfo } from "../data";

/**
 * Section types a page can hold: the built-in ones except header and footer, then the site's
 * custom ones, without those the site's plan leaves out.
 */
export function pageSectionTypes(
  document: SiteDocument | undefined,
  modules: SiteDetails["modules"],
): SectionTypeInfo[] {
  const types = sectionTypeNames
    .filter((type) => type !== "header" && type !== "footer")
    .map((type) => sectionTypeInfo(type, document))
    .filter((info): info is SectionTypeInfo => info !== null);
  for (const custom of document?.customSections ?? []) {
    const info = sectionTypeInfo(`custom:${custom.slug}`, document);
    if (info) types.push(info);
  }
  return types.filter(({ type }) => {
    const module = sectionTypeModule(type);
    return module === null || modules[module] === "on";
  });
}

export function SectionGallery({
  open,
  onClose,
  onChoose,
  document,
  modules,
}: {
  open: boolean;
  onClose: () => void;
  onChoose: (info: SectionTypeInfo) => void;
  document: SiteDocument | undefined;
  modules: SiteDetails["modules"];
}) {
  const { t, schemaText } = useI18n();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t.editor.addSection}
      size="xl"
      closeLabel={t.common.close}
    >
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {pageSectionTypes(document, modules).map((info) => (
          <li key={info.type}>
            <button
              type="button"
              onClick={() => {
                onChoose(info);
                onClose();
              }}
              className="flex h-full w-full flex-col gap-2 rounded-xl border border-line bg-white p-4 text-left hover:border-brand hover:bg-brand-soft/40"
            >
              <span className="flex items-center gap-2 font-medium">
                {schemaText(info.label)}
                {info.custom && <Badge tone="brand">{t.editor.customSection}</Badge>}
              </span>
              {info.description && (
                <span className="text-sm text-ink-soft">{schemaText(info.description)}</span>
              )}
              {info.variants.length > 0 && (
                <span className="mt-auto flex flex-wrap gap-1 pt-1">
                  {info.variants.map((v) => (
                    <Badge key={v.id}>{schemaText(v.label)}</Badge>
                  ))}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
