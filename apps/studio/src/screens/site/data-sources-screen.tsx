import { MAX_REFRESH_SECONDS } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { api } from "../../api/endpoints";
import type { DataSourceDetail, DataSourceView } from "../../api/types";
import { useI18n } from "../../i18n";
import { formatDateTime } from "../../i18n/format";
import { Button, IconButton } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { describedBy, FieldShell, Input, useFieldId } from "../../ui/field";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import {
  type DataSourceProblem,
  problemOf,
  saveProblem,
  slugFor,
  useDataSource,
  useDataSources,
} from "./data-sources-data";
import { useModule } from "./plan-data";
import { SiteScreen } from "./site-layout";

const MAX_MINUTES = MAX_REFRESH_SECONDS / 60;
/** Problems that concern the address, shown under it; the others above the form. */
const addressProblems = new Set<DataSourceProblem>([
  "address",
  "status",
  "timeout",
  "too_large",
  "not_json",
  "unreachable",
]);

function ValuesPanel({ siteId, slug }: { siteId: string; slug: string }) {
  const { t } = useI18n();
  const detail = useDataSource(siteId, slug);
  if (detail.isPending) return <Spinner label={t.common.loading} />;
  if (detail.isError) return <Notice tone="danger">{t.common.loadFailed}</Notice>;
  const fields = detail.data.fields.filter((field) => field.type !== "object");
  return (
    <div className="space-y-3">
      {fields.length === 0 ? (
        <p className="text-sm text-ink-soft">{t.dataSources.noValues}</p>
      ) : (
        <>
          <p className="text-xs text-ink-soft">{t.dataSources.valuesIntro}</p>
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-ink-soft">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">{t.dataSources.columns.path}</th>
                  <th className="py-1.5 font-medium">{t.dataSources.columns.example}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {fields.map((field) => (
                  <tr key={field.path} className="align-top">
                    <td className="py-1.5 pr-3">
                      <code className="break-all text-xs">{field.path || "–"}</code>
                    </td>
                    <td className="break-all py-1.5 text-xs">
                      {field.type === "array" ? `[${field.example}]` : String(field.example)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <details>
        <summary className="cursor-pointer text-xs font-medium">{t.dataSources.rawAnswer}</summary>
        <pre className="mt-2 max-h-80 overflow-auto rounded-md bg-canvas p-3 text-xs">
          {JSON.stringify(detail.data.value, null, 2)}
        </pre>
      </details>
    </div>
  );
}

function DataSourceCard({
  source,
  canChange,
  onEdit,
  onRemove,
}: {
  source: DataSourceView;
  canChange: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t, locale } = useI18n();
  const { siteId = "" } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [fetching, setFetching] = useState(false);
  const fetchNow = async () => {
    setFetching(true);
    try {
      const detail: DataSourceDetail = await api.refreshDataSource(siteId, source.slug);
      queryClient.setQueryData(["dataSource", siteId, source.slug], detail);
      setOpen(true);
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setFetching(false);
      await queryClient.invalidateQueries({ queryKey: ["dataSources", siteId] });
    }
  };
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {source.name}
            <code className="text-xs font-normal text-ink-soft">{source.slug}</code>
            {source.error ? (
              <Badge tone="danger">{t.dataSources.failed}</Badge>
            ) : source.fetchedAt ? (
              <Badge tone="ok">
                {t.dataSources.fetched(formatDateTime(source.fetchedAt, locale))}
              </Badge>
            ) : (
              <Badge>{t.dataSources.notFetched}</Badge>
            )}
          </p>
          <p className="break-all text-xs text-ink-soft">{source.url}</p>
          <p className="text-xs text-ink-soft">{t.dataSources.every(source.refreshSeconds)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canChange && (
            <Button size="sm" disabled={fetching} onClick={fetchNow}>
              {t.dataSources.fetchNow}
            </Button>
          )}
          <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? t.dataSources.hideValues : t.dataSources.showValues}
          </Button>
          {canChange && (
            <Button size="sm" onClick={onEdit}>
              {t.dataSources.editButton}
            </Button>
          )}
          <IconButton label={t.dataSources.remove(source.name)} onClick={onRemove}>
            <Icon name="trash" />
          </IconButton>
        </div>
      </div>
      {source.error && (
        <Notice tone="danger">
          {t.dataSources.problems[problemOf(source.error.code, source.error.reason)]}
        </Notice>
      )}
      {open && <ValuesPanel siteId={siteId} slug={source.slug} />}
    </Card>
  );
}

function DataSourceDialog({
  siteId,
  editing,
  taken,
  open,
  onClose,
}: {
  siteId: string;
  /** The source being changed; null for a new one. */
  editing: DataSourceView | null;
  taken: readonly string[];
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const nameId = useFieldId();
  const urlId = useFieldId();
  const minutesId = useFieldId();
  const [name, setName] = useState(editing?.name ?? "");
  const [url, setUrl] = useState(editing?.url ?? "");
  const [minutes, setMinutes] = useState(
    String(editing ? Math.max(1, Math.round(editing.refreshSeconds / 60)) : 5),
  );
  const [problem, setProblem] = useState<DataSourceProblem>();
  const [saving, setSaving] = useState(false);
  const minutesValue = Number(minutes);
  const valid =
    name.trim() !== "" &&
    url.trim() !== "" &&
    Number.isInteger(minutesValue) &&
    minutesValue >= 1 &&
    minutesValue <= MAX_MINUTES;

  const save = async () => {
    setProblem(undefined);
    setSaving(true);
    try {
      const slug = editing?.slug ?? slugFor(name, taken);
      const saved = await api.saveDataSource(siteId, slug, {
        name: name.trim(),
        url: url.trim(),
        refreshSeconds: minutesValue * 60,
        ...(editing && { revision: editing.revision }),
      });
      queryClient.setQueryData(["dataSource", siteId, slug], saved);
      await queryClient.invalidateQueries({ queryKey: ["dataSources", siteId] });
      await queryClient.invalidateQueries({ queryKey: ["draft", siteId] });
      toast.show({ tone: "success", message: t.dataSources.saved });
      onClose();
    } catch (error) {
      setProblem(saveProblem(error));
    } finally {
      setSaving(false);
    }
  };
  const addressError =
    problem && addressProblems.has(problem) ? t.dataSources.problems[problem] : undefined;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? t.dataSources.edit(editing.name) : t.dataSources.add}
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button
            variant="primary"
            type="submit"
            form={`${nameId}-form`}
            disabled={!valid || saving}
          >
            {saving ? t.common.saving : t.common.save}
          </Button>
        </>
      }
    >
      <form
        id={`${nameId}-form`}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void save();
        }}
      >
        {problem && !addressProblems.has(problem) && (
          <Notice tone="danger">{t.dataSources.problems[problem]}</Notice>
        )}
        <FieldShell id={nameId} label={t.dataSources.name} required>
          <Input
            id={nameId}
            value={name}
            maxLength={80}
            placeholder={t.dataSources.namePlaceholder}
            onChange={(e) => setName(e.target.value)}
          />
        </FieldShell>
        <FieldShell id={urlId} label={t.dataSources.url} error={addressError} required>
          <Input
            id={urlId}
            type="url"
            value={url}
            maxLength={2000}
            placeholder="https://"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setUrl(e.target.value)}
            {...describedBy(urlId, addressError, undefined)}
          />
        </FieldShell>
        <FieldShell id={minutesId} label={t.dataSources.refresh} required>
          <div className="flex items-center gap-2">
            <Input
              id={minutesId}
              type="number"
              min={1}
              max={MAX_MINUTES}
              step={1}
              value={minutes}
              className="w-28"
              onChange={(e) => setMinutes(e.target.value)}
            />
            <span className="text-sm text-ink-soft">{t.dataSources.minutes}</span>
          </div>
        </FieldShell>
      </form>
    </Dialog>
  );
}

export function DataSourcesScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canChange = useModule(siteId, "dataSources") === "on";
  const sources = useDataSources(siteId);
  const [dialog, setDialog] = useState<{ editing: DataSourceView | null; key: number } | null>(
    null,
  );
  const [removing, setRemoving] = useState<DataSourceView | null>(null);
  const list = sources.data ?? [];

  const remove = async () => {
    if (!removing) return;
    try {
      await api.deleteDataSource(siteId, removing.slug);
      toast.show({ tone: "success", message: t.dataSources.removed });
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setRemoving(null);
      await queryClient.invalidateQueries({ queryKey: ["dataSources", siteId] });
      await queryClient.invalidateQueries({ queryKey: ["draft", siteId] });
    }
  };

  return (
    <SiteScreen>
      <PageHeader
        title={t.dataSources.title}
        description={t.dataSources.intro}
        actions={
          canChange && (
            <Button
              variant="primary"
              icon={<Icon name="plus" />}
              onClick={() => setDialog({ editing: null, key: Date.now() })}
            >
              {t.dataSources.add}
            </Button>
          )
        }
      />
      {sources.isPending ? (
        <Spinner label={t.common.loading} />
      ) : sources.isError ? (
        <Notice tone="danger">{t.common.loadFailed}</Notice>
      ) : list.length === 0 ? (
        <EmptyState>{t.dataSources.none}</EmptyState>
      ) : (
        <div className="space-y-4">
          {list.map((source) => (
            <DataSourceCard
              key={source.slug}
              source={source}
              canChange={canChange}
              onEdit={() => setDialog({ editing: source, key: Date.now() })}
              onRemove={() => setRemoving(source)}
            />
          ))}
        </div>
      )}
      {dialog && (
        <DataSourceDialog
          key={dialog.key}
          siteId={siteId}
          editing={dialog.editing}
          taken={list.map((source) => source.slug)}
          open
          onClose={() => setDialog(null)}
        />
      )}
      <Dialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={t.dataSources.remove(removing?.name ?? "")}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setRemoving(null)}>{t.common.cancel}</Button>
            <Button variant="danger" onClick={remove}>
              {t.common.remove}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.dataSources.removeText}</p>
      </Dialog>
    </SiteScreen>
  );
}
