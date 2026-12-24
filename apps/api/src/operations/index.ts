import { collectionOperations } from "./collections";
import { customSectionOperations } from "./custom-sections";
import { customerOperations } from "./customers";
import { dataSourceOperations } from "./data-sources";
import { domainOperations } from "./domains";
import { memberOperations } from "./members";
import { messageOperations } from "./messages";
import type { Operation } from "./operation";
import { pageOperations } from "./pages";
import { publishingOperations } from "./publishing";
import { sectionTypeOperations } from "./section-types";
import { siteOperations } from "./sites";
import { translationOperations } from "./translations";

/** The defined functions by area, as agents see them listed. */
export const areas: Readonly<Record<string, readonly Operation[]>> = {
  Sites: siteOperations,
  "Templates and section types": sectionTypeOperations,
  "Pages and sections": pageOperations,
  Translations: translationOperations,
  Publishing: publishingOperations,
  Domains: domainOperations,
  Collections: collectionOperations,
  "Custom sections": customSectionOperations,
  "Data sources": dataSourceOperations,
  "Members and claim links": memberOperations,
  "Contact form messages": messageOperations,
  Customers: customerOperations,
};

/** Every defined function; their routes are matched in this order. */
export const operations: readonly Operation[] = Object.values(areas).flat();
