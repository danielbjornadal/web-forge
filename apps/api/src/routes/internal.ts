import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { AppError } from "../errors";
import {
  cancelBookingByLink,
  createPublicBooking,
  draftBookingInfo,
  draftSlots,
  type GiveFeedbackInput,
  giveFeedback,
  type ManageInput,
  manageBooking,
  type PublicBookingDeps,
  type PublicBookingInput,
  publicBookingInfo,
  publicSlots,
  stopFeedback,
} from "../services/bookings/public";
import type { ServiceDeps } from "../services/deps";
import {
  type FormDeps,
  receiveSubmission,
  type SubmissionInput,
} from "../services/forms/submissions";
import { liveContent } from "../services/live";
import { readJson } from "./v1/http";

const BODY_LIMIT = 64 * 1024;

export type InternalOptions = FormDeps & {
  /** The bearer token the renderer sends: FORMS_INTERNAL_TOKEN. */
  internalToken: string;
  /** What the live content of published snapshots is read and rendered with. */
  live: Pick<ServiceDeps, "db" | "clock" | "customSections" | "data" | "logger" | "plans">;
  /** What booking on a published site is read and stored with. */
  bookings: PublicBookingDeps;
};

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Refuses every request without `Authorization: Bearer <token>`, comparing in constant time. */
function bearerToken(token: string) {
  const expected = digest(token);
  return createMiddleware<AppEnv>(async (c, next) => {
    const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(c.req.header("authorization") ?? "");
    if (!match?.[1] || !timingSafeEqual(digest(match[1]), expected))
      throw new AppError(
        "unauthorized",
        "Send the internal token as Authorization: Bearer <token>",
      );
    return next();
  });
}

/**
 * Routes for the other Web Forge services inside the cluster, under `/internal`, each
 * behind a shared token. The public ingress does not route `/internal`.
 */
export function internalRoutes(options: InternalOptions) {
  return new Hono<AppEnv>()
    .use("*", bearerToken(options.internalToken))
    .use(
      "*",
      bodyLimit({
        maxSize: BODY_LIMIT,
        onError: () => {
          throw new AppError(
            "payload_too_large",
            `A request body may be at most ${BODY_LIMIT} bytes`,
            {
              maxBytes: BODY_LIMIT,
            },
          );
        },
      }),
    )
    .post("/forms/submissions", async (c) => {
      const { id } = await receiveSubmission(options, (await readJson(c)) as SubmissionInput);
      return c.json({ id }, 201);
    })
    .get("/sites/:siteId/snapshots/:snapshotId/live", async (c) => {
      const { siteId, snapshotId } = c.req.param();
      return c.json(await liveContent(options.live, siteId, snapshotId));
    })
    .post("/sites/:siteId/bookings/manage", async (c) =>
      c.json(
        await manageBooking(options.bookings, {
          ...((await readJson(c)) as Omit<ManageInput, "siteId">),
          siteId: c.req.param("siteId"),
        }),
      ),
    )
    .post("/sites/:siteId/bookings/cancel", async (c) =>
      c.json(
        await cancelBookingByLink(options.bookings, {
          ...((await readJson(c)) as Omit<ManageInput, "siteId">),
          siteId: c.req.param("siteId"),
        }),
      ),
    )
    .post("/sites/:siteId/bookings/feedback", async (c) =>
      c.json(
        await giveFeedback(options.bookings, {
          ...((await readJson(c)) as Omit<GiveFeedbackInput, "siteId">),
          siteId: c.req.param("siteId"),
        }),
      ),
    )
    .post("/sites/:siteId/bookings/stop-feedback", async (c) =>
      c.json(
        await stopFeedback(options.bookings, {
          ...((await readJson(c)) as Omit<ManageInput, "siteId">),
          siteId: c.req.param("siteId"),
        }),
      ),
    )
    .get("/sites/:siteId/draft/bookings", async (c) =>
      c.json(await draftBookingInfo(options.bookings, c.req.param())),
    )
    .get("/sites/:siteId/draft/bookings/slots", async (c) =>
      c.json(
        await draftSlots(options.bookings, {
          ...(c.req.query() as { serviceId: string; from: string; to: string }),
          ...c.req.param(),
        }),
      ),
    )
    .get("/sites/:siteId/snapshots/:snapshotId/bookings/:sectionId", async (c) =>
      c.json(await publicBookingInfo(options.bookings, c.req.param())),
    )
    .get("/sites/:siteId/snapshots/:snapshotId/bookings/:sectionId/slots", async (c) =>
      c.json(
        await publicSlots(options.bookings, {
          ...(c.req.query() as { serviceId: string; from: string; to: string }),
          ...c.req.param(),
        }),
      ),
    )
    .post("/sites/:siteId/snapshots/:snapshotId/bookings/:sectionId", async (c) => {
      const result = await createPublicBooking(options.bookings, {
        ...((await readJson(c)) as Omit<PublicBookingInput, "siteId" | "snapshotId" | "sectionId">),
        ...c.req.param(),
      });
      return c.json(result, 201);
    });
}
