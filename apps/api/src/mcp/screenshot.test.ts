import { expect, it } from "vitest";
import { captureScreenshot, MAX_SCREENSHOT_BYTES } from "./screenshot";

const settings = {
  url: "http://screenshot.test",
  token: "t".repeat(32),
  previewBaseUrl: "http://preview.test",
};
const request = {
  url: "http://preview.test/_preview/x/",
  viewport: "desktop",
  fullPage: true,
} as const;

const image = (bytes: number, type: string) =>
  new Response(new Uint8Array(bytes), {
    headers: { "content-type": type, "x-image-width": "1440", "x-image-height": "900" },
  });

const failure = (status: number, code: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code, message: code, details: { status: 404 } } }, { status, headers });

/** A fetch answering the given responses in turn and recording the request bodies. */
function fakeFetch(responses: Response[]) {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const next = responses.shift();
    if (!next) throw new Error("No more responses");
    return next;
  }) as typeof fetch;
  return { fetchImpl, bodies };
}

it.each([
  {
    name: "busy",
    response: failure(503, "busy", { "retry-after": "15" }),
    code: "busy",
    details: { retryAfterSeconds: 15 },
  },
  { name: "timeout", response: failure(504, "timeout"), code: "timeout" },
  {
    name: "navigation_failed",
    response: failure(502, "navigation_failed"),
    code: "navigation_failed",
    details: { status: 404 },
  },
  {
    name: "a wrong token",
    response: failure(401, "unauthorized"),
    code: "screenshot_failed",
    details: { status: 401 },
  },
])("maps the service's $name to a tool error", async ({ response, code, details }) => {
  const { fetchImpl } = fakeFetch([response]);
  const error = await captureScreenshot(settings, request, fetchImpl).catch((e: unknown) => e);
  expect(error).toMatchObject({ code, ...(details && { details }) });
});

it.each([
  {
    name: "a WebP over the limit is captured again as JPEG",
    responses: [image(MAX_SCREENSHOT_BYTES + 1, "image/webp"), image(1000, "image/jpeg")],
    result: { mimeType: "image/jpeg" },
  },
  {
    name: "the service's image_too_large is captured again as JPEG",
    responses: [failure(422, "image_too_large"), image(1000, "image/jpeg")],
    result: { mimeType: "image/jpeg" },
  },
  {
    name: "a JPEG still over the limit is refused",
    responses: [
      image(MAX_SCREENSHOT_BYTES + 1, "image/webp"),
      image(MAX_SCREENSHOT_BYTES + 1, "image/jpeg"),
    ],
    error: { code: "image_too_large" },
  },
])("$name", async ({ responses, result, error }) => {
  const { fetchImpl, bodies } = fakeFetch(responses);
  const outcome = await captureScreenshot(settings, request, fetchImpl).catch((e: unknown) => e);
  expect(outcome).toMatchObject(result ?? error);
  expect(bodies.map((b) => [b.format, b.quality])).toEqual([
    ["webp", 80],
    ["jpeg", 70],
  ]);
});
