import type { CaptureTarget } from "./allow-list";

export type ImageFormat = "png" | "jpeg" | "webp";

export type Viewport = {
  /** CSS pixels. */
  width: number;
  height: number;
  deviceScaleFactor: number;
  /** Mobile emulation: meta viewport, touch and a mobile user agent. */
  isMobile: boolean;
};

export const viewports = {
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false },
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true },
} as const satisfies Record<string, Viewport>;

export type CaptureRequest = {
  /** An allowed, normalised page address and what the page may reach. */
  target: CaptureTarget;
  viewport: Viewport;
  /** The whole page down to the height cap, or only the viewport. */
  fullPage: boolean;
  /** Captures only the element with this id, wherever it is on the page; `fullPage` is ignored. */
  elementId?: string;
  format: ImageFormat;
  /** 1..100, for jpeg and webp. */
  quality?: number;
};

export type CaptureResult = {
  image: Buffer;
  /** Image size in device pixels. */
  width: number;
  height: number;
  /** The page (or element) was taller or wider than the cap and the image is cut. */
  truncated: boolean;
  /** Images of the page that had not loaded when it was captured, broken ones included. */
  pendingImages: number;
  /** Requests the page made that were aborted, at most a few dozen. */
  blockedRequests: string[];
};

/**
 * Takes screenshots of pages. Failures throw `AppError` with `navigation_failed`,
 * `element_not_found`, `timeout` or `image_too_large`; an aborted `signal` rejects with its reason.
 */
export interface Shooter {
  capture(request: CaptureRequest, signal?: AbortSignal): Promise<CaptureResult>;
  /** Resolves when the browser runs and answered its last periodic check. Launches nothing. */
  check(signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}
