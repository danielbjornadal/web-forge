import { type LocaleFormat, NBSP } from "./types";

const norwegianMonths: LocaleFormat["months"] = {
  long: [
    "januar",
    "februar",
    "mars",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "desember",
  ],
  short: [
    "jan.",
    "feb.",
    "mars",
    "apr.",
    "mai",
    "juni",
    "juli",
    "aug.",
    "sep.",
    "okt.",
    "nov.",
    "des.",
  ],
};

const norwegianNumbers = { decimal: ",", group: NBSP, minus: "−" };

const norwegianPrice = (amount: string, currency: string) =>
  currency === "NOK" ? `kr${NBSP}${amount}` : `${amount}${NBSP}${currency}`;

export const nb: LocaleFormat = {
  weekdays: {
    long: ["mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag", "søndag"],
    short: ["man.", "tir.", "ons.", "tor.", "fre.", "lør.", "søn."],
  },
  months: norwegianMonths,
  date: (day, month, year) => `${day}. ${month}${year === undefined ? "" : ` ${year}`}`,
  weekdaySeparator: " ",
  dateTimeSeparator: " kl. ",
  ...norwegianNumbers,
  price: norwegianPrice,
};
