import { osloDateOf } from "@forge/schema";
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api } from "../../api/endpoints";
import type {
  CustomerDetails,
  CustomerNote,
  CustomerOrder,
  CustomerSummary,
} from "../../api/types";
import { useMe } from "../../auth/session";
import { useI18n } from "../../i18n";
import { formatCalendarDate, formatDateTime, formatTimeRange } from "../../i18n/format";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import { FieldShell, Input, Select, Textarea, useFieldId } from "../../ui/field";
import { Menu } from "../../ui/menu";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { Tabs } from "../../ui/tabs";
import { useToast } from "../../ui/toast";
import { bookingFailure, NewBookingDialog, statusTone } from "./booking-dialogs";
import { useBookingSetup } from "./bookings-data";
import { CustomerBookings } from "./customer-bookings";
import { CustomerFollowUp, FollowUpDay } from "./customer-follow-up";
import { DetailsForm, NewCustomerDialog } from "./customer-form";
import {
  CUSTOMERS_PAGE_SIZE,
  type CustomersView,
  customerFilter,
  type FieldFilter,
  useCustomer,
  useCustomerActions,
  useCustomerFields,
  useCustomers,
  useCustomerTags,
  useDueFollowUpCount,
} from "./customers-data";
import { useSite } from "./data";
import { mailtoHref } from "./inbox-data";
import { useModule } from "./plan-data";
import { SiteScreen } from "./site-layout";

function Notes({
  siteId,
  customerId,
  notes,
  canManage,
  canChange,
}: {
  siteId: string;
  customerId: string;
  notes: CustomerNote[];
  canManage: boolean;
  /** Whether notes are written and changed, not only read and deleted. */
  canChange: boolean;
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
      {canChange && (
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
      )}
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
                      {canChange && (
                        <button
                          type="button"
                          className="text-brand hover:underline"
                          onClick={() => setEditing({ id: note.id, body: note.body })}
                        >
                          {t.customers.editNote}
                        </button>
                      )}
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
    <div className={cx("flex gap-2", value && "sm:col-span-2")}>
      <Select
        aria-label={t.customers.filterField}
        value={value?.key ?? ""}
        onChange={(e) => onChange(e.target.value ? { key: e.target.value } : null)}
      >
        <option value="">{t.customers.anyField}</option>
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

/** The tag the list is filtered by; nothing on a site without tags. */
function TagFilterSelect({
  siteId,
  value,
  onChange,
}: {
  siteId: string;
  value: string | null;
  onChange: (tag: string | null) => void;
}) {
  const { t } = useI18n();
  const known = useCustomerTags(siteId).data ?? [];
  if (known.length === 0 && !value) return null;
  return (
    <Select
      aria-label={t.customers.filterTag}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{t.customers.anyTag}</option>
      {(value && !known.includes(value) ? [...known, value] : known).map((tag) => (
        <option key={tag} value={tag}>
          {tag}
        </option>
      ))}
    </Select>
  );
}

/** A customer in the list, with the booking that matters most: the next one, else the last. */
function CustomerRow({
  customer,
  selected,
  onSelect,
}: {
  customer: CustomerSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t, locale } = useI18n();
  const booking = customer.nextBooking ?? customer.lastBooking;
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cx(
        "block w-full px-4 py-3 text-left",
        selected ? "bg-brand-soft" : "hover:bg-canvas",
      )}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-medium">{customer.name}</span>
        {booking && (
          <Badge tone={statusTone[booking.status]}>{t.bookings.statuses[booking.status]}</Badge>
        )}
      </span>
      {booking && (
        <span className="mt-0.5 block text-xs">
          <span className="text-ink-soft">
            {customer.nextBooking ? t.customers.next : t.customers.last}
          </span>{" "}
          {formatCalendarDate(osloDateOf(new Date(booking.startsAt)), locale)},{" "}
          <span className="whitespace-nowrap tabular-nums">
            {formatTimeRange(booking.startsAt, booking.endsAt, locale)}
          </span>
        </span>
      )}
      <span className="mt-0.5 block truncate text-xs text-ink-soft">
        {[booking?.serviceName, t.customers.bookingCount(customer.bookings)]
          .filter(Boolean)
          .join(" · ")}
      </span>
      {customer.followUp && (
        <span className="mt-0.5 block text-xs">
          <span className="text-ink-soft">{t.customers.followUp}</span>{" "}
          <FollowUpDay followUp={customer.followUp} />
          {customer.followUp.note && (
            <span className="block truncate text-ink-soft">{customer.followUp.note}</span>
          )}
        </span>
      )}
    </button>
  );
}

/** A customer with their bookings, notes and messages, and the dialogs to book for, change and delete them. */
function CustomerCard({
  siteId,
  details,
  canManage,
  onDeleted,
}: {
  siteId: string;
  details: CustomerDetails;
  canManage: boolean;
  onDeleted: () => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const setup = useBookingSetup(siteId);
  const canBook = useModule(siteId, "booking") === "on";
  const canChange = useModule(siteId, "customers") === "on";
  const actions = useCustomerActions(siteId);
  const [dialog, setDialog] = useState<"book" | "edit" | "delete" | null>(null);
  const close = () => setDialog(null);
  const { customer } = details;
  const mailto = customer.email ? mailtoHref(customer.email) : null;
  const fields = Object.entries(customer.fields);
  const bookings = details.timeline.flatMap((e) => (e.kind === "booking" ? [e.booking] : []));
  const messages = details.timeline.flatMap((e) => (e.kind === "message" ? [e] : []));
  const remove = async () => {
    try {
      await actions.remove(customer.id);
      onDeleted();
      toast.show({ message: t.customers.deleted });
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      close();
    }
  };
  return (
    <Card className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold wrap-anywhere">{customer.name}</h2>
            <p className="flex flex-wrap gap-x-3 text-sm">
              {customer.phone && (
                <a
                  href={`tel:${customer.phone.replace(/\s+/g, "")}`}
                  className="text-brand hover:underline"
                >
                  {customer.phone}
                </a>
              )}
              {mailto && (
                <a href={mailto} className="text-brand wrap-anywhere hover:underline">
                  {customer.email}
                </a>
              )}
            </p>
          </div>
          <div className="flex gap-2">
            {canBook && (
              <Button
                size="sm"
                variant="primary"
                icon={<Icon name="plus" />}
                onClick={() => setDialog("book")}
              >
                {t.bookings.newBooking}
              </Button>
            )}
            {canChange && (
              <Button
                size="sm"
                aria-label={t.customers.editTitle}
                onClick={() => setDialog("edit")}
              >
                {t.customers.edit}
              </Button>
            )}
            <Menu
              label={t.customers.actions(customer.name)}
              items={[
                { label: t.customers.delete, onSelect: () => setDialog("delete"), danger: true },
              ]}
            />
          </div>
        </div>
        {customer.tags.length > 0 && (
          <p className="flex flex-wrap gap-1">
            {customer.tags.map((tag) => (
              <Badge key={tag}>{tag}</Badge>
            ))}
          </p>
        )}
        {fields.length > 0 && (
          <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm wrap-anywhere">
            {fields.map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="text-ink-soft">{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <CustomerFollowUp siteId={siteId} customer={customer} canChange={canChange} />
      <CustomerBookings siteId={siteId} bookings={bookings} setup={setup.data} />
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t.customers.notes}</h3>
        <Notes
          siteId={siteId}
          customerId={customer.id}
          notes={details.notes}
          canManage={canManage}
          canChange={canChange}
        />
      </section>
      {messages.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t.customers.messages}</h3>
          <ul className="space-y-2">
            {messages.map(({ at, message }) => (
              <li key={message.id} className="rounded-lg bg-canvas px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap wrap-anywhere">{message.excerpt}</p>
                <p className="mt-1 text-xs text-ink-soft">
                  {formatDateTime(at, locale)} ·{" "}
                  <Link
                    to={`../inbox?message=${encodeURIComponent(message.id)}`}
                    className="text-brand hover:underline"
                  >
                    {t.customers.openMessage}
                  </Link>
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {dialog === "book" && (
        <NewBookingDialog
          siteId={siteId}
          setup={setup.data}
          open
          customer={customer}
          onClose={close}
        />
      )}
      {dialog === "edit" && (
        <Dialog open onClose={close} title={t.customers.editTitle} closeLabel={t.common.close}>
          <DetailsForm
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
                close();
                toast.show({ tone: "success", message: t.common.saved });
              } catch (error) {
                toast.show({ tone: "error", message: bookingFailure(error, t) });
              }
            }}
          />
        </Dialog>
      )}
      <Dialog
        open={dialog === "delete"}
        onClose={close}
        title={t.customers.delete}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={close}>{t.common.cancel}</Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t.common.delete}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.customers.deleteText}</p>
      </Dialog>
    </Card>
  );
}

/** The choices of how long customers have not booked. */
const IDLE_MONTHS = [3, 6, 12];

export function CustomersScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("customer");
  const [view, setView] = useState<CustomersView>({
    q: "",
    tag: null,
    fieldFilter: null,
    idleMonths: null,
    toFollowUp: false,
    order: "booking",
  });
  const [page, setPage] = useState(0);
  const show = (change: Partial<CustomersView>) => {
    setView((v) => ({ ...v, ...change }));
    setPage(0);
  };
  const { q, tag, fieldFilter, idleMonths, toFollowUp, order } = view;
  const filtered = Boolean(q.trim() || tag || fieldFilter || idleMonths);
  const [creating, setCreating] = useState(false);
  const canChange = useModule(siteId, "customers") === "on";
  const site = useSite(siteId);
  const list = useCustomers(siteId, view, page);
  const due = useDueFollowUpCount(siteId, true).data ?? 0;
  const card = useCustomer(siteId, selectedId);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const canManage = site.data?.actions.includes("manage_members") === true;
  const cardArea = useRef<HTMLDivElement>(null);
  // Opening a card from the list adds to the browser's history, so Back returns to the list.
  const select = (customerId: string | null) =>
    setParams(customerId ? { customer: customerId } : {}, { replace: selectedId !== null });

  // The card takes the place of the list on a narrow screen, where the list may be scrolled.
  useEffect(() => {
    const area = cardArea.current;
    if (selectedId && area && area.getBoundingClientRect().top < 0) area.scrollIntoView();
  }, [selectedId]);

  useEffect(() => {
    if (page > 0 && list.data && list.data.items.length === 0) setPage((p) => p - 1);
  }, [page, list.data]);

  const from = page * CUSTOMERS_PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * CUSTOMERS_PAGE_SIZE);

  return (
    <SiteScreen wide>
      <PageHeader
        title={t.customers.title}
        description={t.customers.intro}
        actions={
          <>
            <a
              href={api.customersExportUrl(siteId, customerFilter(view))}
              download
              className="inline-flex h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium hover:bg-canvas"
            >
              {filtered || toFollowUp ? t.customers.exportShown(total) : t.customers.export}
            </a>
            {canChange && (
              <Button
                variant="primary"
                icon={<Icon name="plus" />}
                onClick={() => setCreating(true)}
              >
                {t.customers.newCustomer}
              </Button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className={cx("space-y-3", selectedId && "hidden lg:block")}>
          <Tabs
            label={t.customers.view}
            tabs={[
              { id: "all", label: t.customers.all },
              { id: "followUp", label: t.customers.toFollowUp(due) },
            ]}
            value={toFollowUp ? "followUp" : "all"}
            onChange={(id) => show({ toFollowUp: id === "followUp" })}
          />
          <Input
            type="search"
            aria-label={t.customers.search}
            placeholder={t.customers.search}
            value={q}
            onChange={(e) => show({ q: e.target.value })}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <TagFilterSelect siteId={siteId} value={tag} onChange={(tag) => show({ tag })} />
            <Select
              aria-label={t.customers.filterIdle}
              value={idleMonths ?? ""}
              onChange={(e) => show({ idleMonths: Number(e.target.value) || null })}
            >
              <option value="">{t.customers.anyBooking}</option>
              {IDLE_MONTHS.map((months) => (
                <option key={months} value={months}>
                  {t.customers.notBookedFor(months)}
                </option>
              ))}
            </Select>
            <FieldFilterSelects
              siteId={siteId}
              value={fieldFilter}
              onChange={(filter) => show({ fieldFilter: filter })}
            />
            {!toFollowUp && (
              <Select
                aria-label={t.customers.order}
                value={order}
                onChange={(e) => show({ order: e.target.value as CustomerOrder })}
              >
                <option value="booking">{t.customers.orders.booking}</option>
                <option value="name">{t.customers.orders.name}</option>
              </Select>
            )}
          </div>
          {list.isPending ? (
            <Spinner label={t.common.loading} />
          ) : list.isError ? (
            <Notice tone="danger">{t.common.loadFailed}</Notice>
          ) : total === 0 ? (
            <EmptyState>
              {filtered
                ? t.customers.noneFound
                : toFollowUp
                  ? t.customers.noneToFollowUp
                  : t.customers.none}
            </EmptyState>
          ) : (
            <>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
                {items.map((customer) => (
                  <li key={customer.id}>
                    <CustomerRow
                      customer={customer}
                      selected={customer.id === selectedId}
                      onSelect={() => select(customer.id)}
                    />
                  </li>
                ))}
              </ul>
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
        <div
          ref={cardArea}
          className={cx(
            "space-y-3 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto",
            !selectedId && "hidden lg:block",
          )}
        >
          {selectedId && (
            <Button
              size="sm"
              variant="ghost"
              className="lg:hidden"
              icon={<Icon name="chevronLeft" />}
              onClick={() => select(null)}
            >
              {t.customers.back}
            </Button>
          )}
          {!selectedId ? (
            <EmptyState>{t.customers.choose}</EmptyState>
          ) : card.isPending ? (
            <Spinner label={t.common.loading} />
          ) : card.isError ? (
            <Notice tone="danger">{t.customers.gone}</Notice>
          ) : (
            <CustomerCard
              key={selectedId}
              siteId={siteId}
              details={card.data}
              canManage={canManage}
              onDeleted={() => select(null)}
            />
          )}
        </div>
      </div>
      {creating && (
        <NewCustomerDialog
          siteId={siteId}
          onClose={() => setCreating(false)}
          onCreated={(customer) => {
            setCreating(false);
            select(customer.id);
          }}
        />
      )}
    </SiteScreen>
  );
}
