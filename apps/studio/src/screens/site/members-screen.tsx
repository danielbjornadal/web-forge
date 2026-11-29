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
import { FieldShell, Input, Select, useFieldId } from "../../ui/field";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { SiteScreen } from "./site-layout";

const roles: SiteRole[] = ["owner", "editor"];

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
  const roleId = useFieldId();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<SiteRole>("editor");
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
      setResult(await api.invite(siteId, email.trim(), role));
      await queryClient.invalidateQueries({ queryKey: ["members", siteId] });
    } catch (e) {
      setError(isApiError(e, "validation_failed") ? t.errors.email : t.common.somethingWrong);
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
          <FieldShell id={roleId} label={t.members.role} help={t.members.roleHelp[role]}>
            <Select id={roleId} value={role} onChange={(e) => setRole(e.target.value as SiteRole)}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {t.members.roles[r]}
                </option>
              ))}
            </Select>
          </FieldShell>
        </form>
      )}
    </Dialog>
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

  const changeRole = async (member: Member, role: SiteRole) => {
    try {
      await api.changeRole(siteId, member.userId, role);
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
                    <Select
                      aria-label={t.members.roleOf(member.name || member.email)}
                      value={member.role}
                      className="h-9 w-36"
                      onChange={(e) => void changeRole(member, e.target.value as SiteRole)}
                    >
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {t.members.roles[r]}
                        </option>
                      ))}
                    </Select>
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
                        {t.members.roles[invite.role]} ·{" "}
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
