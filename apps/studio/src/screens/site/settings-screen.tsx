import {
  type BusinessDetails,
  businessDetailsSchema,
  f,
  MAX_SITE_FILES,
  type OpeningHours,
  openingHoursSchema,
  type Redirect,
  redirectSchema,
  type Section,
  type SiteFile,
  type SiteLocale,
  sectionTypes,
  siteFileSchema,
  siteLocales,
  siteSettingsSchema,
  socialNetworks,
} from "@forge/schema";
import { type ReactNode, useMemo, useState } from "react";
import { useParams } from "react-router";
import type { SettingsPatch } from "../../api/endpoints";
import { api } from "../../api/endpoints";
import type { SiteView } from "../../api/types";
import { FieldsEditor, FieldsSaveForm } from "../../editor/fields/fields-editor";
import { MediaPicker } from "../../editor/fields/media-picker";
import { useMediaLibrary } from "../../editor/media";
import { SettingsConflict, saveSettings } from "../../editor/settings-save";
import { hasErrors, validateValues } from "../../editor/validation";
import { deepEqual } from "../../editor/values";
import { schemaErrors } from "../../editor/zod-errors";
import { useI18n } from "../../i18n";
import { Button, IconButton } from "../../ui/button";
import { Checkbox, describedBy, FieldShell, Input, Select, useFieldId } from "../../ui/field";
import { Card, Icon, PageHeader, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { useCollections, usePages, useSetSite, useSite } from "./data";
import { OpeningHoursEditor } from "./opening-hours-editor";
import { SiteScreen } from "./site-layout";

/** Saves settings keys and tells the owner how it went; a conflict reloads the site. */
function useSettingsSaver(site: SiteView) {
  const { t } = useI18n();
  const toast = useToast();
  const setSite = useSetSite();
  return async (patch: SettingsPatch): Promise<boolean> => {
    try {
      setSite(await saveSettings(api, site, patch));
      toast.show({ tone: "success", message: t.common.saved });
      return true;
    } catch (error) {
      if (error instanceof SettingsConflict) {
        setSite(error.site);
        toast.show({ message: t.settings.conflict, duration: 9000 });
      } else toast.show({ tone: "error", message: t.editor.saveFailed });
      return false;
    }
  };
}

function SettingsCard({
  title,
  description,
  children,
  dirty,
  invalid,
  onSave,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  dirty: boolean;
  invalid: boolean;
  onSave: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (invalid) return;
          setSaving(true);
          try {
            await onSave();
          } finally {
            setSaving(false);
          }
        }}
      >
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-ink-soft">{description}</p>}
        </div>
        {children}
        <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
          {invalid && <span className="text-sm text-danger">{t.editor.fixToSave}</span>}
          <Button type="submit" variant="primary" disabled={!dirty || invalid || saving}>
            {saving ? t.common.saving : t.common.save}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function TextInput({
  label,
  value,
  onChange,
  error,
  type,
  className,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  type?: string;
  className?: string;
  placeholder?: string;
}) {
  const id = useFieldId();
  return (
    <FieldShell id={id} label={label} error={error} className={className}>
      <Input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        {...describedBy(id, error, undefined)}
      />
    </FieldShell>
  );
}

function GeneralCard({ site }: { site: SiteView }) {
  const { t } = useI18n();
  const save = useSettingsSaver(site);
  const [name, setName] = useState(site.settings.name);
  const [locale, setLocale] = useState<SiteLocale>(site.settings.locale);
  const localeId = useFieldId();
  const nameError = name.trim() ? undefined : t.errors.required;
  return (
    <SettingsCard
      title={t.settings.general}
      dirty={name !== site.settings.name || locale !== site.settings.locale}
      invalid={Boolean(nameError)}
      onSave={() => save({ name: name.trim(), locale })}
    >
      <TextInput label={t.settings.siteName} value={name} onChange={setName} error={nameError} />
      <FieldShell id={localeId} label={t.settings.locale}>
        <Select
          id={localeId}
          value={locale}
          onChange={(e) => setLocale(e.target.value as SiteLocale)}
          className="w-60"
        >
          {siteLocales.map((l) => (
            <option key={l} value={l}>
              {t.settings.locales[l]}
            </option>
          ))}
        </Select>
      </FieldShell>
    </SettingsCard>
  );
}

type BusinessForm = {
  name: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  socialLinks: { network: (typeof socialNetworks)[number]; url: string }[];
};

function businessForm(business: BusinessDetails | undefined): BusinessForm {
  return {
    name: business?.name ?? "",
    street: business?.address?.street ?? "",
    postalCode: business?.address?.postalCode ?? "",
    city: business?.address?.city ?? "",
    country: business?.address?.country ?? "NO",
    phone: business?.phone ?? "",
    email: business?.email ?? "",
    socialLinks: business?.socialLinks ?? [],
  };
}

function businessOf(form: BusinessForm, current: BusinessDetails | undefined): BusinessDetails {
  const hasAddress = form.street.trim() || form.postalCode.trim() || form.city.trim();
  const result: BusinessDetails = {
    ...(current?.openingHours && { openingHours: current.openingHours }),
  };
  if (form.name.trim()) result.name = form.name.trim();
  if (hasAddress)
    result.address = {
      street: form.street.trim(),
      postalCode: form.postalCode.trim(),
      city: form.city.trim(),
      ...(form.country.trim() && { country: form.country.trim().toUpperCase() }),
    };
  if (form.phone.trim()) result.phone = form.phone.trim();
  if (form.email.trim()) result.email = form.email.trim();
  if (form.socialLinks.length > 0)
    result.socialLinks = form.socialLinks.map((l) => ({ ...l, url: l.url.trim() }));
  return result;
}

function BusinessCard({ site }: { site: SiteView }) {
  const { t } = useI18n();
  const save = useSettingsSaver(site);
  const initial = useMemo(() => businessForm(site.settings.business), [site.settings.business]);
  const [form, setForm] = useState(initial);
  const value = businessOf(form, site.settings.business);
  const errors = schemaErrors(businessDetailsSchema, value, t.errors);
  const set = (patch: Partial<BusinessForm>) => setForm((current) => ({ ...current, ...patch }));
  return (
    <SettingsCard
      title={t.settings.business}
      description={t.settings.businessIntro}
      dirty={!deepEqual(form, initial)}
      invalid={hasErrors(errors)}
      onSave={() => save({ business: value })}
    >
      <TextInput
        label={t.settings.businessName}
        value={form.name}
        onChange={(name) => set({ name })}
        error={errors.name}
      />
      <TextInput
        label={t.settings.street}
        value={form.street}
        onChange={(street) => set({ street })}
        error={errors["address.street"]}
      />
      <div className="grid grid-cols-[8rem_1fr_6rem] gap-3">
        <TextInput
          label={t.settings.postalCode}
          value={form.postalCode}
          onChange={(postalCode) => set({ postalCode })}
          error={errors["address.postalCode"]}
        />
        <TextInput
          label={t.settings.city}
          value={form.city}
          onChange={(city) => set({ city })}
          error={errors["address.city"]}
        />
        <TextInput
          label={t.settings.country}
          value={form.country}
          onChange={(country) => set({ country })}
          error={errors["address.country"]}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <TextInput
          label={t.settings.phone}
          type="tel"
          value={form.phone}
          onChange={(phone) => set({ phone })}
          error={errors.phone}
        />
        <TextInput
          label={t.settings.email}
          type="email"
          value={form.email}
          onChange={(email) => set({ email })}
          error={errors.email}
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{t.settings.social}</legend>
        {form.socialLinks.map((link, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: links have no id and keep their order
          <div key={index} className="flex items-start gap-2">
            <Select
              aria-label={t.settings.network}
              value={link.network}
              className="w-40"
              onChange={(e) =>
                set({
                  socialLinks: form.socialLinks.map((l, i) =>
                    i === index
                      ? {
                          ...l,
                          network: e.target.value as BusinessForm["socialLinks"][number]["network"],
                        }
                      : l,
                  ),
                })
              }
            >
              {socialNetworks.map((n) => (
                <option key={n} value={n}>
                  {t.settings.networks[n]}
                </option>
              ))}
            </Select>
            <div className="flex-1">
              <Input
                aria-label={t.settings.profileUrl}
                type="url"
                placeholder="https://"
                value={link.url}
                aria-invalid={errors[`socialLinks.${index}.url`] ? true : undefined}
                onChange={(e) =>
                  set({
                    socialLinks: form.socialLinks.map((l, i) =>
                      i === index ? { ...l, url: e.target.value } : l,
                    ),
                  })
                }
              />
              {errors[`socialLinks.${index}.url`] && (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {errors[`socialLinks.${index}.url`]}
                </p>
              )}
            </div>
            <IconButton
              label={t.common.remove}
              onClick={() => set({ socialLinks: form.socialLinks.filter((_, i) => i !== index) })}
            >
              <Icon name="trash" />
            </IconButton>
          </div>
        ))}
        <Button
          size="sm"
          icon={<Icon name="plus" />}
          disabled={form.socialLinks.length >= 12}
          onClick={() =>
            set({ socialLinks: [...form.socialLinks, { network: "facebook", url: "" }] })
          }
        >
          {t.settings.addSocial}
        </Button>
      </fieldset>
    </SettingsCard>
  );
}

const emptyHours: OpeningHours = { weekly: {} };

function HoursCard({ site }: { site: SiteView }) {
  const { t } = useI18n();
  const save = useSettingsSaver(site);
  const initial = site.settings.business?.openingHours ?? emptyHours;
  const [hours, setHours] = useState<OpeningHours>(initial);
  const errors = schemaErrors(openingHoursSchema, hours, t.errors);
  return (
    <SettingsCard
      title={t.settings.hours}
      description={t.settings.hoursIntro}
      dirty={!deepEqual(hours, initial)}
      invalid={hasErrors(errors)}
      onSave={() => save({ business: { ...site.settings.business, openingHours: hours } })}
    >
      <OpeningHoursEditor value={hours} onChange={setHours} errors={errors} />
    </SettingsCard>
  );
}

function SeoCard({ site }: { site: SiteView }) {
  const { t } = useI18n();
  const save = useSettingsSaver(site);
  const pages = usePages(site.id);
  const collections = useCollections(site.id);
  const fields = useMemo(
    () => ({
      titleTemplate: f.text({
        label: t.settings.titleTemplate,
        maxLength: 120,
        help: t.settings.titleTemplateHelp,
      }),
      description: f.text({ label: t.settings.seoDescription, multiline: true, maxLength: 300 }),
      socialImage: f.image({ label: t.settings.socialImage }),
      favicon: f.image({ label: t.settings.favicon, help: t.settings.faviconHelp }),
    }),
    [t],
  );
  const initial = useMemo(
    () => ({
      ...site.settings.seo,
      ...(site.settings.favicon && { favicon: site.settings.favicon }),
    }),
    [site.settings.seo, site.settings.favicon],
  );
  const [value, setValue] = useState<Record<string, unknown>>(initial);
  const errors = { ...validateValues(fields, value, t.errors) };
  const template = value.titleTemplate;
  if (typeof template === "string" && template && !template.includes("%s"))
    errors.titleTemplate = t.errors.titleTemplate;
  const { favicon, ...seo } = value;
  const parsed = siteSettingsSchema.shape.seo.safeParse(seo);
  return (
    <SettingsCard
      title={t.settings.seo}
      description={t.settings.seoIntro}
      dirty={!deepEqual(value, initial)}
      invalid={hasErrors(errors) || !parsed.success}
      onSave={() =>
        save({
          seo: Object.keys(seo).length > 0 ? (seo as SiteView["settings"]["seo"]) : null,
          favicon: favicon ? (favicon as SiteView["settings"]["favicon"]) : null,
        })
      }
    >
      <FieldsEditor
        siteId={site.id}
        pages={pages.data ?? []}
        collections={collections.data ?? []}
        fields={fields}
        value={value}
        onChange={setValue}
        errors={errors}
      />
    </SettingsCard>
  );
}

function ChromeCard({ site, which }: { site: SiteView; which: "header" | "footer" }) {
  const { t, schemaText } = useI18n();
  const save = useSettingsSaver(site);
  const pages = usePages(site.id);
  const collections = useCollections(site.id);
  const type = sectionTypes[which];
  const section = site.settings[which];
  const [variant, setVariant] = useState(section?.variant ?? type.variants[0].id);
  const variantId = useFieldId();
  return (
    <Card>
      <h2 className="text-base font-semibold">
        {which === "header" ? t.editor.header : t.editor.footer}
      </h2>
      <p className="mt-0.5 mb-4 text-sm text-ink-soft">{t.editor.chromeNote}</p>
      <FieldShell id={variantId} label={t.editor.layout} className="mb-5">
        <Select
          id={variantId}
          value={variant}
          onChange={(e) => setVariant(e.target.value)}
          className="w-60"
        >
          {type.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {schemaText(v.label)}
            </option>
          ))}
        </Select>
      </FieldShell>
      <FieldsSaveForm
        siteId={site.id}
        pages={pages.data ?? []}
        collections={collections.data ?? []}
        fields={type.fields}
        initial={section?.props ?? {}}
        forceDirty={variant !== (section?.variant ?? type.variants[0].id)}
        onSave={async (props) => {
          const next: Section = {
            id: section?.id ?? `${which}-${crypto.randomUUID().slice(0, 8)}`,
            type: which,
            variant,
            props,
          };
          await save({ [which]: next });
        }}
      />
    </Card>
  );
}

const redirectsSchema = redirectSchema.array();

function RedirectsCard({ site }: { site: SiteView }) {
  const { t } = useI18n();
  const save = useSettingsSaver(site);
  const pages = usePages(site.id);
  const initial = site.settings.redirects ?? [];
  const [rows, setRows] = useState<Redirect[]>(initial);
  const errors = schemaErrors(redirectsSchema, rows, t.errors);
  const pagePaths = new Set((pages.data ?? []).map((p) => p.path));
  return (
    <SettingsCard
      title={t.settings.redirects}
      description={t.settings.redirectsIntro}
      dirty={!deepEqual(rows, initial)}
      invalid={hasErrors(errors)}
      onSave={() => save({ redirects: rows.length > 0 ? rows : null })}
    >
      {rows.length > 0 && (
        <div className="grid grid-cols-[1fr_1fr_auto_auto] items-center gap-2 text-xs font-medium text-ink-soft">
          <span>{t.settings.from}</span>
          <span>{t.settings.to}</span>
          <span>{t.settings.permanent}</span>
          <span />
        </div>
      )}
      {rows.map((row, index) => {
        const toPage = pagePaths.has(row.to);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: redirects have no id and keep their order
          <div key={index} className="grid grid-cols-[1fr_1fr_auto_auto] items-start gap-2">
            <div>
              <Input
                aria-label={t.settings.from}
                value={row.from}
                placeholder="/gammel-side"
                className="font-mono"
                aria-invalid={errors[`${index}.from`] ? true : undefined}
                onChange={(e) =>
                  setRows(rows.map((r, i) => (i === index ? { ...r, from: e.target.value } : r)))
                }
              />
              {errors[`${index}.from`] && (
                <p className="mt-1 text-xs text-danger">{t.settings.fromRule}</p>
              )}
            </div>
            <div className="space-y-1">
              <Select
                aria-label={t.settings.toKind}
                value={toPage ? row.to : ""}
                onChange={(e) =>
                  setRows(rows.map((r, i) => (i === index ? { ...r, to: e.target.value } : r)))
                }
              >
                <option value="">{t.settings.toUrl}</option>
                {(pages.data ?? []).map((p) => (
                  <option key={p.id} value={p.path}>
                    {p.title} ({p.path})
                  </option>
                ))}
              </Select>
              {!toPage && (
                <Input
                  aria-label={t.settings.to}
                  value={row.to}
                  placeholder="https://"
                  aria-invalid={errors[`${index}.to`] ? true : undefined}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, i) => (i === index ? { ...r, to: e.target.value.trim() } : r)),
                    )
                  }
                />
              )}
              {errors[`${index}.to`] && <p className="text-xs text-danger">{t.errors.href}</p>}
            </div>
            <Checkbox
              label={<span className="sr-only">{t.settings.permanent}</span>}
              checked={row.permanent !== false}
              className="h-10 justify-center"
              onChange={(e) =>
                setRows(
                  rows.map((r, i) => {
                    if (i !== index) return r;
                    const { permanent: _p, ...rest } = r;
                    return e.target.checked ? rest : { ...rest, permanent: false };
                  }),
                )
              }
            />
            <IconButton
              label={t.common.remove}
              className="mt-1"
              onClick={() => setRows(rows.filter((_, i) => i !== index))}
            >
              <Icon name="trash" />
            </IconButton>
          </div>
        );
      })}
      <Button
        size="sm"
        icon={<Icon name="plus" />}
        onClick={() => setRows([...rows, { from: "", to: "/" }])}
      >
        {t.settings.addRedirect}
      </Button>
    </SettingsCard>
  );
}

const filesSchema = siteFileSchema.array().max(MAX_SITE_FILES);

function FilesCard({ site }: { site: SiteView }) {
  const { t } = useI18n();
  const save = useSettingsSaver(site);
  const library = useMediaLibrary(site.id);
  const initial = site.settings.files ?? [];
  const [rows, setRows] = useState<SiteFile[]>(initial);
  const [picking, setPicking] = useState<number | null>(null);
  const errors = schemaErrors(filesSchema, rows, t.errors);
  const nameOf = (mediaId: string) =>
    library.data?.find((media) => media.id === mediaId)?.filename ?? mediaId;
  return (
    <SettingsCard
      title={t.settings.files}
      description={t.settings.filesIntro}
      dirty={!deepEqual(rows, initial)}
      invalid={hasErrors(errors)}
      onSave={() => save({ files: rows.length > 0 ? rows : null })}
    >
      {rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: files have no id and keep their order
        <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
          <div>
            <Input
              aria-label={t.settings.filePath}
              value={row.path}
              placeholder="/.well-known/security.txt"
              className="font-mono"
              aria-invalid={errors[`${index}.path`] ? true : undefined}
              onChange={(e) =>
                setRows(
                  rows.map((r, i) => (i === index ? { ...r, path: e.target.value.trim() } : r)),
                )
              }
            />
            {errors[`${index}.path`] && (
              <p className="mt-1 text-xs text-danger">{t.settings.filePathRule}</p>
            )}
          </div>
          <Button
            size="sm"
            icon={<Icon name="file" />}
            className="h-10 justify-start truncate"
            onClick={() => setPicking(index)}
          >
            {row.mediaId ? nameOf(row.mediaId) : t.media.chooseFile}
          </Button>
          <IconButton
            label={t.common.remove}
            className="mt-1"
            onClick={() => setRows(rows.filter((_, i) => i !== index))}
          >
            <Icon name="trash" />
          </IconButton>
        </div>
      ))}
      <Button
        size="sm"
        icon={<Icon name="plus" />}
        disabled={rows.length >= MAX_SITE_FILES}
        onClick={() => setRows([...rows, { path: "", mediaId: "" }])}
      >
        {t.settings.addFile}
      </Button>
      <MediaPicker
        siteId={site.id}
        open={picking !== null}
        onClose={() => setPicking(null)}
        kind="any"
        onPick={(media) =>
          setRows(rows.map((r, i) => (i === picking ? { ...r, mediaId: media.id } : r)))
        }
      />
    </SettingsCard>
  );
}

export function SettingsScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const site = useSite(siteId);
  if (!site.data) return <Spinner label={t.common.loading} className="m-6" />;
  const key = site.data.id;
  return (
    <SiteScreen>
      <PageHeader title={t.settings.title} description={t.settings.intro} />
      <div className="space-y-6">
        <GeneralCard key={`general-${key}`} site={site.data} />
        <BusinessCard key={`business-${key}`} site={site.data} />
        <HoursCard key={`hours-${key}`} site={site.data} />
        <SeoCard key={`seo-${key}`} site={site.data} />
        <ChromeCard key={`header-${key}`} site={site.data} which="header" />
        <ChromeCard key={`footer-${key}`} site={site.data} which="footer" />
        <RedirectsCard key={`redirects-${key}`} site={site.data} />
        <FilesCard key={`files-${key}`} site={site.data} />
      </div>
    </SiteScreen>
  );
}
