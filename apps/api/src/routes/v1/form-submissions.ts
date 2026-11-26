import { Hono } from "hono";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import {
  deleteSubmission,
  getSubmission,
  type ListSubmissionsQuery,
  listSubmissions,
  type UpdateSubmissionInput,
  updateSubmission,
} from "../../services/forms/inbox";
import { readJson } from "./http";

/** The inbox of a site's contact forms. */
export function formSubmissionRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>()
    .get("/sites/:siteId/form-submissions", async (c) =>
      c.json(
        await listSubmissions(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.query() as ListSubmissionsQuery,
        ),
      ),
    )
    .get("/sites/:siteId/form-submissions/:submissionId", async (c) =>
      c.json({
        submission: await getSubmission(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("submissionId"),
        ),
      }),
    )
    .patch("/sites/:siteId/form-submissions/:submissionId", async (c) =>
      c.json({
        submission: await updateSubmission(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("submissionId"),
          (await readJson(c)) as UpdateSubmissionInput,
        ),
      }),
    )
    .delete("/sites/:siteId/form-submissions/:submissionId", async (c) => {
      await deleteSubmission(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("submissionId"),
      );
      return c.body(null, 204);
    });
}
