/** No-break space, which keeps a number and its unit or group of digits on one line. */
export const NBSP = "\u00a0";

type Seven = readonly [string, string, string, string, string, string, string];
type Twelve = readonly [...Seven, string, string, string, string, string];

/**
 * How one language writes dates, numbers and prices. Dates put the day first and times use
 * the 24-hour clock in every language.
 */
export type LocaleFormat = {
  /** Monday first. */
  weekdays: { long: Seven; short: Seven };
  /** January first, in the form a date takes (`30 października`). */
  months: { long: Twelve; short: Twelve };
  /** A written-out date from its day and month name, with the year when given: `30. oktober 2026`. */
  date: (day: number, month: string, year?: number) => string;
  /** Between the weekday and a written-out date: `fredag 30. oktober`, `Freitag, 30. Oktober`. */
  weekdaySeparator: string;
  /** Between a date and a time: `30.10.2026 kl. 14:30`. */
  dateTimeSeparator: string;
  decimal: string;
  /** Groups thousands: `1 234`, `1,234`, `1.234`. */
  group: string;
  minus: string;
  /** An amount, its number formatted already, with its currency: `kr 1 234`, `1.234 €`. */
  price: (amount: string, currency: string) => string;
};
