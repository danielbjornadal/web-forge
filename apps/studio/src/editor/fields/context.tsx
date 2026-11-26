import { createContext, use } from "react";
import type { CollectionView, PageSummary } from "../../api/types";
import type { FieldErrors } from "../validation";

export type FieldFormContextValue = {
  siteId: string;
  pages: readonly Pick<PageSummary, "id" | "title" | "path">[];
  collections: readonly Pick<CollectionView, "id" | "name">[];
  errors: FieldErrors;
  /** A field to open and focus, by value path; `nonce` repeats a request for the same path. */
  focus: { path: string; nonce: number } | null;
};

export const FieldFormContext = createContext<FieldFormContextValue | null>(null);

export function useFieldForm(): FieldFormContextValue {
  const value = use(FieldFormContext);
  if (!value) throw new Error("Field widgets need a FieldFormContext");
  return value;
}

/** Errors of the field at `key` and of every value inside it. */
export function errorsWithin(errors: FieldErrors, key: string): string | undefined {
  if (errors[key]) return errors[key];
  const prefix = `${key}.`;
  for (const [path, message] of Object.entries(errors)) if (path.startsWith(prefix)) return message;
  return undefined;
}
