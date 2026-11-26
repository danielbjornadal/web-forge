import { type OpeningHours, type Weekday, weekdays } from "@forge/schema";
import type { FieldErrors } from "../../editor/validation";
import { useI18n } from "../../i18n";
import { formatCalendarDate } from "../../i18n/format";
import { Button, IconButton } from "../../ui/button";
import { Input } from "../../ui/field";
import { Icon } from "../../ui/misc";

type Interval = { opens: string; closes: string };

const MAX_INTERVALS = 4;

function Intervals({
  intervals,
  onChange,
  errors,
  prefix,
  label,
}: {
  intervals: Interval[];
  onChange: (intervals: Interval[]) => void;
  errors: FieldErrors;
  prefix: string;
  label: string;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-1.5">
      {intervals.length === 0 && <p className="py-2 text-sm text-ink-soft">{t.hours.closed}</p>}
      {intervals.map((interval, index) => {
        const error = errors[`${prefix}.${index}.opens`] ?? errors[`${prefix}.${index}.closes`];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: intervals have no id and keep their order
          <div key={index} className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={t.hours.opens(label)}
              value={interval.opens}
              placeholder="08:00"
              inputMode="numeric"
              maxLength={5}
              className="w-20 text-center tabular-nums"
              aria-invalid={error ? true : undefined}
              onChange={(e) =>
                onChange(
                  intervals.map((it, i) =>
                    i === index ? { ...it, opens: e.target.value.trim() } : it,
                  ),
                )
              }
            />
            <span aria-hidden="true">–</span>
            <Input
              aria-label={t.hours.closes(label)}
              value={interval.closes}
              placeholder="16:00"
              inputMode="numeric"
              maxLength={5}
              className="w-20 text-center tabular-nums"
              aria-invalid={error ? true : undefined}
              onChange={(e) =>
                onChange(
                  intervals.map((it, i) =>
                    i === index ? { ...it, closes: e.target.value.trim() } : it,
                  ),
                )
              }
            />
            <IconButton
              label={t.hours.removeInterval}
              onClick={() => onChange(intervals.filter((_, i) => i !== index))}
            >
              <Icon name="trash" />
            </IconButton>
            {error && <span className="text-xs text-danger">{t.hours.timeRule}</span>}
          </div>
        );
      })}
      {intervals.length < MAX_INTERVALS && (
        <button
          type="button"
          className="text-sm font-medium text-brand hover:underline"
          onClick={() =>
            onChange([
              ...intervals,
              intervals.length === 0
                ? { opens: "09:00", closes: "17:00" }
                : { opens: "", closes: "" },
            ])
          }
        >
          {intervals.length === 0 ? t.hours.setOpen : t.hours.addInterval}
        </button>
      )}
    </div>
  );
}

/** Opening hours per weekday, several intervals a day, and exceptions by date. */
export function OpeningHoursEditor({
  value,
  onChange,
  errors,
}: {
  value: OpeningHours;
  onChange: (value: OpeningHours) => void;
  errors: FieldErrors;
}) {
  const { t, locale } = useI18n();
  const exceptions = value.exceptions ?? [];
  const setDay = (day: Weekday, intervals: Interval[]) =>
    onChange({ ...value, weekly: { ...value.weekly, [day]: intervals } });
  const setExceptions = (next: NonNullable<OpeningHours["exceptions"]>) =>
    onChange({ ...value, exceptions: next });
  return (
    <div className="space-y-6">
      <div className="divide-y divide-line rounded-lg border border-line">
        {weekdays.map((day) => (
          <div key={day} className="grid grid-cols-[8rem_1fr] items-start gap-3 px-3 py-2">
            <span className="pt-2 text-sm font-medium">{t.hours.days[day]}</span>
            <Intervals
              label={t.hours.days[day]}
              intervals={value.weekly[day] ?? []}
              onChange={(intervals) => setDay(day, intervals)}
              errors={errors}
              prefix={`weekly.${day}`}
            />
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">{t.hours.exceptions}</h3>
        {exceptions.length === 0 && <p className="text-sm text-ink-soft">{t.hours.noExceptions}</p>}
        {exceptions.map((exception, index) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: exceptions have no id and keep their order
            key={index}
            className="space-y-2 rounded-lg border border-line p-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                aria-label={t.hours.date}
                value={exception.date}
                className="w-44"
                aria-invalid={errors[`exceptions.${index}.date`] ? true : undefined}
                onChange={(e) =>
                  setExceptions(
                    exceptions.map((ex, i) => (i === index ? { ...ex, date: e.target.value } : ex)),
                  )
                }
              />
              <span className="text-sm text-ink-soft">
                {exception.date ? formatCalendarDate(exception.date, locale) : ""}
              </span>
              <IconButton
                className="ml-auto"
                label={t.hours.removeException}
                onClick={() => setExceptions(exceptions.filter((_, i) => i !== index))}
              >
                <Icon name="trash" />
              </IconButton>
            </div>
            <Input
              aria-label={t.hours.note}
              placeholder={t.hours.notePlaceholder}
              value={exception.note ?? ""}
              maxLength={120}
              onChange={(e) =>
                setExceptions(
                  exceptions.map((ex, i) => {
                    if (i !== index) return ex;
                    const { note: _note, ...rest } = ex;
                    return e.target.value ? { ...rest, note: e.target.value } : rest;
                  }),
                )
              }
            />
            <Intervals
              label={exception.date}
              intervals={exception.intervals}
              onChange={(intervals) =>
                setExceptions(exceptions.map((ex, i) => (i === index ? { ...ex, intervals } : ex)))
              }
              errors={errors}
              prefix={`exceptions.${index}.intervals`}
            />
          </div>
        ))}
        <Button
          size="sm"
          icon={<Icon name="plus" />}
          onClick={() => setExceptions([...exceptions, { date: "", intervals: [] }])}
        >
          {t.hours.addException}
        </Button>
      </div>
    </div>
  );
}
