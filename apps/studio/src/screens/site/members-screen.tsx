import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { Member, SiteRole } from "../../api/types";
import { useI18n } from "../../i18n";
import { formatDateTime } from "../../i18n/format";
import { Button, IconButton } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Checkbox, FieldShell, Input, Select, useFieldId } from "../../ui/field";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { claimLinkDays, claimLinkInput, defaultClaimLinkDays } from "./claim-links-data";
import { useSite } from "./data";
import { planRefusal } from "./plan-data";
import { SiteScreen } from "./site-layout";

const roles: SiteRole[] = ["owner", "editor", "staff"];

/** `value` with `role` added or taken out, in the order of `roles`. */
function toggled(value: SiteRole[], role: SiteRole, on: boolean): SiteRole[] {
  return roles.filter((r) => (r === role ? on : value.includes(r)));
}

/** A checkbox per role; the last role left cannot be unticked. */
function RolePicker({
  value,
  onChange,
  name,
  withHelp,
}: {
  value: SiteRole[];
  onChange: (roles: SiteRole[]) => void;
  name?: string;
  withHelp?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className={withHelp ? "space-y-2" : "flex flex-wrap gap-x-4 gap-y-1"}>
      {roles.map((role) => {
        const checked = value.includes(role);
        return (
          <div key={role}>
            <Checkbox
              label={t.members.roles[role]}
              aria-label={name ? t.members.roleOf(t.members.roles[role], name) : undefined}
              checked={checked}
              disabled={checked && value.length === 1}
              onChange={(e) => onChange(toggled(value, role, e.target.checked))}
            />
            {withHelp && <p className="ml-6 text-xs text-ink-soft">{t.members.roleHelp[role]}</p>}
          </div>
        );
      })}
    </div>
  );
}

function InviteDialog({
  siteId,
  open,
  onClose,
}: {
  siteId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const emailId = useFieldId();
  const [email, setEmail] = useState("");
  const [chosen, setChosen] = useState<SiteRole[]>(["editor"]);
  const [result, setResult] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const close = () => {
    setEmail("");
    setResult(null);
    setError(undefined);
    setCopied(false);
    onClose();
  };
  const send = async () => {
    setError(undefined);
    try {
      setResult(await api.invite(siteId, email.trim(), chosen));
      await queryClient.invalidateQueries({ queryKey: ["members", siteId] });
    } catch (e) {
      setError(
        planRefusal(e, t) ??
          (isApiError(e, "validation_failed") ? t.errors.email : t.common.somethingWrong),
      );
    }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t.members.invite}
      size="sm"
      closeLabel={t.common.close}
      footer={
        result ? (
          <Button variant="primary" onClick={close}>
            {t.common.done}
          </Button>
        ) : (
          <>
            <Button onClick={close}>{t.common.cancel}</Button>
            <Button variant="primary" disabled={!email.includes("@")} onClick={send}>
              {t.members.createInvite}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <p className="text-sm">
            {t.members.inviteReady(formatDateTime(result.expiresAt, locale))}
          </p>
          <div className="flex gap-2">
            <Input
              readOnly
              value={result.url}
              aria-label={t.members.inviteLink}
              onFocus={(e) => e.target.select()}
            />
            <Button
              onClick={async () => {
                await navigator.clipboard.writeText(result.url);
                setCopied(true);
              }}
            >
              {copied ? t.common.copied : t.common.copy}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {error && <Notice tone="danger">{error}</Notice>}
          <FieldShell id={emailId} label={t.members.email} required>
            <Input
              id={emailId}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FieldShell>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t.members.rolesLabel}</legend>
            <RolePicker value={chosen} onChange={setChosen} withHelp />
          </fieldset>
        </form>
      )}
    </Dialog>
  );
}

function ClaimLinkDialog({
  siteId,
  open,
  onClose,
}: {
  siteId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const emailId = useFieldId();
  const daysId = useFieldId();
  const [email, setEmail] = useState("");
  const [days, setDays] = useState<number>(defaultClaimLinkDays);
  const [result, setResult] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setEmail("");
    setDays(defaultClaimLinkDays);
    setResult(null);
    setError(undefined);
    setCopied(false);
    onClose();
  };
  // A second request would revoke the link the first one created.
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setResult(await api.createClaimLink(siteId, claimLinkInput(email, days)));
      await queryClient.invalidateQueries({ queryKey: ["claim-links", siteId] });
    } catch (e) {
      setError(
        planRefusal(e, t) ??
          (isApiError(e, "validation_failed") ? t.errors.email : t.common.somethingWrong),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t.members.claim.create}
      size="sm"
      closeLabel={t.common.close}
      footer={
        result ? (
          <Button variant="primary" onClick={close}>
            {t.common.done}
          </Button>
        ) : (
          <>
            <Button onClick={close}>{t.common.cancel}</Button>
            <Button variant="primary" disabled={busy} onClick={create}>
              {t.members.claim.create}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <p className="text-sm">
            {t.members.claim.ready(formatDateTime(result.expiresAt, locale))}
          </p>
          <div className="flex gap-2">
            <Input
              readOnly
              value={result.url}
              aria-label={t.members.claim.link}
              onFocus={(e) => e.target.select()}
            />
            <Button
              onClick={async () => {
                await navigator.clipboard.writeText(result.url);
                setCopied(true);
              }}
            >
              {copied ? t.common.copied : t.common.copy}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          {error && <Notice tone="danger">{error}</Notice>}
          <FieldShell id={emailId} label={t.members.claim.email} help={t.members.claim.emailHelp}>
            <Input
              id={emailId}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FieldShell>
          <FieldShell id={daysId} label={t.members.claim.days}>
            <Select id={daysId} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {claimLinkDays.map((n) => (
                <option key={n} value={n}>
                  {t.members.claim.dayCount(n)}
                </option>
              ))}
            </Select>
          </FieldShell>
        </form>
      )}
    </Dialog>
  );
}

/** Claim links for a site nobody has claimed yet; hidden once the site is claimed. */
function HandOverCard({ siteId }: { siteId: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const site = useSite(siteId);
  const unclaimed = site.data?.status === "draft";
  const links = useQuery({
    queryKey: ["claim-links", siteId],
    queryFn: () => api.listClaimLinks(siteId),
    enabled: unclaimed,
    retry: false,
  });
  const [creating, setCreating] = useState(false);
  if (!unclaimed || links.isError) return null;
  const active = links.data?.find((link) => link.status === "active");
  const stop = async () => {
    try {
      await api.revokeClaimLinks(siteId);
      await queryClient.invalidateQueries({ queryKey: ["claim-links", siteId] });
      toast.show({ tone: "success", message: t.members.claim.stopped });
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    }
  };
  return (
    <Card>
      <h2 className="text-base font-semibold">{t.members.claim.title}</h2>
      <p className="mt-1 text-sm text-ink-soft">{t.members.claim.intro}</p>
      {links.isPending ? (
        <Spinner label={t.common.loading} />
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm">
            {active
              ? t.members.claim.active(active.email, formatDateTime(active.expiresAt, locale))
              : t.members.claim.none}
          </p>
          {active && (
            <Button size="sm" variant="ghost" onClick={stop}>
              {t.members.claim.stop}
            </Button>
          )}
          <Button
            size="sm"
            variant={active ? "secondary" : "primary"}
            onClick={() => setCreating(true)}
          >
            {active ? t.members.claim.replace : t.members.claim.create}
          </Button>
        </div>
      )}
      <ClaimLinkDialog siteId={siteId} open={creating} onClose={() => setCreating(false)} />
    </Card>
  );
}

export function MembersScreen() {
  const { siteId = "" } = useParams();
  const { t, locale } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const members = useQuery({
    queryKey: ["members", siteId],
    queryFn: () => api.listMembers(siteId),
    retry: false,
  });
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const navigate = useNavigate();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["members", siteId] });

  const changeRoles = async (member: Member, next: SiteRole[]) => {
    try {
      await api.changeRoles(siteId, member.userId, next);
      await refresh();
    } catch (error) {
      toast.show({
        tone: "error",
        message: isApiError(error, "last_owner") ? t.members.lastOwner : t.common.somethingWrong,
      });
    }
  };
  const remove = async () => {
    if (!removing) return;
    try {
      await api.removeMember(siteId, removing.userId);
      if (removing.isYou) {
        await queryClient.invalidateQueries({ queryKey: ["me"] });
        await queryClient.invalidateQueries({ queryKey: ["sites"] });
        navigate("/", { replace: true });
        return;
      }
      await refresh();
    } catch (error) {
      toast.show({
        tone: "error",
        message: isApiError(error, "last_owner") ? t.members.lastOwner : t.common.somethingWrong,
      });
    } finally {
      setRemoving(null);
    }
  };
  const revoke = async (inviteId: string) => {
    try {
      await api.revokeInvite(siteId, inviteId);
      await refresh();
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    }
  };

  return (
    <SiteScreen>
      <PageHeader
        title={t.members.title}
        description={t.members.intro}
        actions={
          <Button variant="primary" icon={<Icon name="plus" />} onClick={() => setInviting(true)}>
            {t.members.invite}
          </Button>
        }
      />
      {members.isPending ? (
        <Spinner label={t.common.loading} />
      ) : members.isError ? (
        <Notice tone="danger">
          {isApiError(members.error, "forbidden") ? t.members.ownersOnly : t.common.loadFailed}
        </Notice>
      ) : (
        <div className="space-y-6">
          <HandOverCard siteId={siteId} />
          {members.data.members.length === 0 ? (
            <EmptyState>{t.members.none}</EmptyState>
          ) : (
            <Card className="p-0">
              <ul className="divide-y divide-line">
                {members.data.members.map((member) => (
                  <li key={member.userId} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        {member.name || member.email}
                        {member.isYou && <Badge tone="brand">{t.members.you}</Badge>}
                      </p>
                      <p className="truncate text-xs text-ink-soft">{member.email}</p>
                    </div>
                    <RolePicker
                      value={member.roles}
                      name={member.name || member.email}
                      onChange={(next) => void changeRoles(member, next)}
                    />
                    <IconButton
                      label={t.members.remove(member.name || member.email)}
                      onClick={() => setRemoving(member)}
                    >
                      <Icon name="trash" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {members.data.invites.length > 0 && (
            <Card>
              <h2 className="mb-2 text-base font-semibold">{t.members.pending}</h2>
              <ul className="divide-y divide-line">
                {members.data.invites.map((invite) => (
                  <li key={invite.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{invite.email}</p>
                      <p className="text-xs text-ink-soft">
                        {t.members.roleList(invite.roles.map((r) => t.members.roles[r]))} ·{" "}
                        {t.members.expires(formatDateTime(invite.expiresAt, locale))}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => revoke(invite.id)}>
                      {t.members.revoke}
                    </Button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
      <InviteDialog siteId={siteId} open={inviting} onClose={() => setInviting(false)} />
      <Dialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={t.members.remove(removing?.name || removing?.email || "")}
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
        <p className="text-sm">
          {removing?.isYou ? t.members.removeYourself : t.members.removeText}
        </p>
      </Dialog>
    </SiteScreen>
  );
}
