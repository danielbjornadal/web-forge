import { nb } from "./nb";
import type { LocaleFormat } from "./types";

export const nn: LocaleFormat = {
  ...nb,
  weekdays: {
    long: ["måndag", "tysdag", "onsdag", "torsdag", "fredag", "laurdag", "sundag"],
    short: ["mån.", "tys.", "ons.", "tor.", "fre.", "lau.", "sun."],
  },
};
