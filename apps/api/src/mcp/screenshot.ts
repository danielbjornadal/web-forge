import { ToolFailure } from "./tool-failure";

export type ScreenshotSettings = {
  /** The screenshot service, such as `http://localhost:3400`. */
  url: string;
  token: string;
  /** The renderer's preview address as the screenshot service reaches it. */
  previewBaseUrl: string;
  /** The public address of shared screenshots, `<API>/v1/screenshots/`, ending in `/`. */
  linkBaseUrl: string;
};

export type ScreenshotRequest = {
  url: string;
  viewport: "desktop" | "mobile";
  fullPage: boolean;
  /** Captures only the element with this id, such as a section, at full size. */
  elementId?: string;
};

export type Screenshot = {
  data: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
  truncated: boolean;
  /** Images of the page that had not loaded when it was captured. */
  pendingImages: number;
};

/** Images larger than this are captured again as JPEG, and refused when still larger. */
export const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;

const CAPTURE_TIMEOUT_MS = 60_000;

const WEBP = { format: "webp", quality: 80 } as const;
/** JPEG at lower quality: smaller than the WebP, and up to 65 535 px tall where WebP stops at 16 383. */
const JPEG = { format: "jpeg", quality: 70 } as const;

type Encoding = typeof WEBP | typeof JPEG;

type ServiceError = { error?: { code?: string; message?: string; details?: unknown } };

async function readError(response: Response): Promise<ServiceError["error"]> {
  try {
    return ((await response.json()) as ServiceError).error;
  } catch {
    return undefined;
  }
}

/** One capture: the image, `"too_large"` when the service refused its size, or a ToolFailure. */
async function capture(
  settings: ScreenshotSettings,
  request: ScreenshotRequest,
  encoding: Encoding,
  fetchImpl: typeof fetch,
): Promise<Screenshot | "too_large"> {
  let response: Response;
  try {
    response = await fetchImpl(`${settings.url}/v1/screenshots`, {
      method: "POST",
      headers: { authorization: `Bearer ${settings.token}`, "content-type": "application/json" },
      body: JSON.stringify({ ...request, ...encoding }),
      signal: AbortSignal.timeout(CAPTURE_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError")
      throw new ToolFailure("timeout", "The screenshot service did not answer in time");
    throw new ToolFailure("screenshot_failed", "The screenshot service cannot be reached");
  }

  if (response.ok) {
    const data = Buffer.from(await response.arrayBuffer());
    const count = (name: string) => {
      const value = Number(response.headers.get(name) ?? Number.NaN);
      return Number.isInteger(value) && value >= 0 ? value : null;
    };
    const dimension = (name: string) => count(name) || null;
    return {
      data,
      mimeType: response.headers.get("content-type") ?? `image/${encoding.format}`,
      width: dimension("x-image-width"),
      height: dimension("x-image-height"),
      truncated: response.headers.get("x-truncated") === "true",
      pendingImages: count("x-pending-images") ?? 0,
    };
  }

  const error = await readError(response);
  switch (error?.code) {
    case "image_too_large":
      return "too_large";
    case "element_not_found":
      throw new ToolFailure("not_found", "The page has no section with that id");
    case "busy": {
      const retryAfter = Number(response.headers.get("retry-after"));
      throw new ToolFailure("busy", "The screenshot service is busy", {
        retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 15,
      });
    }
    case "timeout":
      throw new ToolFailure("timeout", "The page took too long to capture");
    case "navigation_failed":
      throw new ToolFailure(
        "navigation_failed",
        error.message ?? "The preview page did not load",
        error.details,
      );
    default:
      throw new ToolFailure("screenshot_failed", "The screenshot service refused the capture", {
        status: response.status,
        ...(error?.code && { serviceCode: error.code }),
      });
  }
}

function fits(shot: Screenshot | "too_large"): shot is Screenshot {
  return shot !== "too_large" && shot.data.byteLength <= MAX_SCREENSHOT_BYTES;
}

/**
 * Captures a page as WebP. When the WebP is cut at its side limit, captures it again as JPEG
 * and returns that when it shows more of the page within MAX_SCREENSHOT_BYTES. When the WebP is
 * over MAX_SCREENSHOT_BYTES, returns the JPEG, and refuses with `image_too_large` when that is
 * too large as well.
 */
export async function captureScreenshot(
  settings: ScreenshotSettings,
  request: ScreenshotRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<Screenshot> {
  const webp = await capture(settings, request, WEBP, fetchImpl);
  if (fits(webp)) {
    if (!webp.truncated) return webp;
    // The WebP is a usable answer when the JPEG fails.
    const jpeg = await capture(settings, request, JPEG, fetchImpl).catch(() => undefined);
    const better =
      jpeg !== undefined &&
      fits(jpeg) &&
      (!jpeg.truncated || (jpeg.height ?? 0) > (webp.height ?? 0));
    return better ? jpeg : webp;
  }
  const jpeg = await capture(settings, request, JPEG, fetchImpl);
  if (fits(jpeg)) return jpeg;
  const bytes = (shot: Screenshot | "too_large") =>
    shot === "too_large" ? 0 : shot.data.byteLength;
  const largest = Math.max(bytes(webp), bytes(jpeg));
  throw new ToolFailure("image_too_large", "The screenshot is too large to return", {
    maxBytes: MAX_SCREENSHOT_BYTES,
    ...(largest > 0 && { bytes: largest }),
  });
}
