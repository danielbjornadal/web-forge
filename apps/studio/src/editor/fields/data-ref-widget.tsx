import type { DataPath, DataRef } from "@forge/schema";
import { useI18n } from "../../i18n";
import { useDataSource, useDataSources } from "../../screens/site/data-sources-data";
import { describedBy, Select, useFieldId } from "../../ui/field";
import { isRecord } from "../values";
import { useFieldForm } from "./context";
import type { WidgetProps } from "./fields-form";

/** A value a figure can show: a scalar, or a list for counting. */
const pickable = (field: DataPath) => field.type !== "object";

function optionText(field: DataPath, wholeValue: string): string {
  const name = field.path === "" ? wholeValue : field.path;
  const example = field.type === "array" ? `[${field.example}]` : String(field.example);
  return `${name}: ${example}`;
}

/** A value of one of the site's data sources: the source, then a value of its current answer. */
export function DataRefWidget({ def, value, onChange, label, help, error }: WidgetProps) {
  const { t } = useI18n();
  const { siteId } = useFieldForm();
  const sourceId = useFieldId();
  const pathId = useFieldId();
  const ref = isRecord(value) ? (value as Partial<DataRef>) : undefined;
  const slug = typeof ref?.source === "string" ? ref.source : "";
  const path = typeof ref?.path === "string" ? ref.path : "";
  const sources = useDataSources(siteId);
  const detail = useDataSource(siteId, slug);
  const fields = (detail.data?.fields ?? []).filter(pickable);
  const list = sources.data ?? [];

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">
        {label}
        {def.required && (
          <span aria-hidden="true" className="ml-0.5 text-danger">
            *
          </span>
        )}
      </legend>
      {sources.isSuccess && list.length === 0 && !slug ? (
        <p className="text-xs text-ink-soft">{t.fields.noDataSources}</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2">
          <div>
            <label htmlFor={sourceId} className="sr-only">
              {t.fields.dataSource}
            </label>
            <Select
              id={sourceId}
              value={slug}
              onChange={(e) => {
                const next = e.target.value;
                onChange(next === "" ? undefined : { source: next, path: "" });
              }}
              {...describedBy(sourceId, error, help)}
            >
              <option value="">{t.fields.choose}</option>
              {slug !== "" && !list.some((s) => s.slug === slug) && (
                <option value={slug}>{slug}</option>
              )}
              {list.map((source) => (
                <option key={source.slug} value={source.slug}>
                  {source.name}
                </option>
              ))}
            </Select>
          </div>
          {slug !== "" && (
            <div>
              <label htmlFor={pathId} className="sr-only">
                {t.fields.dataValue}
              </label>
              <Select
                id={pathId}
                value={path}
                onChange={(e) => onChange({ source: slug, path: e.target.value })}
                {...describedBy(sourceId, error, help)}
              >
                {!fields.some((field) => field.path === path) && (
                  <option value={path}>
                    {path === "" ? t.fields.choose : t.fields.missingValue(path)}
                  </option>
                )}
                {fields.map((field) => (
                  <option key={field.path} value={field.path}>
                    {optionText(field, t.fields.wholeValue)}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      )}
      {error ? (
        <p id={`${sourceId}-error`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : help ? (
        <p id={`${sourceId}-help`} className="truncate text-xs text-ink-soft" title={help}>
          {help}
        </p>
      ) : null}
    </fieldset>
  );
}
