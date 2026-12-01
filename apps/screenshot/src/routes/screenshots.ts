import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { type AllowedPrefix, captureTarget } from "../allow-list";
import type { AppEnv } from "../env";
import { AppError } from "../errors";
import { Limiter, LimiterFull } from "../limiter";
import { bearerToken } from "../middleware/bearer-token";
import { type ImageFormat, type Shooter, type Viewport, viewports } from "../shooter";

const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_QUALITY = 80;

const contentTypes = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
} as const satisfies Record<ImageFormat, string>;

const side = z.int().min(320).max(2560);

const requestSchema = z
  .strictObject({
    url: z.string().min(1).max(4096),
    viewport: z
      .union([z.enum(["desktop", "mobile"]), z.strictObject({ width: side, height: side })])
      .default("desktop"),
    fullPage: z.boolean().default(true),
    elementId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
    format: z.enum(["png", "jpeg", "webp"]).default("png"),
    quality: z.int().min(1).max(100).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.quality !== undefined && value.format === "png")
      ctx.addIssue({
        code: "custom",
        path: ["quality"],
        message: "quality applies to jpeg and webp",
      });
  });

function resolveViewport(input: z.infer<typeof requestSchema>["viewport"]): Viewport {
  if (typeof input === "string") return viewports[input];
  return { ...input, deviceScaleFactor: 1, isMobile: false };
}

export type ScreenshotRouteOptions = {
  token: string;
  allowedPrefixes: readonly AllowedPrefix[];
  sharedPaths: readonly string[];
  concurrency: number;
  queueSize: number;
  /** Seconds a client that got `busy` waits before trying again. */
  retryAfterSeconds: number;
};

/** `POST /v1/screenshots`: one image of an allowed page. */
export function screenshotRoutes(shooter: Shooter, options: ScreenshotRouteOptions) {
  const limiter = new Limiter(options.concurrency, options.queueSize);

  return new Hono<AppEnv>().post(
    "/v1/screenshots",
    bearerToken(options.token),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new AppError("payload_too_large", `The body exceeds ${MAX_BODY_BYTES} bytes`);
      },
    }),
    async (c) => {
      const json: unknown = await c.req.json().catch(() => {
        throw new AppError("validation_failed", "The body must be JSON");
      });
      const input = requestSchema.parse(json);
      const target = captureTarget(input.url, options.allowedPrefixes, options.sharedPaths);
      if (!target) throw new AppError("url_not_allowed", "The URL is outside the allowed prefixes");

      const signal = c.req.raw.signal;
      const request = {
        target,
        viewport: resolveViewport(input.viewport),
        fullPage: input.fullPage,
        elementId: input.elementId,
        format: input.format,
        quality: input.format === "png" ? undefined : (input.quality ?? DEFAULT_QUALITY),
      };
      const started = performance.now();
      const shot = await limiter
        .run(() => shooter.capture(request, signal), signal)
        .catch((error) => {
          if (error instanceof LimiterFull)
            throw new AppError("busy", "Too many screenshots in progress", undefined, {
              "Retry-After": String(options.retryAfterSeconds),
            });
          if (signal.aborted) throw new AppError("cancelled", "The client closed the connection");
          throw error;
        });

      c.get("logger").info(
        {
          origin: target.url.origin,
          viewport: request.viewport,
          fullPage: request.fullPage,
          element: request.elementId !== undefined,
          format: request.format,
          width: shot.width,
          height: shot.height,
          bytes: shot.image.byteLength,
          truncated: shot.truncated,
          pendingImages: shot.pendingImages,
          blocked: shot.blockedRequests.length,
          durationMs: Math.round(performance.now() - started),
        },
        "screenshot",
      );
      if (shot.blockedRequests.length > 0)
        c.get("logger").debug({ blocked: shot.blockedRequests }, "Blocked requests");

      const { buffer, byteOffset, byteLength } = shot.image;
      return c.body(new Uint8Array(buffer as ArrayBuffer, byteOffset, byteLength), 200, {
        "Content-Type": contentTypes[request.format],
        "Cache-Control": "no-store",
        "X-Image-Width": String(shot.width),
        "X-Image-Height": String(shot.height),
        "X-Truncated": String(shot.truncated),
        "X-Pending-Images": String(shot.pendingImages),
        "X-Blocked-Requests": String(shot.blockedRequests.length),
      });
    },
  );
}
