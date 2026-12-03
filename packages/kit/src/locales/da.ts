import { type LocaleFormat, NBSP } from "./types";

export const da: LocaleFormat = {
  weekdays: {
    long: ["mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag", "søndag"],
    short: ["man.", "tirs.", "ons.", "tors.", "fre.", "lør.", "søn."],
  },
  months: {
    long: [
      "januar",
      "februar",
      "marts",
      "april",
      "maj",
      "juni",
      "juli",
      "august",
      "september",
      "oktober",
      "november",
      "december",
    ],
    short: [
      "jan.",
      "feb.",
      "mar.",
      "apr.",
      "maj",
      "jun.",
      "jul.",
      "aug.",
      "sep.",
      "okt.",
      "nov.",
      "dec.",
    ],
  },
  date: (day, month, year) => `${day}. ${month}${year === undefined ? "" : ` ${year}`}`,
  weekdaySeparator: " ",
  dateTimeSeparator: " kl. ",
  decimal: ",",
  group: ".",
  minus: "-",
  price: (amount, currency) =>
    `${amount}${NBSP}${currency === "DKK" ? "kr." : currency === "EUR" ? "€" : currency}`,
};
