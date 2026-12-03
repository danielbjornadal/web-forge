import { type LocaleFormat, NBSP } from "./types";

const symbols: Record<string, string> = { GBP: "£", EUR: "€", USD: "US$" };

export const en: LocaleFormat = {
  weekdays: {
    long: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    short: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  },
  months: {
    long: [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
  date: (day, month, year) => `${day} ${month}${year === undefined ? "" : ` ${year}`}`,
  weekdaySeparator: " ",
  dateTimeSeparator: " ",
  decimal: ".",
  group: ",",
  minus: "-",
  price: (amount, currency) => {
    const symbol = symbols[currency];
    return symbol ? `${symbol}${amount}` : `${currency}${NBSP}${amount}`;
  },
};
