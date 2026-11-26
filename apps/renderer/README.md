# Renderer

`@forge/renderer` serves every site from data. It looks up the site a request's hostname belongs to, loads the document of the site's published snapshot and renders the requested page to static HTML with React, without hydration. It also serves draft previews for the Studio and agents, the sitemap, `robots.txt`, redirects, the site's media files and one stylesheet and one script shared by every site.

The renderer only reads: snapshots, sites and domains from Postgres (through `@forge/db/renderer`, whose database role may read nothing else), files from the media bucket, and draft documents from the content API.

## Running it

```sh
docker compose up -d
npm run db:migrate
npm run db:seed
RENDERER_SLUG_HOSTS=true npm run dev -w @forge/renderer
```

The seeded demo site then answers on <http://demo.localhost:3200>. Browsers resolve every `*.localhost` name to the local machine; with curl, send the host yourself: `curl -H 'Host: demo.localhost' localhost:3200/om-oss`.

`npm run dev -w @forge/renderer` reads `.env` and restarts on every change to the renderer, the kit or the sections, rebuilding the stylesheet and the script.

## Host resolution

For a request on any host other than `PREVIEW_HOST`, the renderer finds the site in this order:

1. An active row in `domains` with the hostname (custom domains and preview hostnames the API created).
2. `<preview token>.<SITES_DOMAIN>`: the site whose preview token is the first label. This is the unguessable address of a site nobody has claimed yet.
3. `<slug>.<SITES_DOMAIN>`, only when `RENDERER_SLUG_HOSTS=true`. It is meant for development and refused at start-up when `NODE_ENV=production`.

An unknown hostname gets a plain `404` page that tells nothing about any site. An archived site answers `410`, and a site without a published snapshot `404`.

Only the hostname's site id is cached, for five seconds. The site's status and published snapshot are read on every request, so a publish shows on the next request. Documents are cached in memory by snapshot id, since snapshots never change, in a least-recently-used cache of `RENDERER_DOCUMENT_CACHE_MB`.

A site is indexable only when it is claimed and served on a row of `domains`. Every other answer carries `X-Robots-Tag: noindex, nofollow` and `<meta name="robots">`, and its `robots.txt` disallows everything. Canonical and social addresses use the site's primary domain when it has one, and the request's host otherwise; with `NODE_ENV=production` they use `https`.

## Routes

| Route                                                               | Host           | Answers                                                                                       |
| ------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------- |
| `/_forge/healthz`                                                   | any            | `200` while the process runs                                                                  |
| `/_forge/readyz`                                                    | any            | `200` when Postgres and the media bucket answer, `503` with the failed check otherwise        |
| `/_forge/assets/site.<hash>.css`, `/_forge/assets/site.<hash>.js`   | any            | The stylesheet and the script, cached for a year                                              |
| `/_forge/assets/preview.<hash>.js`                                  | any            | The preview script, cached for a year                                                         |
| `/_forge/forms/<sectionId>`                                         | site           | Reserved for contact form posts; answers `405` until form handling exists                     |
| `/robots.txt`                                                       | site           | Allows everything and names the sitemap for an indexable site; disallows everything otherwise |
| `/sitemap.xml`                                                      | site           | Every page without `noindex`, on the canonical host                                           |
| `/_media/<mediaId>/original`, `/_media/<mediaId>/w<width>.<format>` | site           | A file of a media item the published document refers to                                       |
| `/<path>`                                                           | site           | The page with the path, a redirect, or the site's not-found page                              |
| `/_preview/<token>/<path>`                                          | `PREVIEW_HOST` | A page of the draft behind a preview token                                                    |
| `/_preview/<token>/_media/…`                                        | `PREVIEW_HOST` | A file of a media item the draft refers to                                                    |

Kubernetes probes use `/_forge/healthz` (liveness) and `/_forge/readyz` (readiness).

### Pages and redirects

Paths are case-sensitive. A request path leads, in this order, to the page with that path; to the site redirect whose `from` is the path (`301`, or `302` for a redirect with `permanent: false`); to the path without its trailing slashes when that is a page or a redirect (`301`); and otherwise to a `404` page in the site's own look.

Each page is a complete HTML document: `<html lang>` from the site's locale, the title through the site's title template, the description, a canonical link, Open Graph and Twitter tags with the social image, the favicon links, `LocalBusiness` JSON-LD from the business details on the home page, and the theme's CSS variables inline.

### Custom sections

A `custom:<slug>` section is output as the HTML the API had the sandbox render, from the document's `rendered` by section id, as it is: the API is its only writer, and the sandbox has sanitized it and wrapped it in the kit's `<section>`. The CSS of the custom section types the page uses, from their entries in `customSections`, goes into one `<style>` in the head, which cannot be closed from inside. A section without rendered HTML shows nothing on a published page.

## Draft preview

The Studio and agents get a preview address from the content API: `http://<PREVIEW_HOST>/_preview/<token>/<path>`. For each request the renderer calls `GET ${API_INTERNAL_URL}/v1/preview/document` with `Authorization: Preview <token>`. The API answers `200 { siteId, document, issues }`, or `401` for a token that is invalid or expired, which the renderer answers with `404`. A failing API, or one that does not answer within `RENDERER_PREVIEW_TIMEOUT_MS`, gives `503`. A draft is reused for three seconds per token.

The preview renders the draft in preview mode:

- Fields carry `data-field` and sections `data-section-id`, so a click in the Studio's frame can jump to the field.
- `<html data-studio-origin>` holds `STUDIO_ORIGIN`, and the page loads the preview script (`src/client/preview.ts`), which does nothing outside a frame. Inside the Studio's frame a click inside a section posts `{ type: "forge:select", sectionId, field }` (the nearest `data-field`) to the parent frame instead of following links or buttons, forms are not submitted, and hovering outlines a section. The parent can send `{ type: "forge:highlight", sectionId }`, which outlines the section and scrolls to it when it is out of view, and `{ type: "forge:restore-scroll", y }`. The page posts `{ type: "forge:scroll", y }` as it scrolls. Messages go only to `STUDIO_ORIGIN` and are accepted only from the parent frame on that origin.
- Page links, media addresses and redirects stay under `/_preview/<token>/`. In custom section HTML, every `href`, `src` and `srcset` address that starts with `/` (and not `//`) is put under the prefix as well, and page links among them keep `?template=`.
- `?template=<id>` shows the draft in another template; page links keep the parameter. Unknown ids are ignored.
- A banner lists the draft's problems when `issues` is not empty. A section whose props do not validate, or a custom section that did not render, shows a notice instead of its content.

Preview answers carry `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and `frame-ancestors` allowing `STUDIO_ORIGIN`. Logs show preview paths as `/_preview/[redacted]/…`, since the token grants access to the draft.

## Media delivery

A media address names a media item of the document being served and one of its files: `original`, or a variant such as `w800.avif`. The renderer looks the item up in the published snapshot, or in the draft for a preview, and streams the object with the storage key the document gives. Keys the document does not reference are never served.

| Header                    | Value                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `Content-Type`            | The item's MIME type, or `image/<format>` for a variant                                               |
| `X-Content-Type-Options`  | `nosniff`                                                                                             |
| `Cache-Control`           | `public, max-age=31536000, immutable` when published; `private, no-store` in preview                  |
| `Content-Security-Policy` | `default-src 'none'; style-src 'unsafe-inline'; sandbox` for SVGs and every file that is not an image |
| `Content-Disposition`     | `inline` with the file name for PDFs, `attachment` for other documents                                |

`Range` requests are passed to the bucket and answered with `206`, so video and audio can seek.

## Security headers

Every HTML answer carries a Content-Security-Policy that allows scripts, styles, images, fonts and media from the site itself only (plus inline styles and `data:` images), frames only from the map and video hosts `https://www.google.com/maps/embed`, `https://www.openstreetmap.org`, `https://www.youtube-nocookie.com` and `https://player.vimeo.com`, forms that post to the site only, no `<base>`, no plugins, and `frame-ancestors 'none'` for published pages. It also sends `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff` and a `Permissions-Policy` that turns off camera, microphone, geolocation, payment, USB and topics.

Map and video sections build their embed addresses from fixed hosts and validated ids, never from the text an author typed.

## Assets

At start-up the renderer compiles the Tailwind stylesheet from `siteStylesheet` in `@forge/kit`, with the class names found in the source of the kit, the sections and the renderer's `src/render/` and `src/client/`. It bundles `src/client/site.ts`, and `src/client/preview.ts` for draft previews only, with esbuild. All are served under names that hold a hash of their content.

The script only enhances pages that work without it: it closes the mobile menu on Escape or a link, shows the carousel buttons, opens gallery photos in a lightbox, and sends the contact form in the background.

Fonts come from system font stacks behind each theme family. `fontFaceCss` in `src/render/fonts.ts` is where `@font-face` rules for self-hosted font files go; fonts are never loaded from a third-party host.

## Configuration

The renderer validates its variables at start-up and exits with a list of every one that is missing or invalid. An empty value counts as unset.

| Variable                      | Default                 | Value                                                                                                               |
| ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | `development`           | `development`, `test` or `production`; production makes canonical addresses `https` and refuses slug hostnames      |
| `LOG_LEVEL`                   | `info`                  | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`                                                      |
| `RENDERER_HOST`               | `0.0.0.0`               | Interface to listen on                                                                                              |
| `RENDERER_PORT`               | `3200`                  | Port to listen on                                                                                                   |
| `DATABASE_URL`                | required                | Postgres URL of the renderer's read-only role                                                                       |
| `S3_ENDPOINT`                 | required                | URL of the S3 API                                                                                                   |
| `S3_REGION`                   | `us-east-1`             | Region                                                                                                              |
| `S3_ACCESS_KEY_ID`            | required                | Access key                                                                                                          |
| `S3_SECRET_ACCESS_KEY`        | required                | Secret key                                                                                                          |
| `S3_BUCKET`                   | required                | The media bucket                                                                                                    |
| `S3_FORCE_PATH_STYLE`         | `true`                  | `true`, `false`, `1` or `0`                                                                                         |
| `SITES_DOMAIN`                | `localhost`             | Domain under which preview-token and slug hostnames live                                                            |
| `PREVIEW_HOST`                | `preview.localhost`     | Hostname of draft previews                                                                                          |
| `RENDERER_SLUG_HOSTS`         | `false`                 | Serve `<slug>.<SITES_DOMAIN>`; development only                                                                     |
| `API_INTERNAL_URL`            | `http://localhost:3100` | Address of the content API for draft documents                                                                      |
| `STUDIO_ORIGIN`               | `http://localhost:5173` | Origin allowed to frame previews                                                                                    |
| `RENDERER_DOCUMENT_CACHE_MB`  | `64`                    | Size of the in-memory cache of published documents                                                                  |
| `RENDERER_PREVIEW_TIMEOUT_MS` | `15000`                 | How long the renderer waits for a draft document, 1000–120000; longer than the API's 8 seconds of preview rendering |

## Tests

`npx vitest run --project renderer` runs the app against injected sources (`HostResolver`, `DocumentSource`, `MediaStore` in `src/sources.ts`), so it needs no database, bucket or API.
