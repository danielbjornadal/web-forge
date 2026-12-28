import { addDays } from "@forge/schema";
import { useState } from "react";
import type { CustomerView, FollowUp } from "../../api/types";
import { useI18n } from "../../i18n";
import { formatCalendarDate } from "../../i18n/format";
import { Button } from "../../ui/button";
import { FieldShell, Input, useFieldId } from "../../ui/field";
import { Badge, Icon } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { bookingFailure } from "./booking-dialogs";
import { todayInNorway } from "./bookings-data";
import { useCustomerActions } from "./customers-data";

/** The day to follow a customer up, marked when it has come, and about what. */
export function FollowUpDay({ followUp }: { followUp: FollowUp }) {
  const { t, locale } = useI18n();
  const today = todayInNorway();
  return (
    <>
      {formatCalendarDate(followUp.date, locale)}
      {followUp.date <= today && (
        <>
          {" "}
          <Badge tone="warn">
            {followUp.date === today ? t.customers.followUpToday : t.customers.followUpOverdue}
          </Badge>
        </>
      )}
    </>
  );
}

function FollowUpForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: FollowUp;
  onSave: (followUp: FollowUp) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const ids = { date: useFieldId(), note: useFieldId() };
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note ?? "");
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="space-y-3 rounded-lg bg-canvas px-3 py-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
          await onSave({ date, note: note.trim() || null });
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[11rem_minmax(0,1fr)]">
        <FieldShell id={ids.date} label={t.customers.followUpDate} required>
          <Input
            id={ids.date}
            type="date"
            max="2099-12-31"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </FieldShell>
        <FieldShell id={ids.note} label={t.customers.followUpNote}>
          <Input
            id={ids.note}
            value={note}
            maxLength={200}
            placeholder={t.customers.followUpNotePlaceholder}
            onChange={(e) => setNote(e.target.value)}
          />
        </FieldShell>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={onCancel}>
          {t.common.cancel}
        </Button>
        <Button type="submit" size="sm" variant="primary" disabled={!date || saving}>
          {saving ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}

/** When to get back to the customer: set, changed, and marked done. */
export function CustomerFollowUp({
  siteId,
  customer,
  canChange,
}: {
  siteId: string;
  customer: CustomerView;
  canChange: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const actions = useCustomerActions(siteId);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const { followUp } = customer;
  const save = async (next: FollowUp | null) => {
    setBusy(true);
    try {
      await actions.update(customer.id, { followUp: next });
      setEditing(false);
      toast.show({
        tone: "success",
        message: next ? t.common.saved : t.customers.followUpDoneToast,
      });
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      setBusy(false);
    }
  };
  if (editing)
    return (
      <FollowUpForm
        initial={followUp ?? { date: addDays(todayInNorway(), 1), note: null }}
        onSave={save}
        onCancel={() => setEditing(false)}
      />
    );
  if (!followUp)
    return !canChange ? null : (
      <Button size="sm" icon={<Icon name="plus" />} onClick={() => setEditing(true)}>
        {t.customers.setFollowUp}
      </Button>
    );
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-canvas px-3 py-2 text-sm">
      <div className="min-w-0">
        <p>
          <span className="font-medium">{t.customers.followUp}</span>{" "}
          <FollowUpDay followUp={followUp} />
        </p>
        {followUp.note && <p className="text-ink-soft wrap-anywhere">{followUp.note}</p>}
      </div>
      {canChange && (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => void save(null)}>
            {t.customers.followUpDone}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => setEditing(true)}>
            {t.customers.changeFollowUp}
          </Button>
        </div>
      )}
    </div>
  );
}
