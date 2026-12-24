import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type DataSourceDetail,
  deleteDataSource,
  getDataSource,
  listDataSources,
  refreshDataSource,
  saveDataSource,
  saveDataSourceInputSchema,
} from "../../services/data-sources";
import { siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";

const slug = saveDataSourceInputSchema.shape.slug.describe(
  "The data source's slug: sections refer to it in dataRef values ({ source: '<slug>', path }) and custom sections read it with useData('<slug>').",
);

/** The largest value a tool answers in full, as JSON; larger ones come back cut, with their fields. */
const MAX_VALUE_CHARS = 16_000;

const dataSourceOutput = z.looseObject({
  dataSource: z.looseObject({ slug: z.string(), revision: z.number() }),
});

/** The detail with its value cut to fit a reply; `fields` lists every value a dataRef can point to. */
function compact(source: DataSourceDetail) {
  const json = JSON.stringify(source.value);
  if (json.length <= MAX_VALUE_CHARS) return source;
  return { ...source, value: `${json.slice(0, MAX_VALUE_CHARS)}…`, valueTruncated: true };
}

function summary(source: DataSourceDetail): string {
  const state = source.error
    ? `the last fetch failed (${source.error.reason})`
    : `${source.fields.length} values`;
  return `Data source ${source.slug} (${source.url}), revision ${source.revision}: ${state}.`;
}

export function registerDataSourceTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_list_data_sources",
    {
      title: "List data sources",
      description:
        "The site's data sources: public JSON addresses whose values sections show and keep up to date. Each with its address, refresh interval, revision and when it was last fetched or why that failed.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ dataSources: z.array(z.looseObject({ slug: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const dataSources = await listDataSources(deps, principal, site);
      return { summary: `${dataSources.length} data sources`, data: { dataSources } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_data_source",
    {
      title: "Get a data source",
      description:
        "One data source with its current value, fields (every value a dataRef can point to: { path, type, example }) and the sections and custom section types that use it. A large value comes back cut (valueTruncated); fields still lists its values.",
      input: z.strictObject({ siteId, slug }),
      output: dataSourceOutput,
      annotations: annotations.read,
    },
    async ({ siteId: site, slug: name }) => {
      const dataSource = await getDataSource(deps, principal, site, name);
      return { summary: summary(dataSource), data: { dataSource: compact(dataSource) } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_save_data_source",
    {
      title: "Save a data source",
      description:
        "Creates or replaces a data source: a public http(s) address answering JSON to a GET, read again every refreshSeconds. The address is fetched first; one that is not public is refused with url_not_allowed, one that does not answer JSON within the limits with fetch_failed, both with details.reason. Returns the value and its fields. Show its values with the keyFigures section type (dataRef fields) or a custom section (dataSources, useData).",
      input: z.strictObject({
        siteId,
        slug,
        name: saveDataSourceInputSchema.shape.name.describe(
          "A name for the site's editors, such as Booking statistics.",
        ),
        url: saveDataSourceInputSchema.shape.url.describe(
          "The address, such as https://example.com/api/pool. No credentials; it is fetched without headers or keys.",
        ),
        refreshSeconds: saveDataSourceInputSchema.shape.refreshSeconds.describe(
          "How often the value is read again, 60 to 86400 seconds; 300 when absent.",
        ),
        revision: saveDataSourceInputSchema.shape.revision.describe(
          "The revision you replace, from forge_get_data_source or the last save; leave it out to create the source.",
        ),
      }),
      output: dataSourceOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, ...input }) => {
      const dataSource = await saveDataSource(deps, principal, site, input);
      return {
        summary: `Saved ${summary(dataSource)}`,
        data: { dataSource: compact(dataSource) },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_refresh_data_source",
    {
      title: "Read a data source again",
      description:
        "Fetches the data source's address now instead of at its next refresh, and answers it like forge_get_data_source. Use it after the address got new values or was repaired. Sites read a source again by themselves every refreshSeconds. Needs sites:write.",
      input: z.strictObject({ siteId, slug }),
      output: dataSourceOutput,
      annotations: { ...annotations.update, openWorldHint: true },
    },
    async ({ siteId: site, slug: name }) => {
      const dataSource = await refreshDataSource(deps, principal, site, name);
      return {
        summary: `Read again: ${summary(dataSource)}`,
        data: { dataSource: compact(dataSource) },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_data_source",
    {
      title: "Delete a data source",
      description:
        "Deletes a data source. Sections still bound to it become dangling_data_ref issues that block publishing: forge_get_data_source lists them under usages.",
      input: z.strictObject({ siteId, slug }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, slug: name }) => {
      await deleteDataSource(deps, principal, site, name);
      return { summary: `Deleted the data source ${name}.`, data: { deleted: name } };
    },
  );
}
