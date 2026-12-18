# Screenshot service

`@forge/screenshot` is an internal service that captures desktop and mobile images of draft preview pages, so the API's MCP tool can show an agent what a draft looks like and the Studio's site list can show each site's home page. It takes one page per request, loads it in a shared Chromium headless shell and answers with the image. It is not meant to be reachable from the internet: only the API calls it, with a shared bearer token.

## Run it in development

```sh
npx playwright-core install chromium-headless-shell
npm run dev -w @forge/screenshot
```

The first command downloads the Chromium headless shell that Playwright launches; add `--with-deps` to also install its system libraries on Debian or Ubuntu (needs root). The dev script reloads on change and reads the root `.env`. It needs `SCREENSHOT_TOKEN` and `SCREENSHOT_ALLOWED_PREFIXES` (see [Configuration](#configuration)); for the renderer's previews in development the prefix is `http://preview.localhost:3200/_preview/`.

The service starts Chromium before it listens. When the browser does not start, it logs the reason and exits with status `1`.

```sh
curl -sS -X POST http://localhost:3400/v1/screenshots \
  -H "Authorization: Bearer $SCREENSHOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"http://preview.localhost:3200/_preview/<token>/","viewport":"mobile"}' \
  -o draft.png
```

## HTTP API

### `POST /v1/screenshots`

Requires `Authorization: Bearer <SCREENSHOT_TOKEN>`. The body is JSON of at most 16 KB; unknown fields are refused.

| Field       | Default     | Value                                                                                                                                              |
| ----------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`       | required    | The page to capture, at most 4096 characters, inside a session under one of the allowed prefixes (see [Isolation](#isolation))                     |
| `viewport`  | `"desktop"` | `"desktop"` (1440 × 900, scale 1), `"mobile"` (390 × 844, scale 2, touch and a mobile user agent), or `{ "width", "height" }` in 320–2560, scale 1 |
| `fullPage`  | `true`      | `true` captures the whole page up to the size caps, `false` only the viewport                                                                      |
| `elementId` | unset       | The `id` of one element, such as a section, matching `^[A-Za-z0-9_-]{1,64}$`: the image shows only that element's box, and `fullPage` is ignored   |
| `format`    | `"png"`     | `"png"`, `"jpeg"` or `"webp"`                                                                                                                      |
| `quality`   | `80`        | 1–100, for `jpeg` and `webp` only; refused with `png`                                                                                              |

Each capture runs in a fresh browser context with a light colour scheme, reduced motion and animations disabled. The service waits for the page's `load` event, loads lazy images and frames eagerly, and waits up to 2 seconds for the network to go idle. Then it waits up to 2 seconds for web fonts and, at the same time, for every image to load and decode, for as long as the capture's time allows minus 3 seconds kept for the capture itself. A broken or blocked image does not hold it up. Images that have still not loaded are counted in `X-Pending-Images`.

Every frame whose document is not in the capture's session, because the service blocked it (a map or video embed, for example), is replaced by a grey box of the same size labelled with the frame's `title`, so the image shows what it stands for.

A full-page image is at most 2560 CSS pixels wide and `SCREENSHOT_MAX_HEIGHT` CSS pixels tall; a WebP image is also at most 16 383 device pixels on either side. A page larger than that is cut, and `X-Truncated` says so. With `elementId` the capture is cut to the element's box on the full page, wherever it is, and the same caps apply: an element larger than them is cut, and `X-Truncated` says so.

On success the answer is `200` with the image as the body and these headers:

| Header               | Value                                                                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Type`       | `image/png`, `image/jpeg` or `image/webp`                                                                                                                                                                                                    |
| `Cache-Control`      | `no-store`                                                                                                                                                                                                                                   |
| `X-Image-Width`      | Image width in device pixels                                                                                                                                                                                                                 |
| `X-Image-Height`     | Image height in device pixels                                                                                                                                                                                                                |
| `X-Truncated`        | `true` when the page, or the element of `elementId`, was larger than the caps and the image is cut                                                                                                                                           |
| `X-Pending-Images`   | Number of `<img>` elements with a `src`, a `srcset` or a current source that had not loaded when the page was captured (not complete, or without a natural width), broken and blocked ones too; an `<img>` without any source is not counted |
| `X-Blocked-Requests` | Number of requests, popups and navigations the service stopped, at most 50                                                                                                                                                                   |

### Errors

An error answers `{ "error": { "code", "message", "details"? } }`. Clients branch on `code`; `message` is for people.

| Code                | Status | When                                                                                                                                                                                              |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validation_failed` | 400    | The body is not JSON or breaks the table above; `details` lists `{ path, message }` per problem                                                                                                   |
| `url_not_allowed`   | 400    | The URL is not inside a session under an allowed prefix                                                                                                                                           |
| `cancelled`         | 400    | The client closed the connection before the image was ready                                                                                                                                       |
| `unauthorized`      | 401    | The bearer token is missing or wrong                                                                                                                                                              |
| `not_found`         | 404    | No such route                                                                                                                                                                                     |
| `element_not_found` | 404    | The page has no element with the `id` of `elementId`, or the element has no size, such as one that is hidden                                                                                      |
| `payload_too_large` | 413    | The body exceeds 16 KB                                                                                                                                                                            |
| `image_too_large`   | 422    | The image exceeds `SCREENSHOT_MAX_BYTES`; `details` holds `bytes` and `maxBytes`                                                                                                                  |
| `internal_error`    | 500    | An unexpected failure, logged with the request id                                                                                                                                                 |
| `navigation_failed` | 502    | The page did not load or left its session; `details.status` holds an HTTP status of 400 or above, or `details.reason` a Chromium `net::ERR_*` code, `redirected`, `navigated` or `navigated_away` |
| `busy`              | 503    | Every slot and the queue are taken; `Retry-After` gives the seconds to wait (`SCREENSHOT_TIMEOUT_MS`, rounded up)                                                                                 |
| `timeout`           | 504    | The capture took longer than `SCREENSHOT_TIMEOUT_MS`                                                                                                                                              |

Every answer carries an `X-Request-Id` header, taken from the request when it sends one of at most 128 characters, and the log lines of the request carry the same id.

### Health checks

Neither check needs the token.

| Route      | Answers                                                                                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/healthz` | `200 {"status":"ok"}` while the process answers. Use it for liveness                                                                                                                                           |
| `/readyz`  | `200` when Chromium runs and opened a browser context within 5 seconds, `503 {"status":"not_ready","checks":{"browser":"failed"}}` otherwise. It opens a context at most every 30 seconds and launches nothing |

## Configuration

The service validates its variables at start-up and exits with a list of every one that is missing or invalid. An empty value counts as unset.

| Variable                                     | Default            | Value                                                                                                           |
| -------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                   | `development`      | `development`, `test` or `production`                                                                           |
| `LOG_LEVEL`                                  | `info`             | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`; `debug` logs the URLs a capture blocked         |
| `SCREENSHOT_HOST`                            | `0.0.0.0`          | Interface to listen on                                                                                          |
| `SCREENSHOT_PORT`                            | `3400`             | Port to listen on                                                                                               |
| `SCREENSHOT_TOKEN`                           | required           | Bearer token the API sends, at least 32 characters                                                              |
| `SCREENSHOT_ALLOWED_PREFIXES`                | required           | Comma-separated `http` or `https` URL prefixes pages may be loaded from, without credentials, query or fragment |
| `SCREENSHOT_SHARED_PATHS`                    | `/_forge/assets/`  | Comma-separated absolute, normalised paths on the page's origin that every session may load resources from      |
| `SCREENSHOT_CONCURRENCY`                     | `2`                | 1–32 captures at once                                                                                           |
| `SCREENSHOT_QUEUE_SIZE`                      | `8`                | 0–1000 requests that wait for a slot; more answer `busy`                                                        |
| `SCREENSHOT_TIMEOUT_MS`                      | `15000`            | 1000–120000 ms per capture, from its start in the browser                                                       |
| `SCREENSHOT_MAX_HEIGHT`                      | `12000`            | 320–50000 CSS pixels of a full-page image                                                                       |
| `SCREENSHOT_MAX_BYTES`                       | `20971520` (20 MB) | 100000–209715200 bytes per image                                                                                |
| `SCREENSHOT_RECYCLE_AFTER`                   | `200`              | 1–1000000 captures before the browser is replaced                                                               |
| `SCREENSHOT_CHROMIUM_NO_SANDBOX`             | `false`            | `true`, `false`, `1` or `0`; runs Chromium without its sandbox (see [Chromium sandbox](#chromium-sandbox))      |
| `SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION` | `false`            | `true`, `false`, `1` or `0`; allows `SCREENSHOT_CHROMIUM_NO_SANDBOX` with `NODE_ENV=production`                 |
| `SCREENSHOT_CHROMIUM_EXECUTABLE`             | unset              | Path to a Chromium binary; unset launches the headless shell Playwright installed                               |

## Isolation

A draft page is content an agent wrote, so the service treats it as untrusted. Each capture may reach only its own draft:

- **Session scope.** The URL must lie under an allowed prefix with a non-empty first path segment after it, the draft's preview token. That prefix plus segment is the capture's session, such as `/_preview/<token>/`. URLs with credentials or encoded `%`, `.`, `/` or `\` are refused, and dot segments are resolved before the check.
- **Documents stay in the session.** The page, its frames and popups may load only URLs in the session on the page's origin.
- **Shared paths.** Other requests may also load the shared paths on the same origin (`SCREENSHOT_SHARED_PATHS`, the renderer's `/_forge/assets/`), and `data:` and `blob:` URLs.
- **Everything else is blocked.** Cross-origin requests, other sessions and other paths are aborted and counted in `X-Blocked-Requests`.
- **Navigation checks.** A response of 400 or above, a redirect out of the session, or a navigation away from it afterwards (`location`, the History API, a frame) fails the capture with `navigation_failed` instead of capturing another page.
- **Host resolver rules.** Chromium resolves only the hostnames of the allowed prefixes; every other host, IP addresses included, fails to resolve. This also stops the hops of a server-side redirect, which request routing does not see.
- **Popups, WebSockets and service workers.** Popups are closed, WebSocket connections closed, and service workers blocked; WebRTC sends no UDP. Downloads are off and the context grants no permissions.
- **Clean browser environment.** Chromium gets a fresh `HOME` under the temp directory per browser, removed when it closes, and only `PATH`, `TZ`, `LANG`, `LC_ALL`, `TMPDIR`, `FONTCONFIG_PATH`, `FONTCONFIG_FILE` and `LD_LIBRARY_PATH` from the service's environment; the token stays out.

The browser is replaced after `SCREENSHOT_RECYCLE_AFTER` captures and whenever it crashes. Captures running in a replaced browser finish first, and a capture whose browser crashed is tried once more when at least 2 seconds of its time are left.

## Chromium sandbox

Chromium's sandbox keeps a page that exploits the renderer inside a restricted process. On Linux it needs unprivileged user namespaces: the host kernel must allow them, and the container's seccomp and AppArmor profiles must let Chromium create them.

`SCREENSHOT_CHROMIUM_NO_SANDBOX=true` runs Chromium without the sandbox, and the service logs a warning at start. With `NODE_ENV=production` the service refuses to start with it, unless `SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION=true` is set as well. Use that pair only as break-glass while the sandbox is being fixed: an exploited renderer then reaches the container.

## Container requirements

- Run as a non-root user; a read-only root file system works.
- Give it a writable temp directory (`TMPDIR`, else `/tmp`), for example an `emptyDir`: Chromium keeps its profile and home there, and its shared memory, since `/dev/shm` is not used.
- Install the Chromium headless shell and its system libraries in the image, and fonts for the scripts the sites use.
- Allow unprivileged user namespaces for the sandbox (see above).
- Keep the port internal: only the API needs it. Point the orchestrator's liveness check at `/healthz` and its readiness check at `/readyz`.
- The service stops on `SIGTERM` or `SIGINT`: it stops listening, closes the browsers and exits within 10 seconds.

## Troubleshooting

| Symptom                                                                        | Cause and fix                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exits at start with "Chromium could not start its sandbox"                     | User namespaces are not available. Enable them on the host (`kernel.unprivileged_userns_clone=1`; on Ubuntu, `kernel.apparmor_restrict_unprivileged_userns=0` or an AppArmor profile for Chromium) and use a seccomp profile that allows them. In development, `SCREENSHOT_CHROMIUM_NO_SANDBOX=true` is a shortcut |
| Exits at start with another browser error                                      | The headless shell or its libraries are missing: run `npx playwright-core install --with-deps chromium-headless-shell`, or point `SCREENSHOT_CHROMIUM_EXECUTABLE` at an installed Chromium. A read-only temp directory fails here too                                                                              |
| Exits at start with `SCREENSHOT_CHROMIUM_NO_SANDBOX: is refused in production` | Fix the sandbox, or set `SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION=true` as break-glass                                                                                                                                                                                                                           |
| `503 busy`                                                                     | More requests than `SCREENSHOT_CONCURRENCY` plus `SCREENSHOT_QUEUE_SIZE`. Retry after `Retry-After`, or raise the limits if the container has the memory for more captures                                                                                                                                         |
| `504 timeout`                                                                  | The page loads slowly or the renderer is slow to answer. Check the renderer, or raise `SCREENSHOT_TIMEOUT_MS`                                                                                                                                                                                                      |
| `502 navigation_failed` with `net::ERR_NAME_NOT_RESOLVED`                      | The prefix's host does not resolve from the container: check its DNS name, or use the renderer's internal service name in `SCREENSHOT_ALLOWED_PREFIXES` and in the URLs the API sends                                                                                                                              |
| `/readyz` answers `503`                                                        | The browser crashed or does not open contexts; the logs show "Readiness check failed" and the restart attempts, which repeat every 5 seconds                                                                                                                                                                       |
| Images miss fonts or styles                                                    | Fonts are missing in the image, or the page loads them from outside its session and shared paths; `LOG_LEVEL=debug` logs the blocked URLs                                                                                                                                                                          |
