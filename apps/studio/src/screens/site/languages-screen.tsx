import {
  type Fields,
  f,
  localeInfo,
  pagePathSchema,
  prefixedPath,
  type SiteDocument,
  type SiteLanguage,
  type SiteLocale,
  siteLocales,
  type TextUse,
  type TranslatableText,
} from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useParams, useSearchParams } from "react-router";
import { isApiError } from "../../api/client";
import { api, type SettingsPatch } from "../../api/endpoints";
import type { CollectionView, PageSummary, SiteView, TranslationText } from "../../api/types";
import { FieldsEditor } from "../../editor/fields/fields-editor";
import { SettingsConflict, saveSettings } from "../../editor/settings-save";
import { type FieldErrors, hasErrors, validateValues } from "../../editor/validation";
import { fieldAt, type Path } from "../../editor/values";
import { type Messages, useI18n } from "../../i18n";
import { Button, IconButton } from "../../ui/button";
import { describedBy, FieldShell, Input, Select, useFieldId } from "../../ui/field";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { Switch } from "../../ui/switch";
import { Tabs } from "../../ui/tabs";
import { useToast } from "../../ui/toast";
import {
  sectionTypeInfo,
  useCollections,
  useDraft,
  usePages,
  usePreviewBase,
  useSetSite,
  useSite,
} from "./data";
import { PreviewFrame } from "./editor/preview-frame";
import {
  languageName,
  plainText,
  type SaveStatus,
  type TextFilter,
  TranslationSaver,
  textGroups,
  useTranslations,
} from "./languages-data";
import { planRefusal } from "./plan-data";

const editId = (locale: SiteLocale, id: string) => `${locale}:${id}`;

/** Saves settings keys of the languages card and reloads the translations, whose languages follow them. */
function useLanguageSettings(site: SiteView) {
  const { t } = useI18n();
  const toast = useToast();
  const setSite = useSetSite();
  const queryClient = useQueryClient();
  return async (patch: SettingsPatch, done?: string): Promise<boolean> => {
    try {
      setSite(await saveSettings(api, site, patch));
      void queryClient.invalidateQueries({ queryKey: ["translations", site.id] });
      toast.show({ tone: "success", message: done ?? t.common.saved });
      return true;
    } catch (error) {
      if (error instanceof SettingsConflict) {
        setSite(error.site);
        toast.show({ message: t.settings.conflict, duration: 9000 });
      } else toast.show({ tone: "error", message: planRefusal(error, t) ?? t.editor.saveFailed });
      return false;
    }
  };
}

function LanguagesCard({
  site,
  progress,
}: {
  site: SiteView;
  progress: Map<SiteLocale, { translated: number; total: number }>;
}) {
  const { t, locale: ui } = useI18n();
  const save = useLanguageSettings(site);
  const [, setSearch] = useSearchParams();
  const mainId = useFieldId();
  const pickId = useFieldId();
  const languages: SiteLanguage[] = site.settings.languages ?? [];
  const added = new Set([site.settings.locale, ...languages.map((l) => l.locale)]);
  const free = siteLocales.filter((locale) => !added.has(locale));
  const [main, setMain] = useState(site.settings.locale);
  const [pick, setPick] = useState<SiteLocale | "">("");
  const name = (locale: SiteLocale) => languageName(locale, ui);
  const mainChoices = siteLocales.filter(
    (locale) => locale === site.settings.locale || !added.has(locale),
  );

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <FieldShell id={mainId} label={t.languages.main} help={t.languages.mainHelp}>
          <Select
            id={mainId}
            value={main}
            onChange={(e) => setMain(e.target.value as SiteLocale)}
            className="w-60"
            {...describedBy(mainId, undefined, t.languages.mainHelp)}
          >
            {mainChoices.map((locale) => (
              <option key={locale} value={locale}>
                {name(locale)}
              </option>
            ))}
          </Select>
        </FieldShell>
        {main !== site.settings.locale && (
          <Button variant="primary" className="mb-5" onClick={() => void save({ locale: main })}>
            {t.common.save}
          </Button>
        )}
      </div>
      <div className="space-y-2">
        <h2 className="text-sm font-medium">{t.languages.further}</h2>
        {languages.length === 0 && <p className="text-sm text-ink-soft">{t.languages.none}</p>}
        <ul className="space-y-2">
          {languages.map((language) => {
            const counts = progress.get(language.locale);
            return (
              <li
                key={language.locale}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-3 py-2"
              >
                <span className="font-medium">{name(language.locale)}</span>
                {counts && (
                  <Badge tone={counts.translated === counts.total ? "ok" : "neutral"}>
                    {t.languages.progress(counts.translated, counts.total)}
                  </Badge>
                )}
                <span className="ml-auto flex items-center gap-2 text-sm text-ink-soft">
                  <Switch
                    checked={language.live}
                    label={`${t.languages.live}: ${name(language.locale)}`}
                    onChange={(live) =>
                      void save({
                        languages: languages.map((l) =>
                          l.locale === language.locale ? { ...l, live } : l,
                        ),
                      })
                    }
                  />
                  {language.live ? t.languages.live : t.languages.hidden}
                </span>
                <IconButton
                  label={t.languages.remove(name(language.locale))}
                  onClick={() =>
                    void save(
                      { languages: languages.filter((l) => l.locale !== language.locale) },
                      t.languages.removed(name(language.locale)),
                    )
                  }
                >
                  <Icon name="trash" />
                </IconButton>
              </li>
            );
          })}
        </ul>
        {free.length > 0 && (
          <form
            className="flex flex-wrap items-end gap-2 pt-1"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!pick) return;
              const saved = await save(
                { languages: [...languages, { locale: pick, live: false }] },
                t.languages.added(name(pick)),
              );
              if (saved) {
                setSearch({ locale: pick }, { replace: true });
                setPick("");
              }
            }}
          >
            <FieldShell id={pickId} label={t.languages.pick}>
              <Select
                id={pickId}
                value={pick}
                onChange={(e) => setPick(e.target.value as SiteLocale)}
                className="w-60"
              >
                <option value="" />
                {free.map((locale) => (
                  <option key={locale} value={locale}>
                    {name(locale)}
                  </option>
                ))}
              </Select>
            </FieldShell>
            <Button type="submit" icon={<Icon name="plus" />} disabled={!pick}>
              {t.languages.add}
            </Button>
          </form>
        )}
      </div>
    </Card>
  );
}

const toPath = (field: string): Path =>
  field === "" ? [] : field.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part));

/** Where a text is used, for people: `Hero › Heading`, `Page title`, `Header › Menu item`. */
function useDescribe(document: SiteDocument | undefined) {
  const { t, schemaText } = useI18n();
  return useMemo(() => {
    const sections = new Map<string, string>();
    for (const section of [document?.site.header, document?.site.footer])
      if (section) sections.set(section.id, section.type);
    for (const page of document?.pages ?? [])
      for (const section of page.sections) sections.set(section.id, section.type);
    const fieldLabel = (fields: Fields | undefined, field: string) => {
      const found = fields ? fieldAt(fields, toPath(field)) : null;
      if (!found) return field;
      const label = schemaText(found.def.label);
      if (found.rest[0] === "label") return `${label} › ${t.languages.linkLabel}`;
      if (found.rest[0] === "alt") return `${label} › ${t.languages.imageAlt}`;
      return label;
    };
    return (use: TextUse): string => {
      if (use.mediaId) return t.languages.imageAlt;
      if (use.sectionId) {
        const type = sections.get(use.sectionId);
        const info = type ? sectionTypeInfo(type, document) : null;
        const section = info ? schemaText(info.label) : (type ?? use.sectionId);
        return `${section} › ${fieldLabel(info?.fields, use.field)}`;
      }
      if (use.area === "collection") {
        const collection = document?.collections.find((c) => c.id === use.collectionId);
        return `${collection?.name ?? ""} › ${fieldLabel(collection?.fields, use.field)}`;
      }
      const known: Record<string, string> = {
        title: t.languages.pageTitle,
        description: t.languages.pageDescription,
        "seo.titleTemplate": t.settings.titleTemplate,
        "seo.description": t.settings.seoDescription,
        "seo.socialImage.alt": `${t.settings.socialImage} › ${t.languages.imageAlt}`,
      };
      if (use.field.startsWith("business.openingHours")) return t.languages.hoursNote;
      return known[use.field] ?? use.field;
    };
  }, [document, t, schemaText]);
}

function translationErrors(
  fields: Fields,
  text: TranslationText,
  value: TranslatableText | null,
  t: Messages,
): FieldErrors {
  const errors = validateValues(fields, value === null ? {} : { value }, t.errors);
  if (typeof value === "string" && text.mustContain && value && !value.includes(text.mustContain))
    errors.value = t.languages.mustContain(text.mustContain);
  return errors;
}

function TranslationRow({
  siteId,
  text,
  main,
  locale,
  value,
  pages,
  collections,
  describe,
  onChange,
  onFocus,
}: {
  siteId: string;
  text: TranslationText;
  /** The main language, which the original is in. */
  main: SiteLocale;
  locale: SiteLocale;
  value: TranslatableText | null;
  pages: readonly PageSummary[];
  collections: readonly CollectionView[];
  describe: (use: TextUse) => string;
  onChange: (value: TranslatableText | null, valid: boolean) => void;
  onFocus: () => void;
}) {
  const { t, locale: ui } = useI18n();
  const name = languageName(locale, ui);
  const fields = useMemo<Fields>(
    () => ({
      value:
        text.kind === "text"
          ? f.text({
              label: name,
              ...(text.maxLength !== undefined && { maxLength: text.maxLength }),
              multiline: text.multiline,
            })
          : f.richText({ label: name }),
    }),
    [text.kind, text.maxLength, text.multiline, name],
  );
  const errors = translationErrors(fields, text, value, t);
  const suggestion = text.suggestions[locale];
  const places = [...new Set(text.uses.map(describe))];
  return (
    <li
      id={`text-${text.key}`}
      className="grid gap-4 rounded-lg border border-line bg-white p-4 md:grid-cols-2"
      onFocus={onFocus}
    >
      <div className="min-w-0 space-y-1">
        <p className="text-xs text-ink-soft">{places.join(" · ")}</p>
        <p className="whitespace-pre-line text-sm" lang={main}>
          {plainText(text.source)}
        </p>
      </div>
      <div className="min-w-0 space-y-2">
        <FieldsEditor
          siteId={siteId}
          pages={pages}
          collections={collections}
          fields={fields}
          value={value === null ? {} : { value }}
          errors={errors}
          onChange={(next) => {
            const updated = (next.value as TranslatableText | undefined) ?? null;
            onChange(updated, !hasErrors(translationErrors(fields, text, updated, t)));
          }}
        />
        {value === null && suggestion !== undefined ? (
          <div className="space-y-2 rounded-md bg-canvas p-3 text-sm">
            <p className="text-ink-soft">{t.languages.suggestion}</p>
            <p className="whitespace-pre-line">{plainText(suggestion)}</p>
            <Button size="sm" onClick={() => onChange(suggestion, true)}>
              {t.languages.useSuggestion}
            </Button>
          </div>
        ) : value === null ? (
          <p className="text-xs text-ink-soft">{t.languages.fallback}</p>
        ) : null}
      </div>
    </li>
  );
}

/** Whether an address typed for a page can be saved: empty (the main path) or a valid path. */
const savablePath = (value: string) =>
  value.trim() === "" || pagePathSchema.safeParse(value.trim()).success;

function PageAddress({
  page,
  locale,
  value,
  onChange,
}: {
  page: { id: string; path: string };
  locale: SiteLocale;
  /** What the owner typed, or the stored address. */
  value: string;
  onChange: (value: string) => void;
}) {
  const { t, locale: ui } = useI18n();
  const id = useFieldId();
  const prefix = `/${localeInfo[locale].prefix}`;
  if (page.path === "/")
    return (
      <p className="text-sm text-ink-soft">
        {t.languages.homeAddress} <code>{prefix}</code>
      </p>
    );
  const error = savablePath(value) ? undefined : t.languages.pathRule;
  return (
    <FieldShell id={id} label={t.languages.address(languageName(locale, ui))} error={error}>
      <div className="flex items-center gap-1">
        <code className="text-sm text-ink-soft">{prefix}</code>
        <Input
          id={id}
          value={value}
          placeholder={page.path}
          className="max-w-sm font-mono"
          onChange={(e) => onChange(e.target.value)}
          {...describedBy(id, error, undefined)}
        />
      </div>
    </FieldShell>
  );
}

function SaveState({ status }: { status: SaveStatus }) {
  const { t } = useI18n();
  return (
    <span
      role="status"
      aria-live="polite"
      className={status === "error" ? "text-sm text-danger" : "text-sm text-ink-soft"}
    >
      {status === "saving" && <Spinner />} {t.languages.status[status]}
    </span>
  );
}

export function LanguagesScreen() {
  const { siteId = "" } = useParams();
  const { t, locale: ui } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const site = useSite(siteId);
  const view = useTranslations(siteId);
  const draft = useDraft(siteId);
  const pages = usePages(siteId);
  const collections = useCollections(siteId);
  const previewBase = usePreviewBase(siteId);
  const [search, setSearch] = useSearchParams();
  const [filter, setFilter] = useState<TextFilter>("missing");
  const [query, setQuery] = useState("");
  const [edits, setEdits] = useState<Record<string, TranslatableText | null>>({});
  const [pathEdits, setPathEdits] = useState<Record<string, string>>({});
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [focused, setFocused] = useState<{ key: string; pageId?: string; sectionId?: string }>();
  const [jump, setJump] = useState<{ key: string; nonce: number }>();
  const [previewVersion, setPreviewVersion] = useState(0);
  const describe = useDescribe(draft.data?.document);

  const latest = useRef({ t, toast });
  latest.current = { t, toast };
  const saver = useMemo(
    () =>
      new TranslationSaver({
        save: (changes) => api.updateTranslations(siteId, changes),
        onSaved: (saved) => {
          queryClient.setQueryData(["translations", siteId], saved);
          void queryClient.invalidateQueries({ queryKey: ["draft", siteId] });
          void queryClient.invalidateQueries({ queryKey: ["site", siteId] });
          setPreviewVersion((v) => v + 1);
        },
        onError: (error) =>
          latest.current.toast.show({
            tone: "error",
            message: isApiError(error) ? error.message : latest.current.t.editor.saveFailed,
          }),
        retryable: (error) => !isApiError(error) || error.status >= 500,
      }),
    [siteId, queryClient],
  );
  useEffect(() => () => void saver.flush(), [saver]);
  const status = useSyncExternalStore(saver.subscribe, saver.getStatus);

  useEffect(() => {
    if (!jump) return;
    const row = document.getElementById(`text-${jump.key}`);
    row?.scrollIntoView({ block: "center" });
    row
      ?.querySelector<HTMLElement>('[role="textbox"], textarea, input:not([type="hidden"])')
      ?.focus();
  }, [jump]);

  const data = view.data;
  const languages = data?.languages ?? [];
  const requested = search.get("locale");
  const locale =
    languages.find((l) => l.locale === requested)?.locale ?? languages[0]?.locale ?? null;
  const progress = new Map(
    languages.map((l) => [l.locale, { translated: l.translated, total: l.total }]),
  );

  if (site.isError || view.isError)
    return (
      <Notice tone="danger" className="m-6">
        {t.common.loadFailed}
      </Notice>
    );
  if (!site.data || !data) return <Spinner label={t.common.loading} className="m-6" />;

  const groups = locale ? textGroups(data, locale, { filter, search: query, keep }) : [];
  const translationOf = (text: TranslationText): TranslatableText | null => {
    if (!locale) return null;
    const id = editId(locale, text.key);
    return id in edits ? (edits[id] ?? null) : (text.translations[locale] ?? null);
  };
  const pathOf = (page: (typeof data.pages)[number]) => {
    if (!locale) return "";
    const id = editId(locale, page.id);
    return pathEdits[id] ?? page.paths[locale] ?? "";
  };

  const previewPageId =
    focused?.pageId ?? data.pages.find((page) => page.path === "/")?.id ?? data.pages[0]?.id;
  const previewPage = data.pages.find((page) => page.id === previewPageId);
  const previewUrl =
    previewBase && locale && previewPage
      ? `${previewBase}${prefixedPath(locale, previewPage.paths[locale] ?? previewPage.path)}`
      : null;

  const onPreviewSelect = (sectionId: string, field: string | null) => {
    const matches = data.texts.filter((text) =>
      text.uses.some((use) => use.sectionId === sectionId),
    );
    const exact = matches.find((text) =>
      text.uses.some(
        (use) =>
          use.sectionId === sectionId &&
          field !== null &&
          (use.field === field || use.field.startsWith(`${field}.`)),
      ),
    );
    const text = exact ?? matches[0];
    if (!text) return;
    setFilter("all");
    setKeep((current) => new Set(current).add(text.key));
    setJump({ key: text.key, nonce: Date.now() });
  };

  const name = locale ? languageName(locale, ui) : "";
  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <PageHeader title={t.languages.title} description={t.languages.intro} />
      <LanguagesCard key={site.data.settings.locale} site={site.data} progress={progress} />
      {locale && (
        <div className="mt-8 flex gap-6">
          <section className="min-w-0 flex-1 space-y-4" aria-label={t.languages.translateInto}>
            <div className="flex flex-wrap items-center gap-3">
              {languages.length > 1 ? (
                <Tabs
                  label={t.languages.translateInto}
                  value={locale}
                  onChange={(next) => setSearch({ locale: next }, { replace: true })}
                  tabs={languages.map((l) => ({ id: l.locale, label: languageName(l.locale, ui) }))}
                />
              ) : (
                <h2 className="text-lg font-semibold">{t.languages.translateIntoName(name)}</h2>
              )}
              <Tabs
                label={t.languages.filter}
                value={filter}
                onChange={setFilter}
                tabs={[
                  { id: "missing", label: t.languages.missing },
                  { id: "all", label: t.languages.all },
                ]}
              />
              <Input
                type="search"
                aria-label={t.languages.search}
                placeholder={t.languages.search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-56"
              />
              <span className="ml-auto">
                <SaveState status={status} />
              </span>
            </div>
            {groups.length === 0 ? (
              <EmptyState>
                {filter === "missing" && !query ? t.languages.nothingMissing : t.languages.noMatch}
              </EmptyState>
            ) : (
              groups.map((group) => (
                <section key={group.id} className="space-y-3">
                  <div className="space-y-2 border-b border-line pb-2">
                    <h3 className="text-base font-semibold">
                      {group.kind === "site"
                        ? t.languages.site
                        : group.kind === "page"
                          ? `${group.page.title} (${group.page.path})`
                          : t.languages.collection(
                              draft.data?.document.collections.find((c) => c.id === group.id)
                                ?.name ?? "",
                            )}
                    </h3>
                    {group.kind === "page" && (
                      <PageAddress
                        page={group.page}
                        locale={locale}
                        value={pathOf(group.page)}
                        onChange={(typed) => {
                          setPathEdits((all) => ({
                            ...all,
                            [editId(locale, group.page.id)]: typed,
                          }));
                          if (savablePath(typed))
                            saver.setPath({
                              pageId: group.page.id,
                              locale,
                              path: typed.trim() === "" ? null : typed.trim(),
                            });
                        }}
                      />
                    )}
                  </div>
                  <ul className="space-y-3">
                    {group.texts.map((text) => (
                      <TranslationRow
                        key={`${locale}:${text.key}`}
                        siteId={siteId}
                        text={text}
                        main={data.locale}
                        locale={locale}
                        value={translationOf(text)}
                        pages={pages.data ?? []}
                        collections={collections.data ?? []}
                        describe={describe}
                        onFocus={() => {
                          const use = text.uses.find((u) => u.pageId) ?? text.uses[0];
                          setFocused({
                            key: text.key,
                            ...(use?.pageId && { pageId: use.pageId }),
                            ...(use?.sectionId && { sectionId: use.sectionId }),
                          });
                        }}
                        onChange={(value, valid) => {
                          setEdits((all) => ({ ...all, [editId(locale, text.key)]: value }));
                          setKeep((current) =>
                            current.has(text.key) ? current : new Set(current).add(text.key),
                          );
                          if (valid) saver.setText({ key: text.key, locale, value });
                        }}
                      />
                    ))}
                  </ul>
                </section>
              ))
            )}
          </section>
          <aside className="sticky top-4 hidden h-[calc(100vh-10rem)] w-[42%] xl:h-[calc(100vh-6.5rem)] shrink-0 overflow-hidden rounded-lg border border-line lg:block">
            <PreviewFrame
              url={previewUrl}
              version={previewVersion}
              viewport="desktop"
              highlight={focused?.sectionId ?? null}
              onSelect={onPreviewSelect}
              title={t.languages.previewTitle(name)}
            />
          </aside>
        </div>
      )}
    </div>
  );
}
