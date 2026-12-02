import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  errors,
  type Frame,
  type Page,
  type Request,
} from "playwright-core";
import { type AllowedPrefix, inScope, type Scope } from "./allow-list";
import type { ScreenshotConfig } from "./config";
import { AppError } from "./errors";
import type { Logger } from "./logger";
import type { CaptureRequest, CaptureResult, Shooter, Viewport } from "./shooter";

const MOBILE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const LAUNCH_TIMEOUT_MS = 30_000;
/** Wait before trying again after a browser failed to start in the background. */
const RELAUNCH_RETRY_MS = 5000;
/** Readiness opens a browser context at most this often; callers in between share the result. */
const PROBE_INTERVAL_MS = 30_000;
const PROBE_TIMEOUT_MS = 5000;
/** How long to wait after `load` for the network to go idle and for web fonts, each. */
const SETTLE_MS = 2000;
/** Time left for the capture itself when waiting for images to load. */
const CAPTURE_RESERVE_MS = 3000;
/** A retry after a browser crash needs at least this much of the time budget left. */
const MIN_RETRY_BUDGET_MS = 2000;
/** Widest capture in CSS pixels, for pages that overflow sideways. */
const MAX_WIDTH = 2560;
/** WebP images cannot be wider or taller than this, in device pixels. */
const WEBP_MAX_SIDE = 16_383;
const MAX_BLOCKED_KEPT = 50;
/** Frames the page may hold besides its session: empty, inline, and the page of a blocked frame. */
const INERT_FRAME_URLS = new Set(["about:blank", "about:srcdoc", "chrome-error://chromewebdata/"]);

/**
 * Chromium flags for a container running as a non-root user with a read-only root file system.
 * Chromium also needs a writable temp dir (`TMPDIR`, else `/tmp`) for its profile and home.
 */
const LAUNCH_ARGS = [
  // Container runtimes give /dev/shm 64 MB; shared memory goes to the temp dir instead.
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-crash-reporter",
  "--disable-breakpad",
  "--disable-extensions",
  "--mute-audio",
  // Request interception does not see WebRTC: no UDP outside a proxy, and there is no proxy.
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
];

/** Variables Chromium gets from the service's environment; the token and the rest stay out. */
const PASSED_ENV = [
  "PATH",
  "TZ",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "FONTCONFIG_PATH",
  "FONTCONFIG_FILE",
  "LD_LIBRARY_PATH",
];

export type PlaywrightShooterOptions = Pick<
  ScreenshotConfig,
  "allowedPrefixes" | "timeoutMs" | "maxHeight" | "maxBytes" | "recycleAfter" | "chromium"
>;

/** One launched browser and the screenshots running in it. */
type Generation = {
  browser: Browser;
  /** The browser's own HOME, removed once it has closed. */
  home: string;
  /** Screenshots started in it, for recycling. */
  used: number;
  /** Screenshots running in it now. */
  active: number;
  /** Takes no new screenshots; closes when the running ones finish. */
  retired: boolean;
  /** Settles once the browser has closed and its home is gone. */
  closing?: Promise<void>;
};

/** A readiness probe's outcome, valid only while `generation` is the live browser. */
type Probe = { generation: Generation; at: number; error?: unknown };

/** The browser disconnected during a screenshot. */
class BrowserGone extends Error {
  constructor() {
    super("The browser closed during the screenshot");
    this.name = "BrowserGone";
  }
}

/**
 * Screenshots in one shared Chromium headless shell, each in a fresh browser context that
 * reaches only the session of the requested page. The browser is replaced when it crashes and
 * after `recycleAfter` screenshots; screenshots running in a retired browser finish first.
 */
export class PlaywrightShooter implements Shooter {
  readonly #options: PlaywrightShooterOptions;
  readonly #logger: Logger;
  /** Every browser not yet closed and cleaned up, the live one and retired ones. */
  readonly #generations = new Set<Generation>();
  #live: Generation | undefined;
  #launching: Promise<Generation> | undefined;
  #lastProbe: Probe | undefined;
  #probing: { generation: Generation; done: Promise<void> } | undefined;
  #closed = false;

  constructor(options: PlaywrightShooterOptions, logger: Logger) {
    this.#options = options;
    this.#logger = logger;
  }

  /** Launches the browser. A replacement starts in the background whenever it is gone. */
  async start(): Promise<void> {
    await this.#ensure();
  }

  async check(signal: AbortSignal): Promise<void> {
    // A second round covers a browser replaced while the first probe ran.
    for (let round = 0; round < 2; round++) {
      const live = this.#live;
      if (!live?.browser.isConnected()) throw new Error("No browser is running");
      const last = this.#lastProbe;
      if (last?.generation === live && performance.now() - last.at < PROBE_INTERVAL_MS) {
        if (last.error) throw last.error;
        return;
      }
      if (this.#probing?.generation !== live) {
        const done: Promise<void> = this.#probe(live).finally(() => {
          if (this.#probing?.done === done) this.#probing = undefined;
        });
        this.#probing = { generation: live, done };
      }
      await raceSignal(this.#probing.done, signal);
    }
    throw new Error("The browser changed during the check");
  }

  async capture(request: CaptureRequest, signal?: AbortSignal): Promise<CaptureResult> {
    const deadline = performance.now() + this.#options.timeoutMs;
    try {
      return await this.#attempt(request, deadline, signal);
    } catch (error) {
      if (!(error instanceof BrowserGone) || deadline - performance.now() < MIN_RETRY_BUDGET_MS)
        throw error;
      this.#logger.warn("The browser went away during a screenshot; trying once more");
      return await this.#attempt(request, deadline, signal);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    await this.#launching?.catch(() => {});
    await Promise.all([...this.#generations].map((generation) => this.#closeBrowser(generation)));
  }

  /**
   * Opens and closes a context, and records the outcome for `check` while `generation` is still
   * the live browser. Never rejects.
   */
  async #probe(generation: Generation): Promise<void> {
    const opening = generation.browser.newContext();
    let timer: NodeJS.Timeout | undefined;
    let error: unknown;
    try {
      await Promise.race([
        opening,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`No context within ${PROBE_TIMEOUT_MS} ms`)),
            PROBE_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (failure) {
      error = failure;
    } finally {
      clearTimeout(timer);
      opening.then((context) => context.close()).catch(() => {});
    }
    if (this.#live === generation) this.#lastProbe = { generation, at: performance.now(), error };
  }

  async #attempt(
    request: CaptureRequest,
    deadline: number,
    signal?: AbortSignal,
  ): Promise<CaptureResult> {
    signal?.throwIfAborted();
    const remaining = () => Math.max(1, Math.round(deadline - performance.now()));
    let timedOut = false;
    let generation: Generation | undefined;
    let context: BrowserContext | undefined;
    const stop = () => {
      context?.close().catch(() => {});
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, remaining());
    signal?.addEventListener("abort", stop);
    const checkpoint = () => {
      signal?.throwIfAborted();
      if (timedOut) throw this.#timeout();
    };

    try {
      generation = await this.#acquire();
      checkpoint();
      context = await generation.browser.newContext(contextOptions(request.viewport));
      checkpoint();
      return await this.#shoot(context, request, remaining);
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      // Once the deadline closed the context, every later failure is a consequence of it.
      if (timedOut) throw this.#timeout();
      if (error instanceof AppError) throw error;
      if (error instanceof errors.TimeoutError) throw this.#timeout();
      if (generation && !generation.browser.isConnected()) throw new BrowserGone();
      if (/Execution context was destroyed/.test(String(error)))
        throw new AppError("navigation_failed", "The page navigated during the capture", {
          reason: "navigated",
        });
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      await context?.close().catch(() => {});
      if (generation) this.#release(generation);
    }
  }

  async #shoot(
    context: BrowserContext,
    request: CaptureRequest,
    remaining: () => number,
  ): Promise<CaptureResult> {
    const { target, viewport } = request;
    const { scope } = target;
    const blocked: string[] = [];
    const block = (what: string) => {
      if (blocked.length < MAX_BLOCKED_KEPT) blocked.push(what);
    };
    let page: Page | undefined;
    let navigatedAway = false;

    await context.route("**/*", (route) => {
      const request = route.request();
      if (isAllowedRequest(request, scope)) return route.continue();
      block(request.url());
      if (page && request.isNavigationRequest() && isMainFrameRequest(request, page))
        navigatedAway = true;
      return route.abort("blockedbyclient");
    });
    await context.routeWebSocket(
      () => true,
      (socket) => {
        block(socket.url());
        return socket.close();
      },
    );
    page = await context.newPage();
    const main = page;
    context.on("page", (popup) => {
      if (popup === main) return;
      block(`popup:${popup.url()}`);
      popup.close().catch(() => {});
    });

    let response: Awaited<ReturnType<typeof main.goto>>;
    try {
      response = await main.goto(target.url.href, { waitUntil: "load", timeout: remaining() });
    } catch (error) {
      const reason = /net::ERR_[A-Z_]+/.exec(String(error))?.[0];
      if (reason) throw new AppError("navigation_failed", "The page did not load", { reason });
      throw error;
    }
    if (!response) throw new AppError("navigation_failed", "The page sent no response");
    if (response.status() >= 400)
      throw new AppError("navigation_failed", `The page answered with ${response.status()}`, {
        status: response.status(),
      });
    if (!inScope(response.url(), scope, "document"))
      throw new AppError("navigation_failed", "The page redirected away from its draft", {
        reason: "redirected",
      });
    if (!inScope(main.url(), scope, "document")) navigatedAway = true;
    // History API changes and frame navigations that routing does not see.
    main.on("framenavigated", (frame) => {
      if (frameInScope(main, frame, scope)) return;
      navigatedAway = true;
      block(`navigation:${frame.url()}`);
    });

    await main.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLImageElement | HTMLIFrameElement>(
        "img[loading=lazy], iframe[loading=lazy]",
      ))
        element.loading = "eager";
    });
    await main
      .waitForLoadState("networkidle", { timeout: Math.min(SETTLE_MS, remaining()) })
      .catch((error: unknown) => {
        if (!(error instanceof errors.TimeoutError)) throw error;
      });
    // Functions run in the page hold no named inner functions: tsx and esbuild wrap those in a
    // `__name` helper that exists only in Node.
    await main.evaluate(
      async ({ settleMs, imagesMs }) => {
        await Promise.all([
          Promise.race([
            document.fonts.ready,
            new Promise((resolve) => setTimeout(resolve, settleMs)),
          ]),
          // decode() waits for the image to load; broken and blocked images reject.
          Promise.race([
            Promise.all([...document.images].map((image) => image.decode().catch(() => {}))),
            new Promise((resolve) => setTimeout(resolve, imagesMs)),
          ]),
        ]);
      },
      {
        settleMs: Math.min(SETTLE_MS, remaining()),
        imagesMs: Math.max(0, remaining() - CAPTURE_RESERVE_MS),
      },
    );
    await labelBlockedFrames(main, scope);
    const layout = await main.evaluate(async (elementId) => {
      await Promise.race([
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        new Promise((resolve) => setTimeout(resolve, 100)),
      ]);
      const root = document.documentElement;
      const body = document.body;
      const element = elementId === undefined ? undefined : document.getElementById(elementId);
      const rect = element?.getBoundingClientRect();
      return {
        width: Math.max(root.scrollWidth, body?.scrollWidth ?? 0, root.clientWidth),
        height: Math.max(root.scrollHeight, body?.scrollHeight ?? 0, root.clientHeight),
        element: rect && {
          x: rect.left + window.scrollX,
          y: rect.top + window.scrollY,
          width: rect.width,
          height: rect.height,
        },
        // An <img> without any source, such as a script's placeholder, has nothing to load.
        pendingImages: [...document.images].filter(
          (image) =>
            (image.getAttribute("src") || image.getAttribute("srcset") || image.currentSrc) &&
            (!image.complete || image.naturalWidth === 0),
        ).length,
      };
    }, request.elementId);

    const scale = viewport.deviceScaleFactor;
    const sideCap = request.format === "webp" ? Math.floor(WEBP_MAX_SIDE / scale) : Infinity;
    const area = captureArea(request, layout);
    const clip = {
      ...area,
      width: Math.min(area.width, MAX_WIDTH, sideCap),
      height: Math.min(area.height, this.#options.maxHeight, sideCap),
    };

    if (navigatedAway || !main.frames().every((frame) => frameInScope(main, frame, scope)))
      throw new AppError("navigation_failed", "The page navigated away from its draft", {
        reason: "navigated_away",
      });
    const image = await main.screenshot({
      type: request.format,
      quality: request.quality,
      fullPage: request.fullPage || request.elementId !== undefined,
      clip,
      animations: "disabled",
      caret: "hide",
      timeout: remaining(),
    });
    if (image.byteLength > this.#options.maxBytes)
      throw new AppError("image_too_large", "The image exceeds the size limit", {
        bytes: image.byteLength,
        maxBytes: this.#options.maxBytes,
      });

    return {
      image,
      width: Math.round(clip.width * scale),
      height: Math.round(clip.height * scale),
      truncated: clip.width < area.width || clip.height < area.height,
      pendingImages: layout.pendingImages,
      blockedRequests: blocked,
    };
  }

  #timeout() {
    return new AppError("timeout", `The screenshot took longer than ${this.#options.timeoutMs} ms`);
  }

  async #acquire(): Promise<Generation> {
    const generation = await this.#ensure();
    generation.used++;
    generation.active++;
    if (generation.used >= this.#options.recycleAfter) this.#retire(generation);
    return generation;
  }

  #release(generation: Generation) {
    generation.active--;
    if (generation.retired && generation.active === 0) void this.#closeBrowser(generation);
  }

  #retire(generation: Generation) {
    generation.retired = true;
    if (this.#live === generation) this.#live = undefined;
    if (generation.active === 0) void this.#closeBrowser(generation);
    this.#relaunch();
  }

  /** Closes the browser, then removes its home. Safe to call more than once. */
  #closeBrowser(generation: Generation): Promise<void> {
    generation.closing ??= (async () => {
      await generation.browser.close().catch((err: unknown) => {
        this.#logger.warn({ err }, "Closing a browser failed");
      });
      await rm(generation.home, { recursive: true, force: true }).catch((err: unknown) => {
        this.#logger.warn({ err }, "Removing a browser's home failed");
      });
      this.#generations.delete(generation);
    })();
    return generation.closing;
  }

  /** Starts a replacement browser in the background, so readiness holds between screenshots. */
  #relaunch() {
    if (this.#closed || this.#launching || this.#live) return;
    this.#ensure().catch((err: unknown) => {
      if (this.#closed) return;
      this.#logger.error(
        { err },
        `Starting a browser failed; trying again in ${RELAUNCH_RETRY_MS} ms`,
      );
      setTimeout(() => this.#relaunch(), RELAUNCH_RETRY_MS).unref();
    });
  }

  async #ensure(): Promise<Generation> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (this.#closed) throw new Error("The shooter is closed");
      const live = this.#live;
      if (live && !live.retired && live.browser.isConnected()) return live;
      this.#launching ??= this.#launch().finally(() => {
        this.#launching = undefined;
      });
      await this.#launching;
    }
    throw new Error("The browser disconnected right after each launch");
  }

  async #launch(): Promise<Generation> {
    const home = await mkdtemp(join(tmpdir(), "forge-screenshot-"));
    const { noSandbox, executablePath } = this.#options.chromium;
    let browser: Browser;
    try {
      browser = await chromium.launch({
        headless: true,
        chromiumSandbox: !noSandbox,
        executablePath,
        args: [...LAUNCH_ARGS, hostResolverRules(this.#options.allowedPrefixes)],
        env: chromiumEnv(home),
        timeout: LAUNCH_TIMEOUT_MS,
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
      });
    } catch (error) {
      await rm(home, { recursive: true, force: true }).catch(() => {});
      if (!noSandbox && /sandbox/i.test(String(error)))
        this.#logger.error(
          "Chromium could not start its sandbox: it needs unprivileged user namespaces. Allow them, or set SCREENSHOT_CHROMIUM_NO_SANDBOX=true",
        );
      throw error;
    }

    const generation: Generation = { browser, home, used: 0, active: 0, retired: false };
    this.#generations.add(generation);
    browser.on("disconnected", () => {
      if (this.#live === generation) this.#live = undefined;
      const crashed = !generation.retired && !this.#closed;
      generation.retired = true;
      if (!crashed) return;
      this.#logger.warn("The browser disconnected; starting a new one");
      void this.#closeBrowser(generation);
      this.#relaunch();
    });
    if (this.#closed) {
      await this.#closeBrowser(generation);
      throw new Error("The shooter is closed");
    }
    this.#live = generation;
    this.#lastProbe = { generation, at: performance.now() };
    this.#logger.info({ version: browser.version(), sandbox: !noSandbox }, "Browser started");
    return generation;
  }
}

/** The page's size and, when asked for, an element's box, in CSS pixels of the full page. */
type Layout = {
  width: number;
  height: number;
  element?: { x: number; y: number; width: number; height: number };
  pendingImages: number;
};

/** What the image shows before the caps, in CSS pixels of the full page. */
function captureArea(request: CaptureRequest, layout: Layout) {
  const { viewport } = request;
  if (request.elementId !== undefined) {
    const element = layout.element;
    if (!element || element.width < 1 || element.height < 1)
      throw new AppError("element_not_found", "The page shows no element with that id");
    const x = Math.max(0, Math.floor(element.x));
    const y = Math.max(0, Math.floor(element.y));
    return {
      x,
      y,
      width: Math.ceil(element.x + element.width) - x,
      height: Math.ceil(element.y + element.height) - y,
    };
  }
  return {
    x: 0,
    y: 0,
    width: request.fullPage ? Math.max(viewport.width, layout.width) : viewport.width,
    height: request.fullPage ? layout.height : viewport.height,
  };
}

/**
 * Replaces each frame that shows nothing from the session, because its request was blocked, by a
 * grey box of the same size labelled with the frame's title, so a map reads as a map.
 */
async function labelBlockedFrames(page: Page, scope: Scope): Promise<void> {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || frame.isDetached()) continue;
    const element = await frame.frameElement().catch(() => undefined);
    if (!element) continue;
    const src = await element.evaluate((node) =>
      node instanceof HTMLIFrameElement ? node.src : "",
    );
    if (!isBlockedFrame(frame.url(), src, scope)) continue;
    await element.evaluate((node) => {
      if (!(node instanceof HTMLElement) || !node.isConnected) return;
      const style = getComputedStyle(node);
      const box = node.ownerDocument.createElement("div");
      box.className = node.className;
      box.style.cssText = node.style.cssText;
      for (const name of [
        "position",
        "inset",
        "margin",
        "float",
        "vertical-align",
        "z-index",
        "grid-area",
        "flex",
        "align-self",
        "justify-self",
      ])
        box.style.setProperty(name, style.getPropertyValue(name));
      Object.assign(box.style, {
        display:
          style.display === "none"
            ? "none"
            : style.display.startsWith("inline")
              ? "inline-flex"
              : "flex",
        alignItems: "center",
        justifyContent: "center",
        boxSizing: "border-box",
        width: `${node.offsetWidth}px`,
        height: `${node.offsetHeight}px`,
        padding: "16px",
        overflow: "hidden",
        background: "#e5e7eb",
        color: "#374151",
        font: "16px/1.4 system-ui, sans-serif",
        textAlign: "center",
      });
      box.textContent = node.title;
      node.replaceWith(box);
    });
  }
}

/**
 * A frame whose document is not in the session: a blocked request leaves an error page, or the
 * empty page when the request has not settled.
 */
function isBlockedFrame(frameUrl: string, src: string, scope: Scope): boolean {
  if (inScope(frameUrl, scope, "document") || frameUrl === "about:srcdoc") return false;
  if (frameUrl === "about:blank")
    return src !== "" && !src.startsWith("about:") && !inScope(src, scope, "document");
  return true;
}

function contextOptions(viewport: Viewport): BrowserContextOptions {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    isMobile: viewport.isMobile,
    hasTouch: viewport.isMobile,
    userAgent: viewport.isMobile ? MOBILE_USER_AGENT : undefined,
    javaScriptEnabled: true,
    reducedMotion: "reduce",
    colorScheme: "light",
    serviceWorkers: "block",
    acceptDownloads: false,
    permissions: [],
  };
}

/**
 * Documents (the page, its frames, popups) stay in the session. Other requests may also reach
 * the shared paths, and `data:` and `blob:` URLs, which only hold bytes the page already has.
 */
function isAllowedRequest(request: Request, scope: Scope): boolean {
  const url = request.url();
  if (request.isNavigationRequest()) return inScope(url, scope, "document");
  if (url.startsWith("data:") || url.startsWith("blob:")) return true;
  return inScope(url, scope, "resource");
}

function isMainFrameRequest(request: Request, page: Page): boolean {
  try {
    return request.frame() === page.mainFrame();
  } catch {
    return false;
  }
}

/** The main frame shows the session; other frames the session or nothing of their own. */
function frameInScope(page: Page, frame: Frame, scope: Scope): boolean {
  if (inScope(frame.url(), scope, "document")) return true;
  return frame !== page.mainFrame() && INERT_FRAME_URLS.has(frame.url());
}

/**
 * Chromium resolves only the hosts of the allowed prefixes, IP literals included. Request
 * routing does not see the hops of a server-side redirect; this rule stops those too.
 */
function hostResolverRules(prefixes: readonly AllowedPrefix[]): string {
  const hosts = new Set(prefixes.map((prefix) => new URL(prefix.origin).hostname));
  const rules = ["MAP * ~NOTFOUND", ...[...hosts].map((host) => `EXCLUDE ${host}`)];
  return `--host-resolver-rules=${rules.join(", ")}`;
}

/** A home Chromium may write to, since the service's own may be read-only or missing. */
function chromiumEnv(home: string): Record<string, string> {
  const env: Record<string, string> = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
  };
  for (const name of PASSED_ENV) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** Settles like `promise`, or rejects with the signal's reason once it aborts. */
function raceSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
