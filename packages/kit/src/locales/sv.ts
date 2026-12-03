import { type LocaleFormat, NBSP } from "./types";

export const sv: LocaleFormat = {
  weekdays: {
    long: ["måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag", "söndag"],
    short: ["mån", "tis", "ons", "tors", "fre", "lör", "sön"],
  },
  months: {
    long: [
      "januari",
      "februari",
      "mars",
      "april",
      "maj",
      "juni",
      "juli",
      "augusti",
      "september",
      "oktober",
      "november",
      "december",
    ],
    short: [
      "jan.",
      "feb.",
      "mars",
      "apr.",
      "maj",
      "juni",
      "juli",
      "aug.",
      "sep.",
      "okt.",
      "nov.",
      "dec.",
    ],
  },
  date: (day, month, year) => `${day} ${month}${year === undefined ? "" : ` ${year}`}`,
  weekdaySeparator: " ",
  dateTimeSeparator: " kl. ",
  decimal: ",",
  group: NBSP,
  minus: "−",
  price: (amount, currency) =>
    `${amount}${NBSP}${currency === "SEK" ? "kr" : currency === "EUR" ? "€" : currency}`,
};
