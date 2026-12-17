import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { api } from "../../api/endpoints";
import type { DomainRecord, DomainStatus, DomainView } from "../../api/types";
import { useMe } from "../../auth/session";
import { useI18n } from "../../i18n";
import { formatDateTime } from "../../i18n/format";
import { Button, IconButton } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { describedBy, FieldShell, Input, useFieldId } from "../../ui/field";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { useLiveSiteUrl, useSite } from "./data";
import { addDomainError, failureKey, useDomains } from "./domains-data";
import { SiteScreen } from "./site-layout";

const statusTone: Record<DomainStatus, "ok" | "warn" | "danger"> = {
  pending: "warn",
  active: "ok",
  failed: "danger",
};

function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      label={copied ? t.common.copied : label}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      }}
    >
      <Icon name={copied ? "check" : "copy"} />
    </IconButton>
  );
}

function RecordsTable({ records }: { records: DomainRecord[] }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{t.domains.records}</h3>
      <p className="text-xs text-ink-soft">{t.domains.recordsIntro}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-ink-soft">
            <tr>
              <th className="py-1.5 pr-3 font-medium">{t.domains.columns.type}</th>
              <th className="py-1.5 pr-3 font-medium">{t.domains.columns.name}</th>
              <th className="py-1.5 pr-3 font-medium">{t.domains.columns.value}</th>
              <th className="py-1.5 font-medium">{t.domains.columns.purpose}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {records.map((record) => (
              <tr key={`${record.type}:${record.name}:${record.value}`} className="align-top">
                <td className="py-2 pr-3 font-mono text-xs">{record.type}</td>
                <td className="py-2 pr-3">
                  <span className="flex items-center gap-1">
                    <code className="break-all text-xs">{record.name}</code>
                    <CopyButton text={record.name} label={t.domains.copyName(record.name)} />
                  </span>
                </td>
                <td className="py-2 pr-3">
                  <span className="flex items-center gap-1">
                    <code className="break-all text-xs">{record.value}</code>
                    <CopyButton text={record.value} label={t.domains.copyValue(record.name)} />
                  </span>
                </td>
                <td className="py-2 text-xs text-ink-soft">{t.domains.purposes[record.purpose]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DomainCard({
  domain,
  canManage,
  canRemove,
  onChanged,
  onRemove,
}: {
  domain: DomainView;
  canManage: boolean;
  canRemove: boolean;
  onChanged: (action: () => Promise<unknown>) => Promise<void>;
  onRemove: () => void;
}) {
  const { t, locale } = useI18n();
  const { siteId = "" } = useParams();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await onChanged(action);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span className="break-all">{domain.hostname}</span>
            <Badge tone={statusTone[domain.status]}>{t.domains.statuses[domain.status]}</Badge>
            {domain.isPrimary && <Badge tone="brand">{t.domains.primary}</Badge>}
          </p>
          {domain.checkedAt && (
            <p className="text-xs text-ink-soft">
              {t.domains.checked(formatDateTime(domain.checkedAt, locale))}
            </p>
          )}
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {domain.status !== "active" && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => run(() => api.refreshDomain(siteId, domain.id))}
              >
                {t.domains.checkNow}
              </Button>
            )}
            {domain.status === "active" && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  run(() => api.setPrimaryDomain(siteId, domain.id, !domain.isPrimary))
                }
              >
                {domain.isPrimary ? t.domains.removePrimary : t.domains.makePrimary}
              </Button>
            )}
            {canRemove && (
              <IconButton label={t.domains.remove(domain.hostname)} onClick={onRemove}>
                <Icon name="trash" />
              </IconButton>
            )}
          </div>
        )}
      </div>
      {domain.status === "failed" && (
        <Notice tone="danger">{t.domains.failures[failureKey(domain.failureReason)]}</Notice>
      )}
      {domain.kind === "custom" && domain.status === "pending" && !domain.ownershipVerified && (
        <Notice tone="warn">{t.domains.ownershipMissing}</Notice>
      )}
      {domain.kind === "zone" && domain.status === "active" && (
        <p className="text-xs text-ink-soft">{t.domains.managed}</p>
      )}
      {domain.kind === "external" && domain.status === "active" && (
        <p className="text-xs text-ink-soft">{t.domains.external}</p>
      )}
      {domain.errors && domain.errors.length > 0 && (
        <div className="text-xs text-ink-soft">
          <p>{t.domains.cloudflareSays}</p>
          <ul className="list-disc pl-5">
            {domain.errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      {domain.status !== "active" && domain.records.length > 0 && (
        <RecordsTable records={domain.records} />
      )}
    </Card>
  );
}

function AddDomainForm({ siteId }: { siteId: string }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const id = useFieldId();
  const [hostname, setHostname] = useState("");
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const add = async () => {
    setError(undefined);
    setSending(true);
    try {
      await api.addDomain(siteId, hostname.trim());
      setHostname("");
      await queryClient.invalidateQueries({ queryKey: ["domains", siteId] });
    } catch (e) {
      setError(t.domains.addErrors[addDomainError(e)]);
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <FieldShell
        id={id}
        label={t.domains.hostname}
        help={t.domains.hostnameHelp}
        error={error}
        className="min-w-64 flex-1"
      >
        <Input
          id={id}
          value={hostname}
          placeholder="www.bakeri.no"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setHostname(e.target.value)}
          {...describedBy(id, error, t.domains.hostnameHelp)}
        />
      </FieldShell>
      <Button
        type="submit"
        variant="primary"
        icon={<Icon name="plus" />}
        disabled={sending || hostname.trim() === ""}
        className="mb-5"
      >
        {t.domains.add}
      </Button>
    </form>
  );
}

export function DomainsScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const site = useSite(siteId);
  const domains = useDomains(siteId);
  const canManage = site.data?.actions.includes("manage_members") === true;
  const isPlatformAdmin = useMe().data?.isPlatformAdmin === true;
  const [removing, setRemoving] = useState<DomainView | null>(null);
  const liveSiteUrl = useLiveSiteUrl();
  const address = site.data ? liveSiteUrl(site.data) : null;

  const change = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    }
    await queryClient.invalidateQueries({ queryKey: ["domains", siteId] });
  };
  const remove = async () => {
    if (!removing) return;
    try {
      await api.removeDomain(siteId, removing.id);
      toast.show({ tone: "success", message: t.domains.removed });
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setRemoving(null);
      await queryClient.invalidateQueries({ queryKey: ["domains", siteId] });
    }
  };
  const custom = domains.data?.domains.filter((d) => d.kind !== "preview") ?? [];

  return (
    <SiteScreen>
      <PageHeader title={t.domains.title} description={t.domains.intro} />
      <div className="space-y-6">
        {address && (
          <Card className="space-y-1">
            <h2 className="text-sm font-semibold">{t.domains.siteAddress}</h2>
            <a
              href={address}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 break-all text-sm text-brand hover:underline"
            >
              {address}
              <Icon name="external" className="size-3" />
            </a>
            <p className="text-xs text-ink-soft">{t.domains.siteAddressHelp}</p>
          </Card>
        )}
        {domains.isPending ? (
          <Spinner label={t.common.loading} />
        ) : domains.isError ? (
          <Notice tone="danger">{t.common.loadFailed}</Notice>
        ) : (
          <>
            {!domains.data.configured ? (
              <Notice>{t.domains.notConfigured}</Notice>
            ) : canManage ? (
              <Card className="space-y-4">
                <AddDomainForm siteId={siteId} />
                <div className="text-sm">
                  <h2 className="mb-1 font-semibold">{t.domains.guideTitle}</h2>
                  <ol className="list-decimal space-y-1 pl-5 text-ink-soft">
                    {t.domains.guide.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </div>
              </Card>
            ) : (
              <Notice>{t.domains.notAllowed}</Notice>
            )}
            {custom.length === 0 ? (
              <EmptyState>{t.domains.none}</EmptyState>
            ) : (
              <div className="space-y-4">
                {custom.some((d) => d.isPrimary) && (
                  <p className="text-xs text-ink-soft">{t.domains.primaryHelp}</p>
                )}
                {custom.map((domain) => (
                  <DomainCard
                    key={domain.id}
                    domain={domain}
                    canManage={canManage}
                    canRemove={canManage && (domain.kind !== "zone" || isPlatformAdmin)}
                    onChanged={change}
                    onRemove={() => setRemoving(domain)}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <Dialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={t.domains.remove(removing?.hostname ?? "")}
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
        <p className="text-sm">{t.domains.removeText}</p>
      </Dialog>
    </SiteScreen>
  );
}
