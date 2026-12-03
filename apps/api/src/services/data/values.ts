import type { DataSourceDef, DataValue, DataValues, Issue } from "@forge/schema";
import type { DataFetcher } from "./fetcher";

/** Values a data source had before, by slug, with the address they were read from. */
export type KnownDataValues = Map<string, { url: string; value: DataValue }>;

/**
 * The value of each data source, fetched when due for the workspace `owner`. A source the
 * fetcher has no value for takes the one `fallback` knows for the same address (a published
 * snapshot's); without one it is an issue `data_source_unavailable` at `dataSources.<index>`.
 */
export async function readDataValues(
  fetcher: DataFetcher,
  sources: readonly DataSourceDef[],
  options: { owner: string; fallback?: () => Promise<KnownDataValues> },
): Promise<{ data: DataValues; issues: Issue[] }> {
  const { owner, fallback } = options;
  const reads = await Promise.all(
    sources.map((source) => fetcher.read(source.url, source.refreshSeconds, { owner })),
  );
  const data: DataValues = {};
  const issues: Issue[] = [];
  let known: KnownDataValues | undefined;
  for (const [index, source] of sources.entries()) {
    const read = reads[index];
    let value = read?.value;
    if (!value && fallback) {
      known ??= await fallback();
      const previous = known.get(source.slug);
      if (previous && previous.url === source.url) {
        value = previous.value;
        fetcher.remember(source.url, value, owner);
      }
    }
    if (value) data[source.slug] = value;
    else
      issues.push({
        path: ["dataSources", index],
        code: "data_source_unavailable",
        ...(read?.error && { reason: read.error.reason }),
        message: `The data source ${source.slug} has no value: ${read?.error?.message ?? "it has not been fetched"}`,
      });
  }
  return { data, issues };
}
