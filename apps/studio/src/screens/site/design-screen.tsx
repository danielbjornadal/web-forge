import {
  type ColourToken,
  colourTokenNames,
  fontFamilies,
  type ThemeTokens,
  themeTokensSchema,
} from "@forge/schema";
import { templateSummaries } from "@forge/sections";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { api } from "../../api/endpoints";
import type { SiteView } from "../../api/types";
import { themeContrast } from "../../editor/contrast";
import { ColourInput } from "../../editor/fields/simple-widgets";
import { SettingsConflict, saveSettings } from "../../editor/settings-save";
import { deepEqual } from "../../editor/values";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import { FieldShell, Select, useFieldId } from "../../ui/field";
import { Badge, Card, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { useSetSite, useSite } from "./data";
import { SiteScreen } from "./site-layout";

const radii: ThemeTokens["radius"][] = ["none", "small", "medium", "large", "full"];
const spacings: ThemeTokens["spacing"][] = ["compact", "normal", "relaxed"];

function useSave(site: SiteView) {
  const { t } = useI18n();
  const toast = useToast();
  const setSite = useSetSite();
  return async (patch: Parameters<typeof saveSettings>[2]) => {
    try {
      setSite(await saveSettings(api, site, patch));
      toast.show({ tone: "success", message: t.common.saved });
    } catch (error) {
      if (error instanceof SettingsConflict) {
        setSite(error.site);
        toast.show({ message: t.settings.conflict, duration: 9000 });
      } else toast.show({ tone: "error", message: t.editor.saveFailed });
    }
  };
}

/** Warnings for theme colour pairs whose contrast is below WCAG AA. */
export function ContrastWarnings({ colours }: { colours: ThemeTokens["colours"] }) {
  const { t, locale } = useI18n();
  const failing = themeContrast(colours).filter((result) => !result.passes);
  if (failing.length === 0)
    return (
      <p className="flex items-center gap-1.5 text-sm text-ok">
        <Icon name="check" />
        {t.design.contrastOk}
      </p>
    );
  const ratio = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return (
    <Notice tone="warn">
      <p className="font-medium">{t.design.contrastWarning}</p>
      <ul className="mt-1 list-disc pl-5">
        {failing.map((result) => (
          <li key={result.id}>
            {t.design.pairs[result.id as keyof typeof t.design.pairs]} ({ratio.format(result.ratio)}
            :1)
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function ThemeCard({ site }: { site: SiteView }) {
  const { t } = useI18n();
  const save = useSave(site);
  const initial = site.settings.theme;
  const [theme, setTheme] = useState<ThemeTokens>(initial);
  const [saving, setSaving] = useState(false);
  const headingId = useFieldId();
  const bodyId = useFieldId();
  const radiusId = useFieldId();
  const spacingId = useFieldId();
  const valid = themeTokensSchema.safeParse(theme).success;
  const setColour = (token: ColourToken, value: string) =>
    setTheme((current) => ({ ...current, colours: { ...current.colours, [token]: value } }));
  return (
    <Card>
      <form
        className="space-y-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          await save({ theme });
          setSaving(false);
        }}
      >
        <div>
          <h2 className="text-base font-semibold">{t.design.theme}</h2>
          <p className="mt-0.5 text-sm text-ink-soft">{t.design.themeIntro}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {colourTokenNames.map((token) => (
            <ColourRow
              key={token}
              token={token}
              value={theme.colours[token]}
              onChange={(v) => setColour(token, v)}
            />
          ))}
        </div>
        <ContrastWarnings colours={theme.colours} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldShell id={headingId} label={t.design.headingFont}>
            <Select
              id={headingId}
              value={theme.fonts.heading}
              onChange={(e) =>
                setTheme({
                  ...theme,
                  fonts: {
                    ...theme.fonts,
                    heading: e.target.value as ThemeTokens["fonts"]["heading"],
                  },
                })
              }
            >
              {Object.keys(fontFamilies).map((font) => (
                <option key={font} value={font}>
                  {font}
                </option>
              ))}
            </Select>
          </FieldShell>
          <FieldShell id={bodyId} label={t.design.bodyFont}>
            <Select
              id={bodyId}
              value={theme.fonts.body}
              onChange={(e) =>
                setTheme({
                  ...theme,
                  fonts: { ...theme.fonts, body: e.target.value as ThemeTokens["fonts"]["body"] },
                })
              }
            >
              {Object.keys(fontFamilies).map((font) => (
                <option key={font} value={font}>
                  {font}
                </option>
              ))}
            </Select>
          </FieldShell>
          <FieldShell id={radiusId} label={t.design.radius}>
            <Select
              id={radiusId}
              value={theme.radius}
              onChange={(e) =>
                setTheme({ ...theme, radius: e.target.value as ThemeTokens["radius"] })
              }
            >
              {radii.map((r) => (
                <option key={r} value={r}>
                  {t.design.radii[r]}
                </option>
              ))}
            </Select>
          </FieldShell>
          <FieldShell id={spacingId} label={t.design.spacing}>
            <Select
              id={spacingId}
              value={theme.spacing}
              onChange={(e) =>
                setTheme({ ...theme, spacing: e.target.value as ThemeTokens["spacing"] })
              }
            >
              {spacings.map((s) => (
                <option key={s} value={s}>
                  {t.design.spacings[s]}
                </option>
              ))}
            </Select>
          </FieldShell>
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
          {!valid && <span className="text-sm text-danger">{t.editor.fixToSave}</span>}
          <Button onClick={() => setTheme(initial)} disabled={deepEqual(theme, initial)}>
            {t.common.reset}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!valid || saving || deepEqual(theme, initial)}
          >
            {saving ? t.common.saving : t.common.save}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ColourRow({
  token,
  value,
  onChange,
}: {
  token: ColourToken;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const id = useFieldId();
  const valid = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
  return (
    <FieldShell id={id} label={t.design.colours[token]} error={valid ? undefined : t.errors.colour}>
      <ColourInput id={id} value={value} onChange={onChange} label={t.design.colours[token]} />
    </FieldShell>
  );
}

function TemplateCard({ site }: { site: SiteView }) {
  const { t, lang } = useI18n();
  const save = useSave(site);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const link = useQuery({
    queryKey: ["preview-link", site.id],
    queryFn: () => api.createPreviewLink(site.id, 3600),
    staleTime: 50 * 60 * 1000,
  });
  const current = site.settings.templateId;
  const choose = async (id: string) => {
    setSwitching(true);
    await save({ templateId: id });
    setSwitching(false);
    setPreviewing(null);
  };
  const preview = templateSummaries.find((tpl) => tpl.id === previewing);
  return (
    <Card>
      <h2 className="text-base font-semibold">{t.design.template}</h2>
      <p className="mt-0.5 mb-4 text-sm text-ink-soft">{t.design.templateIntro}</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {templateSummaries.map((template) => (
          <li
            key={template.id}
            className={cx(
              "flex flex-col gap-2 rounded-xl border p-4",
              template.id === current ? "border-brand bg-brand-soft/50" : "border-line",
            )}
          >
            <div className="flex items-center gap-2">
              <span className="font-medium">{template.name}</span>
              {template.id === current && <Badge tone="brand">{t.design.inUse}</Badge>}
            </div>
            <p className="text-sm text-ink-soft">
              {lang === "nb"
                ? (t.design.templateDescriptions[template.id as "classic" | "modern"] ??
                  template.description)
                : template.description}
            </p>
            <div className="mt-auto flex gap-2 pt-2">
              <Button size="sm" onClick={() => setPreviewing(template.id)} disabled={!link.data}>
                {t.design.preview}
              </Button>
              {template.id !== current && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={switching}
                  onClick={() => choose(template.id)}
                >
                  {t.design.use}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Dialog
        open={Boolean(preview)}
        onClose={() => setPreviewing(null)}
        title={t.design.previewOf(preview?.name ?? "")}
        size="xl"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setPreviewing(null)}>{t.common.close}</Button>
            {preview && preview.id !== current && (
              <Button variant="primary" disabled={switching} onClick={() => choose(preview.id)}>
                {t.design.use}
              </Button>
            )}
          </>
        }
      >
        {link.data && preview ? (
          <iframe
            title={t.design.previewOf(preview.name)}
            src={`${link.data.url}?template=${encodeURIComponent(preview.id)}`}
            className="h-[70vh] w-full rounded-lg border border-line"
          />
        ) : (
          <Spinner label={t.common.loading} />
        )}
      </Dialog>
    </Card>
  );
}

export function DesignScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const site = useSite(siteId);
  if (!site.data) return <Spinner label={t.common.loading} className="m-6" />;
  return (
    <SiteScreen>
      <PageHeader title={t.design.title} description={t.design.intro} />
      <div className="space-y-6">
        <TemplateCard site={site.data} />
        <ThemeCard key={site.data.id} site={site.data} />
      </div>
    </SiteScreen>
  );
}
