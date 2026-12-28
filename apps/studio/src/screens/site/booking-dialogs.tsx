import { minutesOf, osloDateOf, osloInstant } from "@forge/schema";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type {
  BookingContact,
  BookingSetup,
  BookingStatus,
  BookingView,
  DaySlots,
} from "../../api/types";
import { type Messages, useI18n } from "../../i18n";
import { formatCalendarDate, formatDateTime, formatTime, formatTimeRange } from "../../i18n/format";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import { Checkbox, FieldShell, Input, Select, Textarea, useFieldId } from "../../ui/field";
import { Badge, type BadgeTone, Notice, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import {
  feedbackChoices,
  nextStatuses,
  todayInNorway,
  useBookingActions,
  useSlots,
} from "./bookings-data";
import { planRefusal } from "./plan-data";
import { Rating } from "./rating";

export const statusTone: Record<BookingStatus, BadgeTone> = {
  requested: "warn",
  confirmed: "brand",
  completed: "ok",
  no_show: "danger",
  declined: "neutral",
  cancelled: "neutral",
};

/** What a refused booking change means for the person, from the API's error. */
export function bookingFailure(error: unknown, t: Messages): string {
  const refusal = planRefusal(error, t);
  if (refusal) return refusal;
  if (isApiError(error, "slot_taken")) return t.bookings.slotTaken;
  const reason = isApiError(error)
    ? (error.details as { reason?: unknown } | undefined)?.reason
    : undefined;
  if (isApiError(error, "conflict") && reason === "status") return t.bookings.statusRefused;
  if (isApiError(error, "conflict") && reason === "email_taken") return t.customers.emailTaken;
  if (isApiError(error, "conflict") && reason === "feedback_asked")
    return t.bookings.feedbackAlreadyAsked;
  if (isApiError(error, "conflict") && reason === "feedback_closed")
    return t.bookings.feedbackRefused;
  if (isApiError(error, "forbidden"))
    return reason === "site_archived" ? t.site.archived : t.site.notAllowed;
  if (isApiError(error, "not_found")) return t.bookings.gone;
  return t.common.somethingWrong;
}

/** Buttons for the free times of one day; the chosen one is pressed. */
function SlotPicker({
  days,
  windowMs,
  value,
  onChange,
  loading,
}: {
  days: DaySlots[] | undefined;
  windowMs: number | null;
  value: string | null;
  onChange: (startsAt: string, employeeIds: string[]) => void;
  loading: boolean;
}) {
  const { t, locale } = useI18n();
  if (loading) return <Spinner label={t.common.loading} />;
  const slots = days?.flatMap((d) => d.slots) ?? [];
  if (slots.length === 0) return <p className="text-sm text-ink-soft">{t.bookings.noFreeTimes}</p>;
  return (
    <fieldset className="flex flex-wrap gap-1.5">
      {windowMs ? (
        <legend className="mb-1.5 text-sm font-medium">{t.bookings.arrivalWindow}</legend>
      ) : (
        <legend className="sr-only">{t.bookings.freeTimes}</legend>
      )}
      {slots.map((slot) => (
        <button
          key={slot.startsAt}
          type="button"
          aria-pressed={slot.startsAt === value}
          onClick={() => onChange(slot.startsAt, slot.employeeIds)}
          className={cx(
            "rounded-md border px-2.5 py-1 text-sm tabular-nums",
            slot.startsAt === value
              ? "border-brand bg-brand text-white"
              : "border-line bg-white hover:border-brand",
          )}
        >
          {windowMs
            ? formatTimeRange(
                slot.startsAt,
                new Date(Date.parse(slot.startsAt) + windowMs).toISOString(),
                locale,
              )
            : formatTime(slot.startsAt, locale)}
        </button>
      ))}
    </fieldset>
  );
}

/** The bookings of one calendar entry to choose between; `current` is the one shown. */
function BookingSwitcher({
  bookings,
  current,
  disabled,
  onChange,
}: {
  bookings: BookingView[];
  current: BookingView;
  disabled: boolean;
  onChange: (bookingId: string) => void;
}) {
  const { t, locale } = useI18n();
  const list = useRef<HTMLUListElement>(null);
  const wasDisabled = useRef(disabled);
  // Saving a change disables the row and removes the button that was pressed, which drops the focus.
  useEffect(() => {
    if (wasDisabled.current && !disabled)
      list.current?.querySelector<HTMLElement>("[aria-current]")?.focus();
    wasDisabled.current = disabled;
  }, [disabled]);
  const dayOf = (booking: BookingView) => osloDateOf(new Date(booking.startsAt));
  const [first] = bookings;
  const sameDay = bookings.every((b) => first && dayOf(b) === dayOf(first));
  const sameTime = bookings.every(
    (b) => b.startsAt === first?.startsAt && b.endsAt === first.endsAt,
  );
  return (
    <ul
      ref={list}
      className="max-h-48 space-y-1 overflow-y-auto border-b border-line pb-3 sm:max-h-[60vh] sm:border-r sm:border-b-0 sm:pr-3 sm:pb-0"
    >
      {bookings.map((booking) => (
        <li key={booking.id}>
          <button
            type="button"
            aria-current={booking.id === current.id || undefined}
            disabled={disabled}
            onClick={() => onChange(booking.id)}
            className={cx(
              "block w-full rounded-lg px-3 py-2 text-left",
              booking.id === current.id ? "bg-brand-soft" : "hover:bg-canvas",
            )}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">{booking.customer.name}</span>
              <Badge tone={statusTone[booking.status]}>{t.bookings.statuses[booking.status]}</Badge>
            </span>
            <span className="block text-xs wrap-anywhere text-ink-soft">
              {booking.address || booking.service.name}
            </span>
            {!sameTime && (
              <span className="block text-xs tabular-nums text-ink-soft">
                {!sameDay && `${formatCalendarDate(dayOf(booking), locale)}, `}
                {formatTimeRange(booking.startsAt, booking.endsAt, locale)}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A booking's details, the changes its status allows, and moving it to another time. Several
 * bookings are listed beside the details to switch between, and stay open after a change.
 */
export function BookingDialog({
  siteId,
  bookings,
  setup,
  onClose,
}: {
  siteId: string;
  /** The bookings as they were when the dialog opened, the one to show first at the start. */
  bookings: [BookingView, ...BookingView[]];
  setup: BookingSetup | undefined;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const actions = useBookingActions(siteId);
  const dateId = useFieldId();
  const employeeId = useFieldId();
  const [items, setItems] = useState<BookingView[]>(bookings);
  const [currentId, setCurrentId] = useState(bookings[0].id);
  const booking = items.find((b) => b.id === currentId) ?? bookings[0];
  const several = bookings.length > 1;
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState("");
  const [employee, setEmployee] = useState("");
  const [startsAt, setStartsAt] = useState<string | null>(null);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const slots = useSlots(
    siteId,
    moving && booking.service.id && date
      ? {
          serviceId: booking.service.id,
          employeeId: employee || undefined,
          from: date,
          to: date,
          except: booking.id,
        }
      : null,
  );
  const show = (bookingId: string) => {
    setMoving(false);
    setStartsAt(null);
    setNotify(true);
    setCurrentId(bookingId);
  };
  const run = async (change: Parameters<typeof actions.update>[1]) => {
    setBusy(true);
    try {
      const updated = await actions.update(booking.id, { ...change, notify });
      toast.show({ tone: "success", message: t.bookings.changed });
      if (several) {
        setItems((all) => all.map((b) => (b.id === updated.id ? updated : b)));
        show(updated.id);
      } else {
        onClose();
      }
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      setBusy(false);
    }
  };
  /** Stays open: asking for feedback is no step in handling the booking. */
  const changeFeedback = async (action: () => Promise<BookingView>, message?: string) => {
    setBusy(true);
    try {
      const updated = await action();
      setItems((all) => all.map((b) => (b.id === updated.id ? updated : b)));
      if (message) toast.show({ tone: "success", message });
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      setBusy(false);
    }
  };
  const feedback = feedbackChoices(booking, setup, new Date());
  const optedOut = booking.customer.feedbackOptOut;
  const employees =
    setup?.employees.filter(
      (e) => e.active && booking.service.id && e.serviceIds.includes(booking.service.id),
    ) ?? [];
  const offered = nextStatuses(booking, new Date());
  const startMoving = () => {
    setStartsAt(null);
    setDate(osloDateOf(new Date(booking.startsAt)));
    const current = employees.find((e) => e.id === booking.employee.id);
    setEmployee(current?.id ?? employees[0]?.id ?? "");
    setMoving(true);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={
        several
          ? `${bookings[0].employee.name} · ${t.bookings.bookingCount(bookings.length)}`
          : booking.customer.name
      }
      size={several ? "lg" : "md"}
      closeLabel={t.common.close}
      footer={
        moving ? (
          <>
            <Button onClick={() => setMoving(false)}>{t.common.cancel}</Button>
            <Button
              variant="primary"
              disabled={!startsAt || !employee || busy}
              onClick={() => startsAt && employee && void run({ startsAt, employeeId: employee })}
            >
              {t.bookings.moveHere}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>{t.common.close}</Button>
        )
      }
    >
      <div className={cx(several && "grid gap-4 sm:grid-cols-[16rem_minmax(0,1fr)]")}>
        {several && (
          <BookingSwitcher bookings={items} current={booking} disabled={busy} onChange={show} />
        )}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone[booking.status]}>{t.bookings.statuses[booking.status]}</Badge>
            <span className="text-sm text-ink-soft">{t.bookings.sources[booking.source]}</span>
          </div>
          {booking.mailProblems.map((problem) => (
            <Notice key={problem.to} tone="warn">
              {t.bookings.mailProblem[problem.status](t.bookings.mailTo[problem.to])}
            </Notice>
          ))}
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm wrap-anywhere">
            <dt className="text-ink-soft">
              {booking.arrivalWindow ? t.bookings.arrivalWindow : t.bookings.when}
            </dt>
            <dd>
              {formatCalendarDate(osloDateOf(new Date(booking.startsAt)), locale)},{" "}
              {formatTimeRange(booking.startsAt, booking.endsAt, locale)}
            </dd>
            <dt className="text-ink-soft">{t.bookings.service}</dt>
            <dd>{booking.service.name}</dd>
            <dt className="text-ink-soft">{t.bookings.employee}</dt>
            <dd>{booking.employee.name}</dd>
            <dt className="text-ink-soft">{t.bookings.customer}</dt>
            <dd>
              <Link
                to={`../customers?customer=${encodeURIComponent(booking.customer.id)}`}
                onClick={onClose}
                className="text-brand hover:underline"
              >
                {booking.customer.name}
              </Link>
              {[booking.customer.phone, booking.customer.email].filter(Boolean).map((v) => (
                <span key={v} className="block text-ink-soft">
                  {v}
                </span>
              ))}
            </dd>
            {(booking.given.name || booking.given.phone) && (
              <>
                <dt className="text-ink-soft">{t.bookings.given}</dt>
                <dd>{[booking.given.name, booking.given.phone].filter(Boolean).join(", ")}</dd>
              </>
            )}
            {booking.address && (
              <>
                <dt className="text-ink-soft">{t.bookings.address}</dt>
                <dd className="whitespace-pre-wrap">{booking.address}</dd>
              </>
            )}
            {booking.comment && (
              <>
                <dt className="text-ink-soft">{t.bookings.comment}</dt>
                <dd className="whitespace-pre-wrap">{booking.comment}</dd>
              </>
            )}
            {booking.consent && (
              <>
                <dt className="text-ink-soft">{t.bookings.consent}</dt>
                <dd>{booking.consent}</dd>
              </>
            )}
            {(booking.feedback || (booking.feedbackSentAt && !feedback.now)) && (
              <>
                <dt className="text-ink-soft">{t.bookings.feedback}</dt>
                <dd className="whitespace-pre-wrap">
                  {booking.feedback ? (
                    <>
                      <Rating value={booking.feedback.rating} />
                      {booking.feedback.comment && (
                        <span className="block">{booking.feedback.comment}</span>
                      )}
                    </>
                  ) : (
                    booking.feedbackSentAt &&
                    t.bookings.feedbackAsked(formatDateTime(booking.feedbackSentAt, locale))
                  )}
                </dd>
              </>
            )}
            {feedback.now && !optedOut && !moving && (
              <>
                <dt className="self-center text-ink-soft">{t.bookings.feedback}</dt>
                <dd className="max-sm:col-span-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void changeFeedback(
                        () => actions.askForFeedback(booking.id),
                        t.bookings.feedbackOnItsWay,
                      )
                    }
                  >
                    {t.bookings.askFeedbackNow}
                  </Button>
                </dd>
              </>
            )}
          </dl>
          {moving ? (
            <div className="space-y-3 border-t border-line pt-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <FieldShell id={dateId} label={t.bookings.date}>
                  <Input
                    id={dateId}
                    type="date"
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      setStartsAt(null);
                    }}
                  />
                </FieldShell>
                <FieldShell id={employeeId} label={t.bookings.employee}>
                  <Select
                    id={employeeId}
                    value={employee}
                    onChange={(e) => {
                      setEmployee(e.target.value);
                      setStartsAt(null);
                    }}
                  >
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </Select>
                </FieldShell>
              </div>
              <SlotPicker
                days={slots.data?.days}
                windowMs={
                  booking.arrivalWindow
                    ? Date.parse(booking.endsAt) - Date.parse(booking.startsAt)
                    : null
                }
                value={startsAt}
                loading={slots.isFetching}
                onChange={(value, free) => {
                  setStartsAt(value);
                  if (!free.includes(employee) && free[0]) setEmployee(free[0]);
                }}
              />
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              {offered.map((status) => (
                <Button
                  key={status}
                  size="sm"
                  variant={
                    status === "confirmed"
                      ? "primary"
                      : status === "cancelled"
                        ? "danger"
                        : "secondary"
                  }
                  disabled={busy}
                  onClick={() => void run({ status })}
                >
                  {t.bookings.actions[status]}
                </Button>
              ))}
              {(booking.status === "requested" || booking.status === "confirmed") &&
                booking.service.id && (
                  <Button size="sm" disabled={busy} onClick={startMoving}>
                    {t.bookings.move}
                  </Button>
                )}
            </div>
          )}
          <div className="flex flex-col items-start gap-2.5 empty:hidden">
            {booking.customer.email && (moving || offered.length > 0) && (
              <Checkbox
                label={t.bookings.notify}
                checked={notify}
                onChange={(e) => setNotify(e.target.checked)}
              />
            )}
            {(feedback.later || feedback.now) && optedOut && !moving && (
              <p className="text-sm text-ink-soft">{t.bookings.feedbackOptOut}</p>
            )}
            {feedback.later && !optedOut && !moving && (
              <Checkbox
                label={t.bookings.askFeedback}
                checked={booking.askFeedback}
                disabled={busy}
                onChange={(e) => {
                  const askFeedback = e.target.checked;
                  void changeFeedback(() => actions.update(booking.id, { askFeedback }));
                }}
              />
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** Customers whose name, address or phone contain `q`, for choosing who a booking is for. */
function useCustomerSearch(siteId: string, q: string) {
  return useQuery({
    queryKey: ["customers", siteId, "search", q],
    queryFn: () => api.listCustomers(siteId, { q, limit: 8 }),
    enabled: q.trim().length >= 2,
    retry: false,
  });
}

/** Booking a customer in: a service, an employee, a day and a free time, for a known or new customer. */
export function NewBookingDialog({
  siteId,
  setup,
  open,
  onClose,
  customer: preset,
  date: initialDate,
}: {
  siteId: string;
  setup: BookingSetup | undefined;
  open: boolean;
  onClose: () => void;
  customer?: BookingContact;
  date?: string;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const actions = useBookingActions(siteId);
  const ids = {
    service: useFieldId(),
    employee: useFieldId(),
    date: useFieldId(),
    search: useFieldId(),
    name: useFieldId(),
    email: useFieldId(),
    phone: useFieldId(),
    address: useFieldId(),
    comment: useFieldId(),
  };
  const services = setup?.services.filter((s) => s.active) ?? [];
  const [serviceId, setServiceId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [date, setDate] = useState(initialDate ?? todayInNorway());
  const [slot, setSlot] = useState<{ startsAt: string; employeeIds: string[] } | null>(null);
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<BookingContact | null>(null);
  const [contact, setContact] = useState({ name: "", email: "", phone: "" });
  const [address, setAddress] = useState("");
  const [comment, setComment] = useState("");
  const [askFeedback, setAskFeedback] = useState(true);
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const service = services.find((s) => s.id === serviceId) ?? services[0];
  const employees =
    setup?.employees.filter((e) => e.active && service && e.serviceIds.includes(service.id)) ?? [];
  const slots = useSlots(
    siteId,
    open && service
      ? { serviceId: service.id, employeeId: employeeId || undefined, from: date, to: date }
      : null,
  );
  const found = useCustomerSearch(siteId, search);
  const customer = preset ?? chosen;
  const reset = () => {
    setSlot(null);
    setSearch("");
    setChosen(null);
    setContact({ name: "", email: "", phone: "" });
    setAddress("");
    setComment("");
    setAskFeedback(true);
    setNotify(true);
  };
  const close = () => {
    reset();
    onClose();
  };
  const ready = Boolean(service && slot && (customer || contact.name.trim()));
  const save = async () => {
    if (!service || !slot) return;
    const employee = employeeId || slot.employeeIds[0];
    if (!employee) return;
    setSaving(true);
    try {
      const email = contact.email.trim();
      const phone = contact.phone.trim();
      await actions.create({
        serviceId: service.id,
        employeeId: employee,
        startsAt: slot.startsAt,
        ...(address.trim() && { address: address.trim() }),
        ...(comment.trim() && { comment: comment.trim() }),
        askFeedback,
        notify,
        ...(customer
          ? { customerId: customer.id }
          : {
              customer: {
                name: contact.name.trim(),
                ...(email && { email }),
                ...(phone && { phone }),
              },
            }),
      });
      toast.show({ tone: "success", message: t.bookings.booked });
      close();
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t.bookings.newBooking}
      size="lg"
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={close}>{t.common.cancel}</Button>
          <Button variant="primary" disabled={!ready || saving} onClick={() => void save()}>
            {saving ? t.common.saving : t.bookings.book}
          </Button>
        </>
      }
    >
      {services.length === 0 ? (
        <Notice tone="warn">{t.bookings.noServices}</Notice>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <FieldShell id={ids.service} label={t.bookings.service}>
              <Select
                id={ids.service}
                value={service?.id ?? ""}
                onChange={(e) => {
                  setServiceId(e.target.value);
                  setEmployeeId("");
                  setSlot(null);
                }}
              >
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {t.bookings.serviceOption(s.name, s.durationMinutes)}
                  </option>
                ))}
              </Select>
            </FieldShell>
            <FieldShell id={ids.employee} label={t.bookings.employee}>
              <Select
                id={ids.employee}
                value={employeeId}
                onChange={(e) => {
                  setEmployeeId(e.target.value);
                  setSlot(null);
                }}
              >
                <option value="">{t.bookings.anyone}</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </FieldShell>
            <FieldShell id={ids.date} label={t.bookings.date}>
              <Input
                id={ids.date}
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setSlot(null);
                }}
              />
            </FieldShell>
          </div>
          <SlotPicker
            days={slots.data?.days}
            windowMs={service?.arrivalWindowCapacity ? service.durationMinutes * 60_000 : null}
            value={slot?.startsAt ?? null}
            loading={slots.isFetching}
            onChange={(startsAt, employeeIds) => setSlot({ startsAt, employeeIds })}
          />
          {slot && !employeeId && (
            <p className="text-sm text-ink-soft">
              {t.bookings.assignedTo(
                employees.find((e) => e.id === slot.employeeIds[0])?.name ?? "",
              )}
            </p>
          )}
          <div className="space-y-3 border-t border-line pt-4">
            <h3 className="text-sm font-semibold">{t.bookings.customer}</h3>
            {customer ? (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-canvas px-3 py-2 text-sm">
                <span>
                  <span className="font-medium">{customer.name}</span>
                  {customer.email && <span className="ml-2 text-ink-soft">{customer.email}</span>}
                </span>
                {!preset && (
                  <Button size="sm" variant="ghost" onClick={() => setChosen(null)}>
                    {t.bookings.otherCustomer}
                  </Button>
                )}
              </div>
            ) : (
              <>
                <FieldShell id={ids.search} label={t.bookings.findCustomer}>
                  <Input
                    id={ids.search}
                    type="search"
                    value={search}
                    placeholder={t.bookings.findPlaceholder}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </FieldShell>
                {(found.data?.items.length ?? 0) > 0 && (
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {found.data?.items.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => setChosen(c)}
                          className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-canvas"
                        >
                          <span className="font-medium">{c.name}</span>
                          <span className="truncate text-ink-soft">{c.email ?? c.phone}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-ink-soft">{t.bookings.orNewCustomer}</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <FieldShell id={ids.name} label={t.customers.name} required>
                    <Input
                      id={ids.name}
                      value={contact.name}
                      onChange={(e) => setContact({ ...contact, name: e.target.value })}
                    />
                  </FieldShell>
                  <FieldShell id={ids.email} label={t.customers.email}>
                    <Input
                      id={ids.email}
                      type="email"
                      value={contact.email}
                      onChange={(e) => setContact({ ...contact, email: e.target.value })}
                    />
                  </FieldShell>
                  <FieldShell id={ids.phone} label={t.customers.phone}>
                    <Input
                      id={ids.phone}
                      type="tel"
                      value={contact.phone}
                      onChange={(e) => setContact({ ...contact, phone: e.target.value })}
                    />
                  </FieldShell>
                </div>
              </>
            )}
            <FieldShell id={ids.address} label={t.bookings.address}>
              <Input
                id={ids.address}
                value={address}
                maxLength={300}
                onChange={(e) => setAddress(e.target.value)}
              />
            </FieldShell>
            <FieldShell id={ids.comment} label={t.bookings.comment}>
              <Textarea
                id={ids.comment}
                value={comment}
                maxLength={1000}
                className="min-h-16"
                onChange={(e) => setComment(e.target.value)}
              />
            </FieldShell>
            {(customer?.email || contact.email.trim()) && (
              <div className="flex flex-col items-start gap-2.5">
                <Checkbox
                  label={t.bookings.notify}
                  checked={notify}
                  onChange={(e) => setNotify(e.target.checked)}
                />
                {setup?.settings.feedbackEnabled && (
                  <Checkbox
                    label={t.bookings.askFeedback}
                    checked={askFeedback}
                    onChange={(e) => setAskFeedback(e.target.checked)}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** Time off of one employee or the whole business, from one day and time to another. */
export function TimeOffDialog({
  siteId,
  setup,
  open,
  onClose,
  date: initialDate,
}: {
  siteId: string;
  setup: BookingSetup | undefined;
  open: boolean;
  onClose: () => void;
  date?: string;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const actions = useBookingActions(siteId);
  const ids = {
    employee: useFieldId(),
    fromDate: useFieldId(),
    fromTime: useFieldId(),
    toDate: useFieldId(),
    toTime: useFieldId(),
    note: useFieldId(),
  };
  const day = initialDate ?? todayInNorway();
  const [employeeId, setEmployeeId] = useState("");
  const [from, setFrom] = useState({ date: day, time: "00:00" });
  const [to, setTo] = useState({ date: day, time: "24:00" });
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;
  const valid =
    Boolean(from.date && to.date) &&
    clock.test(from.time) &&
    clock.test(to.time) &&
    osloInstant(from.date, minutesOf(from.time)) < osloInstant(to.date, minutesOf(to.time));
  const save = async () => {
    setSaving(true);
    try {
      await actions.addBlock({
        employeeId: employeeId || null,
        startsAt: osloInstant(from.date, minutesOf(from.time)).toISOString(),
        endsAt: osloInstant(to.date, minutesOf(to.time)).toISOString(),
        ...(note.trim() && { note: note.trim() }),
      });
      toast.show({ tone: "success", message: t.bookings.timeOffAdded });
      setNote("");
      onClose();
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t.bookings.timeOff}
      size="sm"
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" disabled={!valid || saving} onClick={() => void save()}>
            {t.common.save}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FieldShell id={ids.employee} label={t.bookings.timeOffFor}>
          <Select
            id={ids.employee}
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
          >
            <option value="">{t.bookings.wholeBusiness}</option>
            {setup?.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </FieldShell>
        <div className="grid grid-cols-2 gap-3">
          <FieldShell id={ids.fromDate} label={t.bookings.fromDate}>
            <Input
              id={ids.fromDate}
              type="date"
              value={from.date}
              onChange={(e) => setFrom({ ...from, date: e.target.value })}
            />
          </FieldShell>
          <FieldShell id={ids.fromTime} label={t.bookings.fromTime}>
            <Input
              id={ids.fromTime}
              value={from.time}
              inputMode="numeric"
              maxLength={5}
              onChange={(e) => setFrom({ ...from, time: e.target.value.trim() })}
            />
          </FieldShell>
          <FieldShell id={ids.toDate} label={t.bookings.toDate}>
            <Input
              id={ids.toDate}
              type="date"
              value={to.date}
              onChange={(e) => setTo({ ...to, date: e.target.value })}
            />
          </FieldShell>
          <FieldShell id={ids.toTime} label={t.bookings.toTime}>
            <Input
              id={ids.toTime}
              value={to.time}
              inputMode="numeric"
              maxLength={5}
              onChange={(e) => setTo({ ...to, time: e.target.value.trim() })}
            />
          </FieldShell>
        </div>
        <FieldShell id={ids.note} label={t.bookings.note}>
          <Input
            id={ids.note}
            value={note}
            maxLength={200}
            placeholder={t.bookings.notePlaceholder}
            onChange={(e) => setNote(e.target.value)}
          />
        </FieldShell>
      </div>
    </Dialog>
  );
}
