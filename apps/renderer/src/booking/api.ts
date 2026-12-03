import type { Logger } from "../logger";

/** Longer than the API takes at most to store a booking and hand its e-mails to SMTP. */
const TIMEOUT_MS = 30_000;

/** The API's answer, or `unavailable` when it did not answer or answered something else than JSON. */
export type BookingAnswer = { status: number; body: unknown } | { status: "unavailable" };

export interface BookingApi {
  /** `GET` or `POST` under `/internal/sites/<siteId>/`, such as `snapshots/<id>/bookings/<section>`. */
  call(
    siteId: string,
    path: string,
    init: { method: "GET" } | { method: "POST"; body: unknown },
  ): Promise<BookingAnswer>;
}

/**
 * Booking on a published site through the content API: `/internal/sites/<siteId>/…` with
 * `Authorization: Bearer <FORMS_INTERNAL_TOKEN>`.
 */
export function createBookingApi(options: {
  apiUrl: string;
  token: string;
  logger: Logger;
  fetch?: typeof fetch;
}): BookingApi {
  const doFetch = options.fetch ?? fetch;
  return {
    async call(siteId, path, init) {
      try {
        const response = await doFetch(
          `${options.apiUrl}/internal/sites/${encodeURIComponent(siteId)}/${path}`,
          {
            method: init.method,
            headers: {
              Authorization: `Bearer ${options.token}`,
              Accept: "application/json",
              ...(init.method === "POST" && { "Content-Type": "application/json" }),
            },
            ...(init.method === "POST" && { body: JSON.stringify(init.body) }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        );
        const body = await response.json().catch(() => undefined);
        if (body === undefined) {
          options.logger.warn({ siteId, status: response.status }, "Unexpected booking answer");
          return { status: "unavailable" };
        }
        return { status: response.status, body };
      } catch (error) {
        options.logger.warn({ siteId, err: error }, "Booking request failed");
        return { status: "unavailable" };
      }
    },
  };
}
