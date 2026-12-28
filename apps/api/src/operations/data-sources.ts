import { z } from "zod";
import {
  type DataSourceDetail,
  type DataSourceView,
  deleteDataSource,
  getDataSource,
  listDataSources,
  refreshDataSource,
  saveDataSource,
  saveDataSourceInputSchema,
} from "../services/data-sources";
import { siteId } from "./inputs";
import { operation, removal } from "./operation";

const dataSources = "/sites/:siteId/data-sources" as const;

const { slug, name, url, refreshSeconds, revision } = saveDataSourceInputSchema.shape;

const view: DataSourceView = {
  id: "3c4d5e6f-7081-4293-a4b5-c6d7e8f90a1b",
  slug: "bookings",
  name: "Bookings",
  url: "https://example.com/api/bookings",
  refreshSeconds: 300,
  revision: 1,
  fetchedAt: "2030-01-05T09:00:00.000Z",
  error: null,
  createdAt: "2030-01-05T09:00:00.000Z",
  updatedAt: "2030-01-05T09:00:00.000Z",
};

const detail: DataSourceDetail = {
  ...view,
  value: {},
  fields: [{ path: "today.free", type: "number", example: 4 }],
  usages: {
    sections: [{ pageId: "c1d8f7f6-…", pagePath: "/", sectionId: "tall" }],
    customSections: ["tavle"],
  },
};

/** Public JSON addresses whose values a site shows and keeps up to date. */
export const dataSourceOperations = [
  operation({
    name: "listDataSources",
    route: `GET ${dataSources}`,
    agents: "read",
    description:
      "The site's data sources: public JSON addresses whose values sections show and keep up to date. error is { code, reason, message } when the last fetch failed. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      dataSources: await listDataSources(deps, principal, input.siteId),
    }),
    example: { dataSources: [view] },
  }),
  operation({
    name: "getDataSource",
    route: `GET ${dataSources}/:slug`,
    agents: "read",
    description:
      "A data source with its value, fields (every value a dataRef can point to) and what uses it. The value can be large: return only what you need. Needs sites:read.",
    input: z.strictObject({ siteId, slug }),
    run: async ({ deps, principal }, input) => ({
      dataSource: await getDataSource(deps, principal, input.siteId, input.slug),
    }),
    example: { dataSource: detail },
  }),
  operation({
    name: "saveDataSource",
    route: `PUT ${dataSources}/:slug`,
    agents: "write",
    module: "dataSources",
    status: ({ dataSource }: { dataSource: DataSourceView }) =>
      dataSource.revision === 1 ? 201 : 200,
    description:
      "Creates or replaces a data source: a public http(s) address answering JSON to a GET without a key, fetched at once. revision is the one you replace, absent when creating. Show its values with the keyFigures section type or a custom section. Needs sites:write.",
    input: z.strictObject({
      siteId,
      slug: slug.describe("sections refer to it in { source: '<slug>', path }"),
      name,
      url,
      refreshSeconds: refreshSeconds.describe("60 to 86400"),
      revision,
    }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      dataSource: await saveDataSource(deps, principal, site, input),
    }),
    example: { dataSource: detail },
  }),
  operation({
    name: "refreshDataSource",
    route: `POST ${dataSources}/:slug/refresh`,
    agents: "write",
    module: "dataSources",
    description:
      "Fetches a data source now instead of at its next refresh, such as after its address was repaired. Needs sites:write.",
    input: z.strictObject({ siteId, slug }),
    run: async ({ deps, principal }, input) => ({
      dataSource: await refreshDataSource(deps, principal, input.siteId, input.slug),
    }),
    example: { dataSource: detail },
  }),
  removal({
    name: "deleteDataSource",
    route: `DELETE ${dataSources}/:slug`,
    description:
      "Deletes a data source. Sections still bound to it block publishing: getDataSource lists them in usages. Needs sites:write.",
    input: z.strictObject({ siteId, slug }),
    run: ({ deps, principal }, input) =>
      deleteDataSource(deps, principal, input.siteId, input.slug),
  }),
];
