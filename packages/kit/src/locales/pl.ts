import { type LocaleFormat, NBSP } from "./types";

export const pl: LocaleFormat = {
  weekdays: {
    long: ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota", "niedziela"],
    short: ["pon.", "wt.", "śr.", "czw.", "pt.", "sob.", "niedz."],
  },
  months: {
    long: [
      "stycznia",
      "lutego",
      "marca",
      "kwietnia",
      "maja",
      "czerwca",
      "lipca",
      "sierpnia",
      "września",
      "października",
      "listopada",
      "grudnia",
    ],
    short: ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"],
  },
  date: (day, month, year) => `${day} ${month}${year === undefined ? "" : ` ${year}`}`,
  weekdaySeparator: ", ",
  dateTimeSeparator: ", ",
  decimal: ",",
  group: NBSP,
  minus: "-",
  price: (amount, currency) =>
    `${amount}${NBSP}${currency === "PLN" ? "zł" : currency === "EUR" ? "€" : currency}`,
};
