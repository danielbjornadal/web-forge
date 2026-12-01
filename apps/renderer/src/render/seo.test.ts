import { validateSiteDocument } from "@forge/schema";
import { expect, it } from "vitest";
import { demoDocument } from "../../../../packages/db/src/seed/demo-content";
import { pageTitle } from "./seo";

const seeded = validateSiteDocument(demoDocument({ home: "page-home", about: "page-about" }));
if (!seeded.ok) throw new Error("The seeded document is invalid");

it.each<[string, string | undefined, string, string]>([
  [
    "Nilsen Elektro Installasjon AS",
    "%s | Nilsen Elektro",
    "Nilsen Elektro – elektriker i Mo i Rana",
    "Nilsen Elektro – elektriker i Mo i Rana",
  ],
  ["Nilsen Elektro Installasjon AS", "%s | Nilsen Elektro", "Hjem", "Hjem | Nilsen Elektro"],
  ["Nilsen Elektro Installasjon AS", "%s | Nilsen Elektro", "Om oss", "Om oss | Nilsen Elektro"],
  [
    "Zikk Zaks",
    "%s | Zikk Zaks frisør",
    "Zikk Zaks – dame- og herrefrisør i Mo i Rana",
    "Zikk Zaks – dame- og herrefrisør i Mo i Rana",
  ],
  ["Husfred AS", undefined, "HUSFRED AS – snekker i Mo", "HUSFRED AS – snekker i Mo"],
  ["Husfred AS", undefined, "Kontakt", "Kontakt | Husfred AS"],
  ["Elektro AS", "%s | Elektro", "Elektroinstallasjon i Mo", "Elektroinstallasjon i Mo | Elektro"],
])("titles a page of %s with template %s: %s", (name, titleTemplate, title, expected) => {
  const document = {
    ...seeded.document,
    site: { ...seeded.document.site, name, seo: titleTemplate ? { titleTemplate } : undefined },
  };
  expect(pageTitle(document, { id: "page", path: "/", title, sections: [] })).toBe(expected);
});
