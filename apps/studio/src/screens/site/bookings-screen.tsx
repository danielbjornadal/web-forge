import { addDays, osloDateOf, osloMinutesOf } from "@forge/schema";
import { type ReactNode, useState } from "react";
import { useParams } from "react-router";
import type { BookingBlock, BookingEmployeeView, BookingView } from "../../api/types";
import { useMe } from "../../auth/session";
import { useI18n } from "../../i18n";
import { formatCalendarDate, formatTimeRange } from "../../i18n/format";
import { Button, IconButton } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import { Input } from "../../ui/field";
import { Badge, Card, EmptyState, Icon, Notice, PageHeader, Spinner } from "../../ui/misc";
import { Tabs } from "../../ui/tabs";
import { useToast } from "../../ui/toast";
import {
  BookingDialog,
  bookingFailure,
  NewBookingDialog,
  statusTone,
  TimeOffDialog,
} from "./booking-dialogs";
import {
  calendarGroups,
  dayRange,
  holdsTime,
  ownEmployee,
  todayInNorway,
  useBlocks,
  useBookingActions,
  useBookingSetup,
  useBookings,
} from "./bookings-data";
import { SiteScreen } from "./site-layout";

type View = "day" | "upcoming" | "requests";

/** Pixels per minute in the day view. */
const SCALE = 1.2;

function Column({
  date,
  employee,
  bookings,
  blocks,
  firstMinute,
  minutes,
  onOpen,
  onRemoveBlock,
}: {
  date: string;
  employee: BookingEmployeeView;
  bookings: BookingView[];
  blocks: BookingBlock[];
  firstMinute: number;
  minutes: number;
  onOpen: (booking: BookingView) => void;
  onRemoveBlock: (block: BookingBlock) => void;
}) {
  const { t, locale } = useI18n();
  const [selected, setSelected] = useState<string | null>(null);
  const groups = calendarGroups(bookings);
  const selection = groups.find(({ items }) => items[0].id === selected);
  /** Where something from `startIso` to `endIso` goes in the column, cut to the day shown. */
  const place = (startIso: string, endIso: string) => {
    const start = osloDateOf(new Date(startIso)) < date ? 0 : osloMinutesOf(new Date(startIso));
    const end = osloDateOf(new Date(endIso)) > date ? 24 * 60 : osloMinutesOf(new Date(endIso));
    const top = Math.max(0, start - firstMinute);
    const bottom = Math.min(end, firstMinute + minutes) - firstMinute;
    return { top: top * SCALE, height: Math.max(18, (bottom - top) * SCALE) };
  };
  return (
    <div className="min-w-44 flex-1">
      <div className="sticky top-0 border-b border-line bg-white px-2 py-1.5 text-sm font-medium">
        {employee.name}
      </div>
      <div className="relative" style={{ height: minutes * SCALE }}>
        {blocks.map((block) => {
          const { top, height } = place(block.startsAt, block.endsAt);
          return (
            <div
              key={block.id}
              className="absolute inset-x-1 flex items-start justify-between gap-1 rounded-md bg-[repeating-linear-gradient(45deg,var(--color-canvas),var(--color-canvas)_6px,white_6px,white_12px)] px-2 py-1 text-xs text-ink-soft ring-1 ring-line"
              style={{ top, height }}
            >
              <span>{block.note || t.bookings.timeOff}</span>
              <IconButton label={t.bookings.removeTimeOff} onClick={() => onRemoveBlock(block)}>
                <Icon name="trash" className="size-3.5" />
              </IconButton>
            </div>
          );
        })}
        {groups.map(({ items, endsAt }) => {
          const first = items[0];
          const { top, height } = place(first.startsAt, endsAt);
          const shared = items.length > 1;
          return (
            <button
              key={first.id}
              type="button"
              onClick={() => (shared ? setSelected(first.id) : onOpen(first))}
              className={cx(
                "absolute inset-x-1 flex flex-col overflow-hidden rounded-md px-2 py-1 text-left text-xs ring-1",
                items.some((b) => b.status === "requested")
                  ? "bg-warn-soft ring-warn/40"
                  : items.some((b) => holdsTime(b.status))
                    ? "bg-brand-soft ring-brand/30"
                    : "bg-canvas text-ink-soft line-through ring-line",
              )}
              style={{ top, height }}
            >
              <span className="font-medium">
                {shared ? t.bookings.bookingCount(items.length) : first.customer.name}
              </span>
              <span>
                {formatTimeRange(first.startsAt, endsAt, locale)}
                {items.every((b) => b.service.name === first.service.name) &&
                  ` · ${first.service.name}`}
              </span>
            </button>
          );
        })}
      </div>
      {selection && (
        <Dialog
          open
          onClose={() => setSelected(null)}
          closeLabel={t.common.close}
          title={`${employee.name} · ${t.bookings.bookingCount(selection.items.length)}`}
        >
          <BookingList
            bookings={selection.items}
            onOpen={(booking) => {
              setSelected(null);
              onOpen(booking);
            }}
          />
        </Dialog>
      )}
    </div>
  );
}

function DayView({
  siteId,
  date,
  employees,
  onOpen,
}: {
  siteId: string;
  date: string;
  employees: BookingEmployeeView[];
  onOpen: (booking: BookingView) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const range = dayRange(date);
  const bookings = useBookings(siteId, range, { allPages: true });
  const blocks = useBlocks(siteId, range);
  const actions = useBookingActions(siteId);
  if (bookings.isPending || blocks.isPending) return <Spinner label={t.common.loading} />;
  if (bookings.isError || blocks.isError)
    return <Notice tone="danger">{t.common.loadFailed}</Notice>;
  const shown = bookings.data.items.filter(
    (b) => b.status !== "cancelled" && b.status !== "declined",
  );
  const starts = shown.map((b) => osloMinutesOf(new Date(b.startsAt)));
  const ends = shown.map((b) => osloMinutesOf(new Date(b.endsAt)) || 24 * 60);
  const firstMinute = Math.floor(Math.min(8 * 60, ...starts) / 60) * 60;
  const lastMinute = Math.ceil(Math.max(18 * 60, ...ends) / 60) * 60;
  const minutes = lastMinute - firstMinute;
  const hours = Array.from({ length: minutes / 60 }, (_, i) => firstMinute / 60 + i);
  const removeBlock = async (block: BookingBlock) => {
    try {
      await actions.removeBlock(block.id);
      toast.show({ message: t.bookings.timeOffRemoved });
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    }
  };
  if (employees.length === 0) return <EmptyState>{t.bookings.noEmployees}</EmptyState>;
  return (
    <Card className="overflow-x-auto p-0">
      <div className="flex">
        <div className="w-14 shrink-0 border-r border-line">
          <div className="border-b border-line py-1.5 text-sm">&nbsp;</div>
          <div className="relative" style={{ height: minutes * SCALE }}>
            {hours.map((hour) => (
              <span
                key={hour}
                className="absolute right-2 -translate-y-2 text-xs tabular-nums text-ink-soft"
                style={{ top: (hour * 60 - firstMinute) * SCALE }}
              >
                {String(hour).padStart(2, "0")}:00
              </span>
            ))}
          </div>
        </div>
        <div
          className="flex flex-1 divide-x divide-line bg-[linear-gradient(var(--color-line)_1px,transparent_1px)]"
          style={{ backgroundSize: `100% ${60 * SCALE}px`, backgroundPosition: "0 33px" }}
        >
          {employees.map((employee) => (
            <Column
              key={employee.id}
              date={date}
              employee={employee}
              bookings={shown.filter((b) => b.employee.id === employee.id)}
              blocks={blocks.data.filter(
                (b) => b.employeeId === null || b.employeeId === employee.id,
              )}
              firstMinute={firstMinute}
              minutes={minutes}
              onOpen={onOpen}
              onRemoveBlock={(block) => void removeBlock(block)}
            />
          ))}
        </div>
      </div>
    </Card>
  );
}

/** Bookings by day, with the date heading each day. */
function BookingList({
  bookings,
  onOpen,
  quick,
}: {
  bookings: BookingView[];
  onOpen: (booking: BookingView) => void;
  quick?: (booking: BookingView) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const days = new Map<string, BookingView[]>();
  for (const booking of bookings) {
    const day = osloDateOf(new Date(booking.startsAt));
    days.set(day, [...(days.get(day) ?? []), booking]);
  }
  return (
    <div className="space-y-4">
      {[...days.entries()].map(([day, list]) => (
        <Card key={day} className="p-0">
          <h2 className="border-b border-line px-4 py-2 text-sm font-semibold">
            {formatCalendarDate(day, locale)}
          </h2>
          <ul className="divide-y divide-line">
            {list.map((booking) => (
              <li key={booking.id} className="flex items-center gap-3 px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => onOpen(booking)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span className="w-24 shrink-0 text-sm tabular-nums">
                    {formatTimeRange(booking.startsAt, booking.endsAt, locale)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {booking.customer.name}
                    </span>
                    <span className="block truncate text-xs text-ink-soft">
                      {booking.service.name} · {booking.employee.name}
                    </span>
                    {booking.address && (
                      <span className="block truncate text-xs text-ink-soft">
                        {booking.address}
                      </span>
                    )}
                  </span>
                  <Badge tone={statusTone[booking.status]}>
                    {t.bookings.statuses[booking.status]}
                  </Badge>
                </button>
                {quick?.(booking)}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

const UPCOMING_DAYS = 60;

export function BookingsScreen() {
  const { siteId = "" } = useParams();
  const { t, locale } = useI18n();
  const toast = useToast();
  const me = useMe();
  const setup = useBookingSetup(siteId);
  const actions = useBookingActions(siteId);
  const [view, setView] = useState<View>("day");
  const [date, setDate] = useState(todayInNorway);
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState<BookingView | null>(null);
  const [booking, setBooking] = useState(false);
  const [timeOff, setTimeOff] = useState(false);
  const today = todayInNorway();
  const upcomingRange = {
    from: dayRange(today).from,
    to: dayRange(addDays(today, UPCOMING_DAYS)).to,
  };
  const upcoming = useBookings(siteId, upcomingRange, { status: ["requested", "confirmed"] });
  const requests = useBookings(siteId, {}, { status: ["requested"] });
  const employees = setup.data?.employees.filter((e) => e.active) ?? [];
  const own = ownEmployee(employees, me.data?.user.email);
  const columns = mine && own ? [own] : employees;
  const answer = async (target: BookingView, status: "confirmed" | "declined") => {
    try {
      await actions.update(target.id, { status });
      toast.show({ tone: "success", message: t.bookings.changed });
    } catch (error) {
      toast.show({ tone: "error", message: bookingFailure(error, t) });
    }
  };
  const requestCount = requests.data?.total ?? 0;
  return (
    <SiteScreen wide>
      <PageHeader
        title={t.bookings.title}
        description={t.bookings.intro}
        actions={
          <>
            <Button onClick={() => setTimeOff(true)}>{t.bookings.addTimeOff}</Button>
            <Button variant="primary" icon={<Icon name="plus" />} onClick={() => setBooking(true)}>
              {t.bookings.newBooking}
            </Button>
          </>
        }
      />
      {setup.isPending ? (
        <Spinner label={t.common.loading} />
      ) : setup.isError ? (
        <Notice tone="danger">{t.common.loadFailed}</Notice>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs
              label={t.bookings.view}
              tabs={[
                { id: "day", label: t.bookings.views.day },
                { id: "upcoming", label: t.bookings.views.upcoming },
                {
                  id: "requests",
                  label:
                    requestCount > 0
                      ? t.bookings.views.requestsCount(requestCount)
                      : t.bookings.views.requests,
                },
              ]}
              value={view}
              onChange={setView}
            />
            {view === "day" && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => setDate(addDays(date, -1))}>
                  {t.bookings.previousDay}
                </Button>
                <Button size="sm" onClick={() => setDate(today)} disabled={date === today}>
                  {t.bookings.today}
                </Button>
                <Button size="sm" onClick={() => setDate(addDays(date, 1))}>
                  {t.bookings.nextDay}
                </Button>
                <Input
                  type="date"
                  aria-label={t.bookings.date}
                  value={date}
                  className="h-8 w-40"
                  onChange={(e) => e.target.value && setDate(e.target.value)}
                />
                {own && (
                  <Button size="sm" aria-pressed={mine} onClick={() => setMine(!mine)}>
                    {t.bookings.myCalendar}
                  </Button>
                )}
              </div>
            )}
          </div>
          {view === "day" && (
            <>
              <h2 className="text-base font-semibold">{formatCalendarDate(date, locale)}</h2>
              <DayView siteId={siteId} date={date} employees={columns} onOpen={setOpen} />
            </>
          )}
          {view === "upcoming" &&
            (upcoming.isPending ? (
              <Spinner label={t.common.loading} />
            ) : (upcoming.data?.items.length ?? 0) === 0 ? (
              <EmptyState>{t.bookings.noneUpcoming}</EmptyState>
            ) : (
              <BookingList bookings={upcoming.data?.items ?? []} onOpen={setOpen} />
            ))}
          {view === "requests" &&
            (requests.isPending ? (
              <Spinner label={t.common.loading} />
            ) : (requests.data?.items.length ?? 0) === 0 ? (
              <EmptyState>{t.bookings.noRequests}</EmptyState>
            ) : (
              <BookingList
                bookings={requests.data?.items ?? []}
                onOpen={setOpen}
                quick={(b) => (
                  <span className="flex shrink-0 gap-1.5">
                    <Button size="sm" variant="primary" onClick={() => void answer(b, "confirmed")}>
                      {t.bookings.actions.confirmed}
                    </Button>
                    <Button size="sm" onClick={() => void answer(b, "declined")}>
                      {t.bookings.actions.declined}
                    </Button>
                  </span>
                )}
              />
            ))}
        </div>
      )}
      <BookingDialog
        siteId={siteId}
        booking={open}
        setup={setup.data}
        onClose={() => setOpen(null)}
      />
      <NewBookingDialog
        key={booking ? `new-${date}` : "closed"}
        siteId={siteId}
        setup={setup.data}
        open={booking}
        date={date}
        onClose={() => setBooking(false)}
      />
      <TimeOffDialog
        key={timeOff ? `off-${date}` : "closed"}
        siteId={siteId}
        setup={setup.data}
        open={timeOff}
        date={date}
        onClose={() => setTimeOff(false)}
      />
    </SiteScreen>
  );
}
