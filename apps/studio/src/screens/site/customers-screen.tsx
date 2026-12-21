import { osloDateOf } from "@forge/schema";
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { api } from "../../api/endpoints";
import type { CustomerDetails, CustomerNote, TimelineEntry } from "../../api/types";
import { useMe } from "../../auth/session";
import { useI18n } from "../../i18n";
import { formatCalendarDate, formatDateTime, formatTimeRange } from "../../i18n/format";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import { FieldShell, Input, Select, Textarea, useFieldId } from "../../ui/field";
import { fieldRows, KeyValueInput, rowsToFields } from "../../ui/key-value-input";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { addTags, TagInput } from "../../ui/tag-input";
import { useToast } from "../../ui/toast";
import { bookingFailure, NewBookingDialog, statusTone } from "./booking-dialogs";
import { useBookingSetup } from "./bookings-data";
import {
  CUSTOMERS_PAGE_SIZE,
  type FieldFilter,
  useCustomer,
  useCustomerActions,
  useCustomerFields,
  useCustomers,
  useCustomerTags,
} from "./customers-data";
import { useSite } from "./data";
import { mailtoHref } from "./inbox-data";
import { SiteScreen } from "./site-layout";

const sameFields = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([key, value]) => b[key] === value);

/** Name, address, phone, tags and custom fields of a customer, for a new one or to change one. */
function DetailsForm({
  siteId,
  initial,
  submitLabel,
  onSubmit,
}: {
  siteId: string;
  initial: {
    name: string;
    email: string;
    phone: string;
    tags: string[];
    fields: Record<string, string>;
  };
  submitLabel: string;
  onSubmit: (details: {
    name: string;
    email: string | null;
    phone: string | null;
    tags: string[];
    fields: Record<string, string>;
  }) => Promise<void>;
}) {
  const { t } = useI18n();
  const ids = {
    name: useFieldId(),
    email: useFieldId(),
    phone: useFieldId(),
    tags: useFieldId(),
    fields: useFieldId(),
  };
  const { fields: initialFields, ...initialDetails } = initial;
  const [value, setValue] = useState(initialDetails);
  const [rows, setRows] = useState(() => fieldRows(initialFields));
  const [saving, setSaving] = useState(false);
  const [pendingTag, setPendingTag] = useState("");
  const knownTags = useCustomerTags(siteId);
  const knownFields = useCustomerFields(siteId);
  const { fields, invalid } = rowsToFields(rows, knownFields.data);
  const dirty =
    JSON.stringify(value) !== JSON.stringify(initialDetails) ||
    pendingTag.trim() !== "" ||
    !sameFields(fields, initialFields);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
          await onSubmit({
            name: value.name.trim(),
            email: value.email.trim() || null,
            phone: value.phone.trim() || null,
            tags: addTags(value.tags, [pendingTag], { known: knownTags.data }),
            fields,
          });
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldShell id={ids.name} label={t.customers.name} required>
          <Input
            id={ids.name}
            value={value.name}
            maxLength={200}
            onChange={(e) => setValue({ ...value, name: e.target.value })}
          />
        </FieldShell>
        <FieldShell id={ids.email} label={t.customers.email}>
          <Input
            id={ids.email}
            type="email"
            value={value.email}
            onChange={(e) => setValue({ ...value, email: e.target.value })}
          />
        </FieldShell>
        <FieldShell id={ids.phone} label={t.customers.phone}>
          <Input
            id={ids.phone}
            type="tel"
            value={value.phone}
            onChange={(e) => setValue({ ...value, phone: e.target.value })}
          />
        </FieldShell>
      </div>
      <FieldShell id={ids.tags} label={t.customers.tags}>
        <TagInput
          id={ids.tags}
          value={value.tags}
          onChange={(tags) => setValue((v) => ({ ...v, tags }))}
          known={knownTags.data}
          onTextChange={setPendingTag}
          labels={{
            placeholder: t.customers.tagsPlaceholder,
            remove: t.customers.removeTag,
            suggestions: t.customers.tagSuggestions,
            popular: t.customers.popularTags,
          }}
        />
      </FieldShell>
      <FieldShell
        id={ids.fields}
        label={t.customers.fields}
        error={invalid.length > 0 ? t.customers.fieldsInvalid : undefined}
      >
        <KeyValueInput
          id={ids.fields}
          rows={rows}
          onChange={setRows}
          known={knownFields.data}
          invalid={invalid}
          labels={{
            key: t.customers.fieldKey,
            value: t.customers.fieldValue,
            remove: t.customers.removeField,
            add: t.customers.addField,
          }}
        />
      </FieldShell>
      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          disabled={!dirty || !value.name.trim() || invalid.length > 0 || saving}
        >
          {saving ? t.common.saving : submitLabel}
        </Button>
      </div>
    </form>
  );
}

function Timeline({ entries }: { entries: TimelineEntry[] }) {
  const { t, locale } = useI18n();
  if (entries.length === 0) return <p className="text-sm text-ink-soft">{t.customers.noHistory}</p>;
  return (
    <ol className="space-y-2">
      {entries.map((entry) => (
        <li
          key={`${entry.kind}-${entry.kind === "booking" ? entry.booking.id : entry.kind === "note" ? entry.note.id : entry.message.id}`}
          className="flex gap-3 text-sm"
        >
          <span className="w-36 shrink-0 text-xs text-ink-soft">
            {formatDateTime(entry.at, locale)}
          </span>
          <span className="min-w-0 flex-1">
            {entry.kind === "booking" && (
              <>
                <span className="font-medium">{t.customers.timeline.booking}</span>{" "}
                {entry.booking.service.name} · {entry.booking.employee.name} ·{" "}
                {entry.booking.arrivalWindow && `${t.bookings.arrivalWindow}: `}
                {formatCalendarDate(osloDateOf(new Date(entry.booking.startsAt)), locale)}{" "}
                {formatTimeRange(entry.booking.startsAt, entry.booking.endsAt, locale)}{" "}
                <Badge tone={statusTone[entry.booking.status]}>
                  {t.bookings.statuses[entry.booking.status]}
                </Badge>
                {entry.booking.address && (
                  <span className="block whitespace-pre-wrap text-ink-soft wrap-anywhere">
                    {t.bookings.address}: {entry.booking.address}
                  </span>
                )}
                {entry.booking.comment && (
                  <span className="block whitespace-pre-wrap text-ink-soft">
                    {entry.booking.comment}
                  </span>
                )}
              </>
            )}
            {entry.kind === "note" && (
              <>
                <span className="font-medium">{t.customers.timeline.note}</span>{" "}
                <span className="whitespace-pre-wrap">{entry.note.body}</span>
              </>
            )}
            {entry.kind === "message" && (
              <>
                <span className="font-medium">{t.customers.timeline.message}</span>{" "}
                <span className="whitespace-pre-wrap text-ink-soft">{entry.message.excerpt}</span>
              </>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Notes({
  siteId,
  customerId,
  notes,
  canManage,
}: {
  siteId: string;
  customerId: string;
  notes: CustomerNote[];
  canManage: boolean;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const me = useMe();
  const actions = useCustomerActions(siteId);
  const noteId = useFieldId();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const youId = me.data ? `user:${me.data.user.id}` : null;
  const mayChange = (note: CustomerNote) => canManage || note.author.id === youId;
  const attempt = async (action: () => Promise<unknown>) => {
    try {
      await action();
      return true;
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
      return false;
    }
  };
  return (
    <div className="space-y-3">
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await attempt(() => actions.addNote(customerId, draft.trim()))) setDraft("");
        }}
      >
        <FieldShell id={noteId} label={t.customers.newNote} help={t.customers.notesPrivate}>
          <Textarea
            id={noteId}
            value={draft}
            maxLength={5000}
            className="min-h-16"
            onChange={(e) => setDraft(e.target.value)}
          />
        </FieldShell>
        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={!draft.trim()}>
            {t.customers.addNote}
          </Button>
        </div>
      </form>
      <ul className="space-y-2">
        {notes.map((note) => (
          <li key={note.id} className="rounded-lg bg-canvas px-3 py-2 text-sm">
            {editing?.id === note.id ? (
              <div className="space-y-2">
                <Textarea
                  aria-label={t.customers.editNote}
                  value={editing.body}
                  maxLength={5000}
                  onChange={(e) => setEditing({ id: note.id, body: e.target.value })}
                />
                <div className="flex justify-end gap-2">
                  <Button size="sm" onClick={() => setEditing(null)}>
                    {t.common.cancel}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!editing.body.trim()}
                    onClick={async () => {
                      if (
                        await attempt(() =>
                          actions.updateNote(customerId, note.id, editing.body.trim()),
                        )
                      )
                        setEditing(null);
                    }}
                  >
                    {t.common.save}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <p className="whitespace-pre-wrap">{note.body}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                  {note.author.name} · {formatDateTime(note.createdAt, locale)}
                  {mayChange(note) && (
                    <>
                      <button
                        type="button"
                        className="text-brand hover:underline"
                        onClick={() => setEditing({ id: note.id, body: note.body })}
                      >
                        {t.customers.editNote}
                      </button>
                      <button
                        type="button"
                        className="text-danger hover:underline"
                        onClick={() => void attempt(() => actions.removeNote(customerId, note.id))}
                      >
                        {t.customers.deleteNote}
                      </button>
                    </>
                  )}
                </p>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A field key to filter the list by and, once one is chosen, one of its values. */
function FieldFilterSelects({
  siteId,
  value,
  onChange,
}: {
  siteId: string;
  value: FieldFilter | null;
  onChange: (filter: FieldFilter | null) => void;
}) {
  const { t } = useI18n();
  const known = useCustomerFields(siteId).data ?? [];
  if (known.length === 0 && !value) return null;
  const keys = known.map((k) => k.key);
  if (value && !keys.includes(value.key)) keys.push(value.key);
  const values = known.find((k) => k.key === value?.key)?.values ?? [];
  if (value?.value && !values.includes(value.value)) values.push(value.value);
  return (
    <div className="flex gap-2">
      <Select
        aria-label={t.customers.filterField}
        value={value?.key ?? ""}
        onChange={(e) => onChange(e.target.value ? { key: e.target.value } : null)}
      >
        <option value="">{t.customers.allCustomers}</option>
        {keys.map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
      </Select>
      {value && (
        <Select
          aria-label={t.customers.filterValue}
          value={value.value ?? ""}
          onChange={(e) =>
            onChange({ key: value.key, ...(e.target.value && { value: e.target.value }) })
          }
        >
          <option value="">{t.customers.anyValue}</option>
          {values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

function CustomerCard({
  siteId,
  details,
  canManage,
  onBook,
  onDelete,
}: {
  siteId: string;
  details: CustomerDetails;
  canManage: boolean;
  onBook: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const actions = useCustomerActions(siteId);
  const { customer } = details;
  const mailto = customer.email ? mailtoHref(customer.email) : null;
  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{customer.name}</h2>
          <p className="text-sm text-ink-soft">
            {mailto && (
              <a href={mailto} className="text-brand hover:underline">
                {customer.email}
              </a>
            )}
            {customer.phone && (
              <a
                href={`tel:${customer.phone.replace(/\s+/g, "")}`}
                className="ml-3 text-brand hover:underline"
              >
                {customer.phone}
              </a>
            )}
          </p>
          {customer.tags.length > 0 && (
            <p className="mt-1 flex flex-wrap gap-1">
              {customer.tags.map((tag) => (
                <Badge key={tag}>{tag}</Badge>
              ))}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="primary" icon={<Icon name="plus" />} onClick={onBook}>
            {t.bookings.newBooking}
          </Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={onDelete}>
            {t.customers.delete}
          </Button>
        </div>
      </div>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t.customers.details}</h3>
        <DetailsForm
          key={customer.updatedAt}
          siteId={siteId}
          initial={{
            name: customer.name,
            email: customer.email ?? "",
            phone: customer.phone ?? "",
            tags: customer.tags,
            fields: customer.fields,
          }}
          submitLabel={t.common.save}
          onSubmit={async (patch) => {
            try {
              await actions.update(customer.id, patch);
              toast.show({ tone: "success", message: t.common.saved });
            } catch (error) {
              toast.show({ tone: "error", message: bookingFailure(error, t) });
            }
          }}
        />
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t.customers.notes}</h3>
        <Notes
          siteId={siteId}
          customerId={customer.id}
          notes={details.notes}
          canManage={canManage}
        />
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t.customers.history}</h3>
        <Timeline entries={details.timeline} />
      </section>
    </Card>
  );
}

export function CustomersScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("customer");
  const [q, setQ] = useState("");
  const [fieldFilter, setFieldFilter] = useState<FieldFilter | null>(null);
  const [page, setPage] = useState(0);
  const [creating, setCreating] = useState(false);
  const [booking, setBooking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const site = useSite(siteId);
  const setup = useBookingSetup(siteId);
  const list = useCustomers(siteId, q, page, fieldFilter);
  const card = useCustomer(siteId, selectedId);
  const actions = useCustomerActions(siteId);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const canManage = site.data?.actions.includes("manage_members") === true;
  const select = (customerId: string | null) =>
    setParams(customerId ? { customer: customerId } : {}, { replace: true });

  useEffect(() => {
    if (page > 0 && list.data && list.data.items.length === 0) setPage((p) => p - 1);
  }, [page, list.data]);

  const remove = async () => {
    if (!selectedId) return;
    try {
      await actions.remove(selectedId);
      select(null);
      toast.show({ message: t.customers.deleted });
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      setDeleting(false);
    }
  };
  const from = page * CUSTOMERS_PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * CUSTOMERS_PAGE_SIZE);
  const contact = card.data?.customer;

  return (
    <SiteScreen wide>
      <PageHeader
        title={t.customers.title}
        description={t.customers.intro}
        actions={
          <>
            <a
              href={api.customersExportUrl(siteId)}
              download
              className="inline-flex h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium hover:bg-canvas"
            >
              {t.customers.export}
            </a>
            <Button variant="primary" icon={<Icon name="plus" />} onClick={() => setCreating(true)}>
              {t.customers.newCustomer}
            </Button>
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-3">
          <Input
            type="search"
            aria-label={t.customers.search}
            placeholder={t.customers.search}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
          />
          <FieldFilterSelects
            siteId={siteId}
            value={fieldFilter}
            onChange={(filter) => {
              setFieldFilter(filter);
              setPage(0);
            }}
          />
          {list.isPending ? (
            <Spinner label={t.common.loading} />
          ) : list.isError ? (
            <Notice tone="danger">{t.common.loadFailed}</Notice>
          ) : total === 0 ? (
            <EmptyState>
              {q.trim() || fieldFilter ? t.customers.noneFound : t.customers.none}
            </EmptyState>
          ) : (
            <>
              <Card className="p-0">
                <ul className="divide-y divide-line">
                  {items.map((customer) => (
                    <li key={customer.id}>
                      <button
                        type="button"
                        aria-current={customer.id === selectedId ? "true" : undefined}
                        onClick={() => select(customer.id)}
                        className={cx(
                          "flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-canvas",
                          customer.id === selectedId && "bg-brand-soft",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {customer.name}
                          </span>
                          <span className="block truncate text-xs text-ink-soft">
                            {[customer.email, customer.phone].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-ink-soft">
                          {t.customers.bookingCount(customer.bookings)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
              {total > CUSTOMERS_PAGE_SIZE && (
                <nav
                  aria-label={t.customers.pages}
                  className="flex items-center justify-between gap-2"
                >
                  <Button size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                    {t.inbox.previous}
                  </Button>
                  <span className="text-xs text-ink-soft">{t.inbox.range(from, to, total)}</span>
                  <Button size="sm" disabled={to >= total} onClick={() => setPage((p) => p + 1)}>
                    {t.inbox.next}
                  </Button>
                </nav>
              )}
            </>
          )}
        </div>
        {!selectedId ? (
          <EmptyState>{t.customers.choose}</EmptyState>
        ) : card.isPending ? (
          <Spinner label={t.common.loading} />
        ) : card.isError ? (
          <Notice tone="danger">{t.customers.gone}</Notice>
        ) : (
          <CustomerCard
            siteId={siteId}
            details={card.data}
            canManage={canManage}
            onBook={() => setBooking(true)}
            onDelete={() => setDeleting(true)}
          />
        )}
      </div>
      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title={t.customers.newCustomer}
        size="md"
        closeLabel={t.common.close}
      >
        <DetailsForm
          siteId={siteId}
          initial={{ name: "", email: "", phone: "", tags: [], fields: {} }}
          submitLabel={t.customers.create}
          onSubmit={async (details) => {
            try {
              const created = await actions.create(details);
              setCreating(false);
              select(created.id);
            } catch (error) {
              toast.show({ tone: "error", message: bookingFailure(error, t) });
            }
          }}
        />
      </Dialog>
      {contact && (
        <NewBookingDialog
          key={booking ? `book-${contact.id}` : "closed"}
          siteId={siteId}
          setup={setup.data}
          open={booking}
          customer={contact}
          onClose={() => setBooking(false)}
        />
      )}
      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={t.customers.delete}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setDeleting(false)}>{t.common.cancel}</Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t.common.delete}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.customers.deleteText}</p>
      </Dialog>
    </SiteScreen>
  );
}
