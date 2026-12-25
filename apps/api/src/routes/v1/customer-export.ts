import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { exportCustomers } from "../../services/bookings/customers";
import type { ServiceDeps } from "../../services/deps";

/** The customers that match the filter of the query as a CSV file; the whole register without one. */
export function customerExportRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>().get("/sites/:siteId/customers/export", async (c) => {
    const csv = await exportCustomers(
      deps,
      c.get("principal"),
      c.req.param("siteId"),
      c.req.query(),
    );
    return c.body(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="customers.csv"',
      "Cache-Control": "no-store",
    });
  });
}
