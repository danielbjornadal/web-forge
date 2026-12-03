import { useQuery } from "@tanstack/react-query";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";

export function useDataSources(siteId: string) {
  return useQuery({
    queryKey: ["dataSources", siteId],
    queryFn: () => api.listDataSources(siteId),
  });
}

/** One data source with its value and fields; nothing is fetched without a slug. */
export function useDataSource(siteId: string, slug: string) {
  return useQuery({
    queryKey: ["dataSource", siteId, slug],
    queryFn: () => api.getDataSource(siteId, slug),
    enabled: slug !== "",
  });
}

/** Why a data source could not be saved or read, as the key of its message. */
export type DataSourceProblem =
  | "address"
  | "status"
  | "timeout"
  | "too_large"
  | "not_json"
  | "unreachable"
  | "limit"
  | "conflict"
  | "unknown";

const fetchReasons = new Set<DataSourceProblem>([
  "status",
  "timeout",
  "too_large",
  "not_json",
  "unreachable",
]);

/** The message key of a fetch failure's `reason`, as the API reports it on a save or a source. */
export function problemOf(code: string, reason: string | undefined): DataSourceProblem {
  if (code === "url_not_allowed") return "address";
  if (code === "fetch_failed")
    return fetchReasons.has(reason as DataSourceProblem)
      ? (reason as DataSourceProblem)
      : "unreachable";
  return "unknown";
}

/** The message key for a refused save. */
export function saveProblem(error: unknown): DataSourceProblem {
  if (!isApiError(error)) return "unknown";
  const reason = (error.details as { reason?: string } | undefined)?.reason;
  if (error.code === "conflict" && reason === "too_many_data_sources") return "limit";
  if (error.code === "revision_conflict") return "conflict";
  return problemOf(error.code, reason);
}

/** A slug for a new source from its name, not one of `taken`: `Booking statistics` gives `booking-statistics`. */
export function slugFor(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/æ/g, "ae")
      .replace(/ø/g, "o")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50)
      .replace(/-+$/, "") || "data";
  let slug = base;
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`;
  return slug;
}
