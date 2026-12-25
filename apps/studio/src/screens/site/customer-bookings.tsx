import { osloDateOf } from "@forge/schema";
import { useState } from "react";
import type { BookingSetup, BookingStatus, BookingView } from "../../api/types";
import { useI18n } from "../../i18n";
import { formatCalendarDate, formatTimeRange } from "../../i18n/format";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Badge } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { BookingDialog, bookingFailure, statusTone } from "./booking-dialogs";
import { isUpcoming, quickStatuses, useBookingActions } from "./bookings-data";
import { Rating } from "./rating";

/** The previous bookings shown until all are asked for. */
const PREVIOUS_SHOWN = 5;

function BookingItem({
  booking,
  now,
  busy,
  brief,
  onOpen,
  onStatus,
}: {
  booking: BookingView;
  now: Date;
  busy: boolean;
  /** Cuts a long comment; the booking's details show all of it. */
  brief?: boolean;
  onOpen: () => void;
  onStatus: (status: BookingStatus) => void;
}) {
  const { t, locale } = useI18n();
  const statuses = quickStatuses(booking, now);
  return (
    <li className="overflow-hidden rounded-lg border border-line">
      <button
        type="button"
        onClick={onOpen}
        className="block w-full space-y-1 px-4 py-3 text-left text-sm hover:bg-canvas"
      >
        <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <span className="font-medium">
            {formatCalendarDate(osloDateOf(new Date(booking.startsAt)), locale)},{" "}
            {booking.arrivalWindow && (
              <span className="font-normal text-ink-soft lowercase">
                {t.bookings.arrivalWindow}{" "}
              </span>
            )}
            <span className="whitespace-nowrap tabular-nums">
              {formatTimeRange(booking.startsAt, booking.endsAt, locale)}
            </span>
          </span>
          <Badge tone={statusTone[booking.status]}>{t.bookings.statuses[booking.status]}</Badge>
        </span>
        <span className="block">
          {booking.service.name} · {booking.employee.name}
        </span>
        {booking.address && (
          <span className="block whitespace-pre-wrap wrap-anywhere">{booking.address}</span>
        )}
        {booking.comment && (
          <span
            className={cx(
              "whitespace-pre-wrap text-ink-soft wrap-anywhere",
              brief ? "line-clamp-2" : "block",
            )}
          >
            {booking.comment}
          </span>
        )}
        {booking.feedback && (
          <span className="block">
            <Rating value={booking.feedback.rating} />
          </span>
        )}
        {booking.mailProblems.length > 0 && (
          <span className="block">
            <Badge tone="warn">{t.bookings.mailNotSent}</Badge>
          </span>
        )}
      </button>
      {statuses.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-line px-4 py-2">
          {statuses.map((status) => (
            <Button
              key={status}
              size="sm"
              variant={status === "confirmed" ? "primary" : "secondary"}
              disabled={busy}
              onClick={() => onStatus(status)}
            >
              {t.bookings.actions[status]}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * A customer's bookings: those to come, soonest first, then the previous ones, latest first.
 * Each opens its details, and can be answered or closed where it is listed.
 */
export function CustomerBookings({
  siteId,
  bookings,
  setup,
}: {
  siteId: string;
  /** Latest first. */
  bookings: BookingView[];
  setup: BookingSetup | undefined;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const actions = useBookingActions(siteId);
  const [open, setOpen] = useState<BookingView | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const now = new Date();
  const upcoming = bookings.filter((b) => isUpcoming(b, now)).reverse();
  const previous = bookings.filter((b) => !isUpcoming(b, now));
  const shown = showAll ? previous : previous.slice(0, PREVIOUS_SHOWN);
  const setStatus = async (booking: BookingView, status: BookingStatus) => {
    setBusy(true);
    try {
      await actions.update(booking.id, { status });
      toast.show({ tone: "success", message: t.bookings.changed });
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    } finally {
      setBusy(false);
    }
  };
  const item = (booking: BookingView, brief: boolean) => (
    <BookingItem
      key={booking.id}
      booking={booking}
      now={now}
      busy={busy}
      brief={brief}
      onOpen={() => setOpen(booking)}
      onStatus={(status) => void setStatus(booking, status)}
    />
  );
  return (
    <>
      <section aria-label={t.customers.upcoming} className="space-y-2">
        <h3 className="text-sm font-semibold">
          {t.customers.upcoming}
          {upcoming.length > 0 && ` (${upcoming.length})`}
        </h3>
        {upcoming.length > 0 ? (
          <ul className="space-y-2">{upcoming.map((b) => item(b, false))}</ul>
        ) : (
          <p className="text-sm text-ink-soft">{t.bookings.noneUpcoming}</p>
        )}
      </section>
      {previous.length > 0 && (
        <section aria-label={t.customers.previous} className="space-y-2">
          <h3 className="text-sm font-semibold">
            {t.customers.previous} ({previous.length})
          </h3>
          <ul className="space-y-2">{shown.map((b) => item(b, true))}</ul>
          {shown.length < previous.length && (
            <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
              {t.customers.showAll(previous.length)}
            </Button>
          )}
        </section>
      )}
      {open && (
        <BookingDialog
          siteId={siteId}
          bookings={[open]}
          setup={setup}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
