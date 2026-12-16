# Web Forge

Web Forge stores websites as data: agents create sites over MCP, a shared renderer serves them, and owners edit them in a Studio. This repository holds the content schema, the Postgres database with its migrations and seed, S3-compatible file storage, the content API with its workspace API keys, Studio sign-in and MCP server, the Studio, the renderer, the screenshot service, the custom-section sandbox, and the container images and CI that build them.

## Prerequisites

- Node.js 24 (`.nvmrc`) and npm 11
- Docker with Compose, for Postgres, RustFS (S3) and Mailpit in development

## Quick start

```sh
npm ci
cp .env.example .env
docker compose up -d
npm run db:migrate
npm run db:seed
npm run dev
```

`npm run db:seed` creates the workspace `demo` and its site `demo` (a bakery in Bergen) and prints the site's id. Running it again creates nothing new: it keeps the site's id and preview token and restores the demo pages and settings to the seed content.

The API then answers on <http://localhost:3100/healthz> (the process runs) and <http://localhost:3100/readyz> (Postgres and the storage bucket answer as well; `503` with the failed check otherwise). To call the content API, create a workspace and an API key as described in [Getting started](#getting-started).

### Run everything locally

Each service reads the root `.env` and exits at start with a list of the variables it misses. `.env.example` sets every required one with a development value: `DATABASE_URL` and the `S3_*` variables for the API and the renderer; `PREVIEW_SIGNING_SECRET`, `SESSION_SECRET`, `FORMS_INTERNAL_TOKEN`, `FORMS_IP_SALT`, `SMTP_URL` and `MAIL_FROM` for the API; `FORMS_SIGNING_SECRET` and `FORMS_INTERNAL_TOKEN` for the renderer; `SANDBOX_TOKEN` for the sandbox; `SCREENSHOT_TOKEN` and `SCREENSHOT_ALLOWED_PREFIXES` for the screenshot service. The API needs `SANDBOX_TOKEN` and `SCREENSHOT_TOKEN` too, with the same values, for custom sections and screenshots. When a service names a missing variable, copy it from `.env.example`. Run each `npm run dev` in its own terminal.

1. `docker compose up -d`, `npm run db:migrate` and `npm run db:seed`.
2. `npm run dev -w @forge/api`: the content API and MCP server on port 3100.
3. `RENDERER_SLUG_HOSTS=true npm run dev -w @forge/renderer`: the sites on port 3200, by slug as well (see [its README](apps/renderer/README.md)).
4. `npm run dev -w @forge/screenshot`: screenshots of previews on port 3400; install its browser first as [its README](apps/screenshot/README.md) says.
5. `npm run dev -w @forge/sandbox`: custom sections on port 3300.
6. `npm run dev -w @forge/studio`: the [Studio](apps/studio/README.md) on <http://localhost:5173>. With `AUTH_DEV_LOGIN=true` in `.env`, sign in with the development login, no Google client needed. To see the demo site there, add your address to `PLATFORM_ADMIN_EMAILS`, or claim it: `npm run forge -w @forge/api -- create-claim-link --site <id printed by db:seed>` and open the printed link.
7. Open <http://demo.localhost:3200> for the seeded demo site. Messages sent with its contact form arrive in Mailpit at <http://localhost:58025>.

## Layout

| Path                     | Package             | What it is                                                                                                                                                                                                                  |
| ------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`               | `@forge/api`        | Hono API: `src/routes/` for route modules, `src/services/` for services, `src/auth/` for API keys and authorisation, `src/cli/forge.ts` for the `forge` CLI, `createApp(deps)` in `src/app.ts`, settings in `src/config.ts` |
| `apps/studio`            | `@forge/studio`     | The editor where site owners sign in and change their site; documented in [its own README](apps/studio/README.md)                                                                                                           |
| `apps/renderer`          | `@forge/renderer`   | Serves every site and its draft previews from data; documented in [its own README](apps/renderer/README.md)                                                                                                                 |
| `apps/screenshot`        | `@forge/screenshot` | Internal service that captures images of draft preview pages; documented in [its own README](apps/screenshot/README.md)                                                                                                     |
| `apps/sandbox`           | `@forge/sandbox`    | Internal service that compiles and renders custom sections; documented in [its own README](apps/sandbox/README.md)                                                                                                          |
| `packages/schema`        | `@forge/schema`     | The content contract in zod: field vocabulary, theme tokens, section types, site document and its validation. Runs in Node and the browser                                                                                  |
| `packages/db`            | `@forge/db`         | Drizzle schema, migrations in `drizzle/`, the migrate and seed scripts, the renderer's queries (`@forge/db/renderer`), test helpers (`@forge/db/testing`)                                                                   |
| `packages/kit`           | `@forge/kit`        | The primitives built-in and custom sections are written with; documented in [its own README](packages/kit/README.md)                                                                                                        |
| `packages/sections`      | `@forge/sections`   | The React components of the built-in section types and the templates; documented in [its own README](packages/sections/README.md)                                                                                           |
| `packages/sanitize`      | `@forge/sanitize`   | The HTML allow-list the sandbox applies to every custom section render                                                                                                                                                      |
| `packages/storage`       | `@forge/storage`    | S3 client factory and bucket check                                                                                                                                                                                          |
| `packages/config`        | `@forge/config`     | `loadConfig()`: environment variables validated with zod, failing with a list of every problem                                                                                                                              |
| `docker/`                |                     | The Postgres init script of the development containers, and `bundle.mjs`, which bundles an entry point with its `@forge/*` packages for the images                                                                          |
| `Dockerfile`, `.github/` |                     | The container images and the CI workflows (see [Images and CI](#images-and-ci))                                                                                                                                             |

Packages export their TypeScript source. The API runs it with `tsx` in development, and `npm run build -w @forge/api` bundles the API with the `@forge/*` packages into `apps/api/dist/`, which `npm run start -w @forge/api` runs.

## Content API

The API under `/v1` is how agents, the Studio and frontends build and read sites. It offers:

- **Sites**: create a site (with a home page at `/`), change its settings, archive it.
- **Pages and sections**: create, edit, reorder and delete pages; add, edit, move, duplicate and remove the sections on a page. Section props are validated against their section type.
- **Collections**: lists of structured items (such as menu items or team members) with a field list per collection, and their items in order.
- **Custom sections**: section types of one site, written as TSX and rendered by the [sandbox](apps/sandbox/README.md), for content the built-in section types cannot express.
- **Data sources**: public addresses answering JSON whose values pages show and follow without a publish.
- **Languages**: further languages of a site, served under their own prefix (`/en/…`), with a translation of each text people entered (see [Languages](#languages)).
- **Media**: upload files, or import them from a public address. Images are re-encoded without metadata and get resized copies.
- **Publishing**: a publish validates the draft and stores it as the site's next numbered snapshot, which is what the site serves. The snapshots are the site's history; a rollback serves an earlier one again.
- **Preview links**: signed, expiring links that show the current draft through the renderer.
- **Read API**: the published site document and its collections for bespoke frontends, with the snapshot id as `ETag`.
- **Contact forms**: the messages visitors send with a site's contact form, kept in the site's inbox for a retention period and, once the owner has claimed the site, e-mailed to the business.
- **Bookings**: services, employees with their hours and time off, the calendar of bookings and a register of customers with notes and custom fields (see [Bookings](#bookings)).
- **Custom domains**: a business's own hostnames for its site, through Cloudflare for SaaS when the customer keeps their DNS, written by the forge in its own Cloudflare zones, or names of the sites domain a platform admin gives a site (see [Custom domains](#custom-domains)).

### Getting started

With the [quick start](#quick-start) running, create a workspace and a key for it, then create a site with the key:

```sh
npm run forge -w @forge/api -- create-workspace acme "Acme AS"
npm run forge -w @forge/api -- create-key --workspace acme --name agent \
  --scopes sites:read,sites:write,media:write,publish
```

`create-key` prints the key (`fk_…`) once; only its hash is stored. Keep it in a secret manager. With the key in `FORGE_API_KEY`, create a site:

```sh
curl -sS -X POST http://localhost:3100/v1/sites \
  -H "Authorization: Bearer $FORGE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Acme Bakery","locale":"en-GB"}'
```

The answer is `201` with `{ "site": { "id", "slug", "draftRevision", … } }`. `POST /v1/sites` takes `name` (required), and optionally `slug` (at most 54 characters, made from the name when absent), `templateId` (`classic` or `modern`, default `classic`), `locale` (`nb-NO`, `nn-NO` or `en-GB`, default `nb-NO`), `theme`, further `settings`, and `home` with the home page's `title` (at most 120 characters) and optional `description` (at most 300). Without `home` the home page's title is the locale's word for home, such as `Hjem`, `Heim` or `Home`.

**The site's address.** The renderer serves a site nobody has claimed on `<slug>-<preview token>.<host of SITES_BASE_URL>`, such as `acme-bakery-k7m2xq4d.localhost`, where the preview token is 8 random characters, so the site cannot be found by its name. Once claimed it answers on `<slug>.<host>`, and the first address redirects there. The site's `hostLabel` is the first label of the address in force. A claimed site therefore holds a hostname under the sites domain, so names of common services (`www`, `mail`, `api`, `login` and others in `builtInReservedSlugs` of `apps/api/src/services/ids.ts`), the slugs in `SITES_RESERVED_SLUGS` and the labels of the forge's own hostnames under the host (from `STUDIO_URL`, `PREVIEW_BASE_URL`, `MCP_PUBLIC_URL` and `CLOUDFLARE_CNAME_TARGET`) are reserved: sent as `slug` they answer `409 conflict` with `details.reason` `slug_reserved`, and a name that would make one gets the next free slug (`mail-2`). A slug whose `<slug>.<host>` is a [domain of a site](#names-of-the-sites-domain) answers `409 conflict` too, and a name that would make one gets the next free slug as well.

### API keys and scopes

Every `/v1` route takes `Authorization: Bearer <key>` or a Studio session (see [Studio and sign-in](#studio-and-sign-in)), except the preview document, which takes a preview token, and [shared screenshots](#shared-screenshots), whose unguessable address expires after 15 minutes. A key has the form `fk_<prefix>_<secret>` and belongs to one workspace: it sees only that workspace's sites, and a site outside it answers `404 not_found`, so its existence is not revealed. A revoked or unknown key answers `401 unauthorized`.

| Scope             | Allows                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| `sites:read`      | Listing and reading sites, pages, collections, media, the draft and snapshots; the read API       |
| `sites:write`     | Creating sites, changing settings, pages, sections, collections and items, creating preview links |
| `media:write`     | Uploading, importing, editing, reprocessing and deleting media                                    |
| `publish`         | Publishing and rolling back                                                                       |
| `content:read`    | The read API only: published content, no drafts                                                   |
| `workspace:admin` | Archiving a site, creating claim links, managing custom domains                                   |
| `bookings`        | Handling bookings and customers                                                                   |

A key without the scope an action needs answers `403 forbidden` with `details.reason` `missing_scope` and `details.scope`. A key created with `--site <siteId>` is limited to that site: it lists and reaches only that site and cannot create sites. An archived site allows reading only; every other action answers `403 forbidden` with `details.reason` `site_archived`.

### The `forge` CLI

The CLI manages workspaces, keys and claim links directly in the database of `DATABASE_URL` (from the environment or `.env`). It records each change in the audit log as `system:cli`.

```sh
npm run forge -w @forge/api -- <command>
```

| Command                                                                                | Does                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create-workspace <slug> <name>`                                                       | Creates a workspace and prints its id, slug and name; fails when the slug exists                                                                                                                                                                                                             |
| `create-key --workspace <slug> --name <name> --scopes <scope,scope> [--site <siteId>]` | Creates a key and prints it once on stdout, with its details on stderr. `--site` limits the key to one site of the workspace                                                                                                                                                                 |
| `list-keys --workspace <slug>`                                                         | Lists the workspace's keys, newest first, with prefix, scopes, last use and revocation time; never the secrets                                                                                                                                                                               |
| `revoke-key <id>`                                                                      | Revokes a key by id; it answers `401` from then on. Revoking it again keeps the first revocation time                                                                                                                                                                                        |
| `create-claim-link --site <siteId> [--email <address>] [--ttl-days <1-30>]`            | Creates a [claim link](#claim-links-and-invitations) to `STUDIO_URL` for a site nobody has claimed and prints it once on stdout, with its details on stderr. It expires after `--ttl-days` (default 14), `--email` limits it to that address, and the site's older unused links stop working |
| `purge-form-submissions`                                                               | Deletes the [contact form submissions](#contact-forms) older than `FORMS_RETENTION_DAYS` and prints how many; for a Kubernetes CronJob                                                                                                                                                       |
| `purge-customers`                                                                      | Deletes the [customers](#bookings) nothing has touched for `BOOKINGS_RETENTION_DAYS`, with their bookings and notes, and prints how many                                                                                                                                                     |
| `send-booking-reminders`                                                               | Sends the reminders of [bookings](#bookings) that are due now, through `SMTP_URL` from `MAIL_FROM` with links signed with `SESSION_SECRET` under `SITES_BASE_URL`, and prints how many                                                                                                       |
| `refresh-domains`                                                                      | Checks every pending and active [custom domain](#custom-domains) at Cloudflare and in DNS now and prints how many are active, failed and still pending. Needs the Cloudflare for SaaS or the managed DNS variables                                                                           |

`npm run forge -w @forge/api -- help` prints the commands and the known scopes.

### Routes

Every path below starts with `/v1/sites/:siteId`, except where a full path is given. The route modules in [`apps/api/src/routes/v1/`](apps/api/src/routes/v1/) and the input schemas in [`apps/api/src/services/`](apps/api/src/services/) hold the details.

| Area            | Routes                                                                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sites           | `GET /v1/sites`, `POST /v1/sites`, `GET` (the site), `PATCH /settings`, `POST /archive`, `GET /draft` (the assembled draft with its issues and `valid`)                                                     |
| Pages           | `GET /pages`, `POST /pages`, `POST /pages/reorder`, `GET`, `PATCH` and `DELETE /pages/:pageId` (the home page stays)                                                                                        |
| Sections        | `POST /pages/:pageId/sections`, `PATCH /pages/:pageId/sections/:sectionId`, `POST …/:sectionId/move`, `POST …/:sectionId/duplicate`, `DELETE …/:sectionId?revision=<n>`                                     |
| Collections     | `GET /collections`, `POST /collections`, `GET`, `PATCH` and `DELETE /collections/:collectionId`, `GET` and `POST …/:collectionId/items`, `POST …/items/reorder`, `PATCH` and `DELETE …/items/:itemId`       |
| Custom sections | `GET /custom-sections`, `GET`, `PUT` and `DELETE /custom-sections/:slug`                                                                                                                                    |
| Data sources    | `GET /data-sources`, `GET`, `PUT` and `DELETE /data-sources/:slug`, `POST /data-sources/:slug/refresh`                                                                                                      |
| Languages       | `GET /translations`, `PATCH /translations` (see [Languages](#languages)); the languages themselves are `languages` of `PATCH /settings`                                                                     |
| Media           | `GET /media` (`?kind=`, `?limit=` up to 200, default 50, `?offset=`), `POST /media`, `POST /media/import`, `GET`, `PATCH` and `DELETE /media/:mediaId`, `GET /media/:mediaId/content`                       |
| Publishing      | `POST /publish`, `GET /snapshots`, `GET /snapshots/:snapshotId` (with its document), `POST /rollback` with `{ "snapshotId" }`                                                                               |
| Previews        | `POST /preview-links`; `GET /v1/preview/document` with `Authorization: Preview <token>`; `GET /v1/screenshots/:id/:file` (a [shared screenshot](#shared-screenshots), no key)                               |
| Domains         | `GET /domains`, `POST /domains`, `POST /domains/:domainId/refresh`, `POST` and `DELETE /domains/:domainId/primary`, `DELETE /domains/:domainId` (see [Custom domains](#custom-domains))                     |
| Read API        | `GET /v1/content/sites/:siteId`, `GET /v1/content/sites/:siteId/collections/:slug`, both with `?locale=`                                                                                                    |
| Forms           | `GET /form-submissions` (`?status=`, `?limit=` up to 200, default 50, `?offset=`), `GET`, `PATCH` and `DELETE /form-submissions/:submissionId`                                                              |
| Booking setup   | `GET` and `PATCH /booking-setup`, `POST /booking-services`, `PATCH` and `DELETE /booking-services/:serviceId`, `POST /booking-employees`, `PATCH` and `DELETE /booking-employees/:employeeId`               |
| Bookings        | `GET /bookings`, `POST /bookings`, `GET` and `PATCH /bookings/:bookingId`, `GET /booking-slots`, `GET` and `POST /booking-blocks`, `DELETE /booking-blocks/:blockId`                                        |
| Customers       | `GET /customers`, `POST /customers`, `GET /customers/export`, `…/tags` and `…/fields`, `GET`, `PATCH` and `DELETE /customers/:customerId`, `POST …/:customerId/notes`, `PATCH` and `DELETE …/notes/:noteId` |

**Concurrent edits.** Each page has a `revision` and each site a `draftRevision`. A change to a page or its sections sends the page's `revision` it read (`?revision=` when removing a section). `PATCH /settings` takes the site's `draftRevision` optionally: sent, the change is refused when the draft changed since; left out, the change applies whatever the current revision. When someone changed it in between, the answer is `409 revision_conflict` with `details.currentRevision`: read again and reapply.

**Request bodies.** JSON bodies are at most 1 MB; an empty body counts as `{}`. Media uploads have their own caps per kind.

#### Media

`POST /media` takes the file as `multipart/form-data` (a `file` part and optional `alt` and `filename` fields) or as the raw body with `?filename=` and `?alt=`. `POST /media/import` takes `{ "url", "alt"?, "filename"? }`. Both answer `201` with `{ "media", "created": true }`, or `200` with the existing item and `"created": false` when the site already has a file with the same bytes.

- **Types.** The type is read from the content, never from `Content-Type`: JPEG, PNG, WebP, AVIF, GIF and SVG images, PDF documents, MP4 and WebM video, MP3, Ogg, WAV and M4A audio. An SVG with scripts, event handlers, `foreignObject`, entities or embedded documents is refused. Text files, which have no signature, are typed by the extension of their name: `.json`, `.txt` and `.csv` become documents of type `application/json`, `text/plain` and `text/csv`, stored byte for byte, when they are UTF-8 without control characters (other than tab and line breaks), at most 1 MB, and a JSON file parses. Any other text, such as HTML, is refused.
- **Limits.** `MEDIA_MAX_*_BYTES` per kind and `MEDIA_MAX_IMAGE_PIXELS` per image (see [Configuration](#configuration)).
- **Image variants.** JPEG, PNG, WebP, AVIF and GIF images are re-encoded upright in sRGB without EXIF, GPS or other metadata, and get AVIF and WebP copies at each of 480, 960, 1600 and 2400 pixels below the image's own width, plus one at its own width capped at 2400, so the widest copy shows the image at full size (animated images get WebP only). A still PNG whose re-encoded file takes more than one byte per pixel, a photo, and that has no alpha channel or one whose mean is at least 99 % of opaque (a thin transparent edge counts as opaque) is flattened onto white and stored as JPEG, and the item's `mime` is `image/jpeg`; logos, icons, screenshots and PNGs with real transparency stay PNG. `GET /media/:mediaId/content?variant=w960.webp` serves a copy; without `variant` it serves the original.
- **Reprocessing.** The MCP tool `forge_reprocess_media` rebuilds a raster image stored earlier with these rules, for an image that looks soft or a PNG photo stored as PNG. A JPEG, WebP or AVIF original is kept as it is and only its copies are made again; a PNG or GIF original is re-encoded. The new files go under storage keys of their own (a build folder below the item's), the item keeps its id, alt text and file name, the draft revision goes up and the audit log records `media.reprocess`. The old files stay in storage, since published snapshots refer to them, so the live site shows the rebuilt image after the next publish. An SVG or a file that is not an image answers `validation_failed`.
- **Import by URL.** Only `http` and `https` addresses without credentials, on port 80, 443 or one of `MEDIA_FETCH_ALLOWED_PORTS`. The address, each of at most 3 redirects and every address its host resolves to must be public (no private, loopback or link-local ranges), and the whole download must finish within `MEDIA_FETCH_TIMEOUT_MS`. A refused address answers `422 url_not_allowed` with `details.reason`; a failed download `502 fetch_failed`.
- **Deleting.** Media that pages, settings, collection items or the published snapshot still use answers `409 media_in_use` with `details.usages`.
- **Files at fixed addresses.** The setting `files`, at most 50 `{ "path", "mediaId" }`, serves media items as they are at addresses of the site, for files other services read there, such as `/.well-known/security.txt` or `/ads.txt`. A path has segments of letters, digits, `.`, `_` and `-` and ends in a file name with an extension, so it is never a page path; `.` and `..` segments, `/robots.txt`, `/sitemap.xml`, `/favicon.ico`, and paths under `/_forge/`, `/_media/`, `/_preview/`, `/.well-known/acme-challenge/` and `/.well-known/pki-validation/` are refused. Two files with one path, or a file and a redirect with one path, are the draft issue `duplicate_path`, and a file whose media item is gone `dangling_media_ref`. The [renderer](apps/renderer/README.md#files-at-fixed-addresses) serves the stored original.

#### Custom sections

A custom section is a section type of one site: a TSX component with a field list, which pages use as `custom:<slug>` like a built-in type. It is meant for content no built-in type and variant can express. The API compiles it with the [sandbox](apps/sandbox/README.md) when it is saved, and has the sandbox render every section of the type to static HTML for previews and publishing; no code of it reaches a browser. Without `SANDBOX_TOKEN` saving answers `503 sandbox_not_configured`, and every placed custom section is a draft issue.

- **Saving.** `PUT /custom-sections/:slug` takes `{ "name", "fields", "source", "dataSources"?, "revision"? }`: a field list as a collection's, the source of at most 64 KB, and the slugs of the site's [data sources](#data-sources) the section reads with `useData` (a slug the site has none for answers `400 validation_failed`); the test render runs with their current values. It answers `201` for a new section and `200` for a replaced one, with `{ customSection, propsType, sampleHtmlLength, warnings, instanceIssues }`. Replacing a section sends the `revision` it read; a stale or missing one answers `409 revision_conflict` with `details.currentRevision`. A new slug sends none. A source the sandbox refuses answers `422 invalid_custom_section` with `details.diagnostics` as the sandbox gives them: `{ stage, message, line?, column?, code? }`. Saving stores the source, fields, data sources, compiled bundle and CSS and bumps the revision.
- **Changing fields** keeps the placed sections. `instanceIssues` lists the ones whose props no longer fit (`{ pageId, pagePath, sectionId, issues }`), and the draft reports them until they are fixed.
- **Reading.** `GET /custom-sections` lists the site's custom sections without their source; `GET /custom-sections/:slug` adds the `source` and the `usages`, the page sections of the type.
- **Deleting.** `DELETE /custom-sections/:slug` answers `204`, or `409 custom_section_in_use` with `details.usages` while a page uses it.
- **Rendering.** `GET /draft` and publishing render the draft's custom sections as published, the preview document in preview mode, 50 to a sandbox request. Each render gets the site's locale, the section's page path, today's date in Norway with midnight of that day as its render time, the pages and media its props refer to, and the values of the data sources its type lists and its `dataRef` props point to. A batch to the sandbox is also cut before its JSON reaches 24 MB. The HTML goes into the document's `rendered`, by section id, and each type's CSS into its entry of `customSections`; the renderer outputs both as they are. Renders are cached in memory by bundle, props and context, so repeated previews of an unchanged draft do not reach the sandbox. A section that cannot be rendered is the issue `custom_render_failed` at the section's path, with the sandbox's code as `reason` (`runtime_error`, `timeout`, `sandbox_busy` …), or `data_too_large` for a section whose data sources hold more than 4 M characters of JSON. Outcomes of `timeout` and `worker_failed` are not cached, so the next render tries again. A preview spends at most 8 seconds rendering, so it answers within the renderer's preview timeout; sections not rendered by then have the reason `timeout` and show a notice in the preview. HTML beyond 32 M characters in total is left out, with the issue `document_too_large` at each section left out. A publish whose snapshot would hold more than 48 M characters of JSON is refused with `invalid_document` and the issue `document_too_large`.

#### Data sources

A data source is a public address answering JSON to a `GET`, such as the statistics of a booking system. Sections show its values: the `keyFigures` section type binds single values with `dataRef` fields, `{ "source": "<slug>", "path": "<path>" }`, where the path is keys and array indexes separated by dots (`stock.available`, `events.0.startsAt`) and empty for the whole value; a custom section that lists the source in `dataSources` reads the whole value with `useData` from `@forge/kit`. Values are rendered into the page on the server and follow the source without a publish.

- **Saving.** `PUT /data-sources/:slug` takes `{ "name", "url", "refreshSeconds"?, "revision"? }`: an `http` or `https` address and how often it is read again, 60–86400 seconds (default 300). The address is fetched first, under the rules of an [import by URL](#media) (public addresses only, port 80, 443 or one of `MEDIA_FETCH_ALLOWED_PORTS`, at most 3 redirects), within `DATA_FETCH_TIMEOUT_MS` and `DATA_FETCH_MAX_BYTES`, with no credentials, cookies or headers of the site. A refused address answers `422 url_not_allowed`; an answer that is an error, too late, too large or not JSON `502 fetch_failed`; both with `details.reason` (`private_address`, `status`, `timeout`, `too_large`, `not_json`, `unreachable` …). It answers `201` for a new source and `200` for a replaced one, with `{ dataSource }`: its settings, `revision`, `fetchedAt`, `value`, `fields` (`{ path, type, example }` of each value a `dataRef` can point to) and `usages`. Replacing a source sends the `revision` it read. A site has at most 10 data sources; another answers `409 conflict` with `details.reason` `too_many_data_sources`.
- **Reading.** `GET /data-sources` lists the sources with `fetchedAt` and the last fetch's `error`, without fetching. `GET /data-sources/:slug` adds the value, fetched when due, its `fields` and its `usages` (page sections bound to it and custom section types that read it); `POST /data-sources/:slug/refresh` fetches it now.
- **Deleting.** `DELETE /data-sources/:slug` answers `204`. Sections still bound to the source are draft issues `dangling_data_ref` until they are changed.
- **Values.** The API keeps each address's value in memory, at most 128 MB in all and 16 MB per workspace, and fetches it again once it is older than the source's interval; concurrent reads share one fetch, and at most 32 fetches run at once. Drafts, previews, publishing, live pages and the test render of a custom section wait at most 2 seconds for a source that already has a value: when the fetch takes longer they use that value, and the fetch goes on for later reads. A first fetch, a save and a refresh wait for the answer, up to `DATA_FETCH_TIMEOUT_MS`. A fetch that fails keeps the last good value, after a restart the published snapshot's, and is tried again after at most a minute. `GET /draft`, previews and publishing put the values in the document's `data`, by slug. A source without any value is the issue `data_source_unavailable` at `dataSources.<index>`, with the fetch's `reason`, and blocks publishing.
- **Live pages.** A publish stores the values and the compiled bundles of the custom sections that read data with the snapshot. For a published document with data sources the renderer asks `GET /internal/sites/:siteId/snapshots/:snapshotId/live`, with `Authorization: Bearer <FORMS_INTERNAL_TOKEN>`, for `{ data, rendered, maxAgeSeconds }` (`404` for a snapshot that is not the site's published one): the current values, and those custom sections rendered again with the snapshot's bundles, so edits of the draft never show before a publish. A section that does not render keeps its published HTML. `maxAgeSeconds` is the shortest interval of the snapshot's sources. The [renderer](apps/renderer/README.md#live-data) describes how pages use the answer.

#### Languages

A site is written in its main language, `locale` of its settings, and can be shown in further ones too. The languages are those of `localeInfo` in [`packages/schema/src/locales.ts`](packages/schema/src/locales.ts): `nb-NO`, `nn-NO`, `en-GB`, `sv-SE`, `da-DK`, `de-DE`, `fr-FR`, `es-ES` and `pl-PL`, each with its prefix (`/en`, `/sv` …). Every page and section exists once; a further language holds a translation of each text people entered, and the renderer serves the site in it under the language's prefix (`/en`, `/en/about-us`).

- **Adding a language.** `PATCH /settings` with `languages`: `[{ "locale": "en-GB", "live": false }]`, each language once and never the main one (`400 validation_failed` otherwise). Previews show every language at once; the published site shows those with `live: true` after the next publish. Removing a language keeps its translations, so adding it again brings them back.
- **What is translated.** Every text and rich text field of sections, the header, the footer and collection items, link labels and image descriptions, page titles and descriptions, the title template, site description and social image description of `seo`, notes of opening-hours exceptions and the descriptions of media. Fields declared `translate: false` (e-mail addresses, phone numbers, postal addresses, the form's recipient, a video's address), select values and texts without a letter (`08:00–16:00`) are not. Interface text such as form labels and weekday names comes from the sections in each language.
- **Reading.** `GET /translations` answers `{ siteId, draftRevision, locale, languages, texts, pages }`. `texts` holds each text of the draft once, however often it is used: `{ key, kind, source, maxLength?, multiline, mustContain?, uses, translations, suggestions }`, where `key` names the original text, `uses` lists each place with its document `path`, page, section, item or media id and `field`, and `translations` and `suggestions` are by locale. A suggestion is offered for a text without a translation whose place had a translated text before it was edited. `languages` gives each further language with `live`, `translated` and `total`; `pages` each page with its address per language.
- **Translating.** `PATCH /translations` takes `{ "texts": [{ "key", "locale", "value" }], "paths": [{ "pageId", "locale", "path" }] }` and changes only what it names; a `null` or empty value removes a translation, and a `null` path returns a page to its main-language path. A translation is the same kind as its original (text, or a rich text document) and keeps to `maxLength`, `multiline` and `mustContain` of every place the text is used; an unknown key, a language the site does not have or a value that breaks a limit answers `400 validation_failed` with each problem's path. The home page keeps `/` in every language, and an address is sent without the language's prefix (`/about-us`, not `/en/about-us`, which answers `400 validation_failed`); an address another page has in that language answers `409 conflict`. It answers like `GET /translations` and bumps the draft revision; the audit log records `translations.update` with the languages and counts.
- **Draft and publishing.** Translations follow the original text, not its place, so moving a section or reordering items keeps them, and a text without a translation shows in the main language: missing translations never block a publish. The draft carries the translations its texts use, of every further language, or of live ones only for `GET /draft` and a publish, in the document's `translations` by locale; each language's document is validated too, and its issues carry `locale`. A main-language page whose path starts with a further language's prefix is the issue `language_prefix_taken`. Custom sections are rendered again from their translated props for each language; a preview renders the languages in what is left of its 8 seconds.
- **Adding a language to Web Forge.** Add it to `localeInfo` with its prefix, its own name and its Open Graph locale, then add a module for it to [`packages/sections/src/messages/`](packages/sections/src/messages/) (the interface text) and to [`packages/kit/src/locales/`](packages/kit/src/locales/) (weekday and month names, how it writes dates, numbers and prices, without `Intl`, as custom sections render where it is missing), and its word for home to `homeTitles` in `apps/api/src/services/sites.ts`. The type checker names every catalogue that lacks the language. The Studio takes language names from the browser.

#### Publishing and history

`GET /draft` assembles the draft, reads its data sources, renders its custom sections and lists its issues. `POST /publish` refuses a draft with issues, including a data source without a value and custom sections that fail to render, with `422 invalid_document` and `details.issues`; otherwise it stores the draft as the next snapshot, makes it the published one and answers `201` with the snapshot. It renders the draft's custom sections without holding up edits; when the draft changes meanwhile, it reads and renders it once more, and when it changes again, it answers `409 draft_changed`: publish again. `GET /snapshots` lists the snapshots newest first, marking the published one. `POST /rollback` publishes an earlier snapshot of the same site again and leaves the draft as it is.

#### Preview links

`POST /preview-links` takes `{ "path"?, "ttlSeconds"? }` (path default `/`, lifetime 60–21600 seconds, default 3600) and answers `{ "token", "url", "expiresAt" }`. The URL is `<PREVIEW_BASE_URL>/_preview/<token><path>`; anyone holding it sees the draft until it expires, so creating one takes `sites:write`. The token is signed with `PREVIEW_SIGNING_SECRET`, which only the API holds: the renderer forwards it to `GET /v1/preview/document`, which answers the draft document and its issues, or `401 invalid_preview_token` when the token is invalid or expired.

#### Shared screenshots

`forge_screenshot_page` with `link: true` stores the image in the media bucket under `screenshots/<id>` for 15 minutes and answers its public address, `<MCP_PUBLIC_URL without /mcp>/v1/screenshots/<id>/screenshot-<viewport>.<webp|jpg>`, for tools that fetch a file by address, such as an e-mail attachment. The id is the expiry in Unix seconds and 32 random bytes; `GET /v1/screenshots/:id/:file` takes no key and serves the image with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff` and `X-Robots-Tag: noindex, nofollow`, and answers `404 not_found` once it has expired or for an id it does not know. The last segment is only a file name and is not checked. The API deletes expired images a minute after start and every 15 minutes.

#### Read API

`GET /v1/content/sites/:siteId` answers the published site document, and `GET /v1/content/sites/:siteId/collections/:slug` one published collection with `{ "collection", "items" }`. A key needs `content:read` or `sites:read`. Both answer `404 not_found` until the site is published, and send the published snapshot's id as `ETag` with `Cache-Control: private, no-cache`. Send it back as `If-None-Match` to get `304` while nothing new is published. With `?locale=` they answer in that language: the document translated as the renderer shows it, or `404 not_found` for a language the published site does not show; the `ETag` then names the language too.

#### Contact forms

A `contact` section shows a contact form unless `showForm` is `false`. Its props choose the inputs and where messages go:

| Prop                                                    | Default                                      | Does                                                                                  |
| ------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------- |
| `nameInput`, `emailInput`, `phoneInput`, `messageInput` | `required`, `required`, `hidden`, `required` | `required`, `optional` or `hidden` for each input                                     |
| `consentText`                                           | none                                         | Set, visitors tick a box with this text before sending; the submission keeps the text |
| `privacyLink`                                           | none                                         | A link shown in the form, usually to the site's privacy page                          |
| `recipient`                                             | the business e-mail of the site settings     | The address messages are e-mailed to; publishing refuses one that is not an address   |
| `formHeading`, `successMessage`                         | the template's text in the site's language   | The form's heading, and what the page says after sending                              |

The [renderer](apps/renderer/README.md#contact-forms) receives the posts on the site's host, drops bots (a honeypot input and a signed time stamp: a post sooner than 3 seconds after the page was rendered) and forwards the rest, with the visitor's address from `X-Real-IP` only when the connection comes from one of the renderer's `RENDERER_TRUSTED_PROXIES`, to `POST /internal/forms/submissions` with `Authorization: Bearer <FORMS_INTERNAL_TOKEN>`. That route is for the renderer inside the cluster: keep `/internal` off the public ingress. The API then:

1. **Finds the form** in the site's published snapshot, which the post must name: a post from an older snapshot, an archived site or a section without a form answers `404 form_not_found`. A post from a page in a further [language](#languages) names its `locale` and the page path with the prefix; the form's texts, such as the consent text the submission keeps, are then that language's, and the e-mail stays in the main language.
2. **Checks the values** against that form: only the inputs the form shows are kept, trimmed; the name may be 200 characters, the e-mail 320 and a valid address, the phone 50 and the message 5000; a value with a control character other than tab and line break is `invalid`; required inputs and the consent box must be filled in. Otherwise it answers `422 invalid_submission` with `details.issues` (`{ field, reason }`, `reason` `required`, `too_long` or `invalid`).
3. **Checks Turnstile**, when `TURNSTILE_SECRET_KEY` is set: a post without an answer Cloudflare's Siteverify accepts, solved on the hostname the post was sent to, answers `400 captcha_failed`.
4. **Applies the rate limits**, counted in Postgres: `FORMS_RATE_LIMIT_PER_IP` submissions per visitor and site in 10 minutes (an IPv6 visitor is their /64, and posts without a valid address share one count per site), and `FORMS_RATE_LIMIT_PER_SITE` per site in an hour. Beyond them it answers `429 rate_limited`.
5. **Stores the submission** with status `new`: the values, the page path and section id, an HMAC-SHA256 of the visitor's address with `FORMS_IP_SALT` (32 hex digits) and the user agent (300 characters at most).
6. **E-mails it**, once the site is claimed, through `SMTP_URL` from `MAIL_FROM` to the form's recipient, as plain text and HTML, with the submitter's e-mail as `Reply-To` and the time in Norwegian time (`26.11.2026 kl. 14:30`). The subject is `Ny melding fra nettsiden: <site name>`, or `New message from your website: <site name>` for a site whose main language is not bokmål or nynorsk; booking e-mails follow the same rule. A failed e-mail keeps the submission, with `mailStatus` `failed`. A site nobody has claimed yet, or a form without a recipient, gives `skipped`: the owner reads those messages in the inbox after [claiming the site](#claim-links-and-invitations).

**Inbox.** The routes under `/v1/sites/:siteId/form-submissions` take a session or a key like the rest of `/v1`: reading needs `sites:read` (any member), changing the status and deleting `sites:write` for keys and the role `owner`, `editor` or `staff` for people. A submission is `{ id, createdAt, pagePath, sectionId, status, data, mailStatus }`, with `data` holding `name`, `email`, `phone`, `message` and `consent` as filled in; a `skipped` submission adds `mailSkippedReason` (`site_unclaimed` or `no_recipient`); platform admins also get `ipHash` and `userAgent` from `GET …/:submissionId`. The list answers `{ items, total }` newest first, `GET` and `PATCH` (body `{ status }`, one of `new`, `read` and `spam`) answer `{ submission }`, and `DELETE` answers `204`. The audit log records status changes and deletions with the submission's id only.

**Retention and privacy.** Submissions older than `FORMS_RETENTION_DAYS` are deleted once a day by the API, one process at a time across replicas, and by [`purge-form-submissions`](#the-forge-cli). Logs carry the ids of submissions and sites, never what was sent, an e-mail address or a visitor's address.

#### Bookings

Bookings live in their own tables, not in the site document: services, hours and bookings take effect at once, without a publish. All times are in Norwegian time and stored as instants.

- **Setup.** `GET /booking-setup` answers `{ settings, services, employees }` to anyone who may read the site. `PATCH /booking-setup` changes the settings sent: `enabled` (default `false`), `slotIntervalMinutes` (5–240, default 15), `minNoticeMinutes` (0–43200, default 120), `horizonDays` (1–365, default 60), `cancelNoticeHours` (0–720, default 24), `reminderHours` (0–168, default 24; 0 sends none), `notifyEmail` and `hours` (opening hours as in the business details; `null` uses the published opening hours). A service is `{ name, description?, durationMinutes (5–720), bufferMinutes? (0–240), price? (free text), confirmation? (automatic or manual), active?, position? }`; an employee `{ name, title?, email?, hours?, active?, position?, serviceIds }`, whose `hours` default to the site's. A site has at most 100 services and 50 employees; another answers `409 conflict` with `details.reason` `limit`. Deleting a service or employee that upcoming bookings hold answers `409 conflict` with `details.reason` `has_bookings`: deactivate it instead. Changing the setup needs `bookings_setup`: owners and editors, and keys with `sites:write`.
- **Free times.** `GET /booking-slots?serviceId=&employeeId=&from=&to=` (ISO dates, at most 42 days) answers `{ days: [{ date, slots: [{ startsAt, employeeIds }] }] }`: the start times, every `slotIntervalMinutes` from the start of an interval, at which the service fits in the employee's hours that day and neither their bookings, with each booking's buffer, nor time off overlap the service and its buffer. Without `employeeId` it answers for every active employee who does the service; with `except=<bookingId>` the time of the booking being moved counts as free.
- **Bookings.** `GET /bookings` takes `?from=` and `?to=` (instants), `?status=` (comma-separated), `?employeeId=`, `?customerId=`, `?limit=` (up to 500, default 100) and `?offset=`, and answers `{ items, total }`, earliest first. `POST /bookings` takes `{ serviceId, employeeId, startsAt, customerId }` or `{ …, customer: { name, email?, phone? } }`, an optional `comment` and `notify`, and books the employee at once, confirmed, at any time that no booking or time off overlaps; otherwise it answers `409 slot_taken`. `PATCH /bookings/:bookingId` takes a `status`, or a new `startsAt` and `employeeId`, and `notify`. A booking goes from `requested` to `confirmed`, `declined` or `cancelled`, from `confirmed` to `cancelled`, `completed` or `no_show`, and from `completed` or `no_show` back to `confirmed`; any other change answers `409 conflict` with `details.reason` `status`. Bookings of one site are made one at a time, so two cannot take the same time. Booking needs `bookings`: owners and staff, and keys with the scope `bookings`.
- **Time off.** `GET /booking-blocks?from=&to=` (instants, at most a year apart) lists it, `POST /booking-blocks` takes `{ employeeId?, startsAt, endsAt, note? }` (without `employeeId` it closes the whole business) and `DELETE` removes it. Bookings it overlaps stay; no new ones are offered then.
- **Customers.** A booking with an e-mail address belongs to the customer with that address, whose name and details stay as they are; only a missing phone is filled in. Without a match the booking makes a new customer. A customer holds up to 30 free fields, such as `{ "Plan Tier": "Pluss" }`: keys of 1–40 and values of 1–200 characters, trimmed, no two keys differing only by case. `POST` and `PATCH` take them as `fields`, and a `PATCH` with `fields` replaces them all. `GET /customers?q=&tag=&field=&fieldValue=&limit=&offset=` searches names, addresses, phone numbers and field values, keeps the customers holding the key `field` (with `fieldValue`, holding it with that value) and answers `{ items, total }` by name, each with `bookings` and `lastBookingAt`. `GET /customers/:customerId` answers `{ customer, notes, timeline }`, where the timeline holds the customer's bookings, notes and the contact form messages from the same address, newest first. `DELETE` deletes the customer with their bookings and notes. Notes are changed and deleted by their author or an owner. `GET /customers/tags` answers `{ tags }`, each tag of the site's customers with how many hold it (`customers`), most used first. `GET /customers/fields` answers `{ fields }`, each key of the site's customers with how many hold it (`customers`) and its 50 most used `values`, each with how many hold it, most used first. `GET /customers/export` answers every customer as CSV, with a column per field key after the fixed columns, and records the export in the audit log.
- **On the website.** A `booking` section lets visitors book once the site is claimed and `enabled` is on; until then it shows the business's phone and e-mail. Its script talks to the [renderer](apps/renderer/README.md#booking), which forwards to `/internal/sites/:siteId/snapshots/:snapshotId/bookings/:sectionId` (what it offers, `/slots`, and `POST` to book) and `/internal/sites/:siteId/bookings/manage` and `/cancel` with the internal token. The API offers the active services some active employee does, and only times the website rules allow (`minNoticeMinutes`, `horizonDays`). A booking is checked like a contact form submission: the section's inputs (name and e-mail always, `phoneInput` and `commentInput` as set, the consent box when `consentText` is set), Turnstile, and `BOOKINGS_RATE_LIMIT_PER_IP` website bookings per visitor and site in 10 minutes and `BOOKINGS_RATE_LIMIT_PER_SITE` per site in an hour, counted on the database's clock. It goes to the chosen employee or the first one free, as `confirmed`, or `requested` for a service whose `confirmation` is `manual`; a time no longer free answers `409 slot_taken`, a section that takes no bookings `404 booking_not_found`.
- **Links.** Every e-mail to a customer about a booking that holds its time links to `<site><page>#booking=<id>.<HMAC>`: the page it was booked on, or for a booking made in the Studio the first published page with a booking section, on the site's active primary domain or its hostname under `SITES_BASE_URL`. The HMAC's key is derived from `SESSION_SECRET`, so changing it stops the links working. With the link the customer sees the booking and can cancel it until `cancelNoticeHours` before it starts; later the API answers `409 conflict` with `details.reason` `too_late`, and for a booking already cancelled, declined or over with `status`.
- **E-mail.** Once the site is claimed, the customer gets an e-mail when they book on the website or staff book for them, when their booking is confirmed, declined, cancelled or moved (unless a staff request sends `notify: false`), and a reminder `reminderHours` before a confirmed booking. The employee gets one for each new, moved, cancelled and declined booking of theirs, except for changes they make themselves, and the business (`notifyEmail`, else the business e-mail) one for each booking made and cancelled on the website. E-mails go through `SMTP_URL` in the site's language; a failed one is logged with the booking's id and does not undo the change.
- **Jobs and retention.** The API sends due reminders every five minutes, each once even with several replicas, and once a day deletes the customers nothing has touched for `BOOKINGS_RETENTION_DAYS` (no change, no booking made or starting, no note written since), with their bookings and notes. [`send-booking-reminders`](#the-forge-cli) and [`purge-customers`](#the-forge-cli) do the same on demand. The audit log records every change with ids only, never names, addresses or notes.

### Rate limits

The API counts requests in memory, per process:

- **Per client address**, before authentication: 600 requests a minute across `/auth`, `/v1` and `/mcp`, with bursts up to that many. The address is `X-Real-IP` when the connection comes from a private or loopback address, where the ingress runs, else the connection's own; an IPv6 address counts by its /64. `GET /v1/preview/document`, which only the renderer calls, is not counted.
- **Per API key or person**, for what costs the most, in 10 minutes: 200 media uploads, imports and reprocessings, 120 preview links, 60 custom section saves, 30 publishes, 30 domain additions and checks, and 60 data source refreshes, through REST and MCP alike.

Beyond a limit the answer is `429 rate_limited` with `Retry-After` in seconds.

### Errors

Every error answers `{ "error": { "code", "message", "details"? } }`. Clients branch on `code`; `message` is for people and may change. Every answer carries an `X-Request-Id` header, which the log lines of the request carry as well.

| Code                     | Status | When                                                                                                                                                                                                                                 |
| ------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bad_request`            | 400    | The request is malformed, such as a broken multipart body                                                                                                                                                                            |
| `validation_failed`      | 400    | The body or query breaks the input schema; `details` lists `{ path, message }` per problem                                                                                                                                           |
| `captcha_failed`         | 400    | A contact form submission lacks a Turnstile answer that Cloudflare accepts                                                                                                                                                           |
| `unauthorized`           | 401    | The API key is missing, malformed, unknown or revoked, or there is no valid session                                                                                                                                                  |
| `invalid_preview_token`  | 401    | The preview token is missing, invalid or expired                                                                                                                                                                                     |
| `forbidden`              | 403    | The key lacks a scope, is limited to one site, the role does not allow the action, a route is for people only, or the site is archived; see `details.reason`                                                                         |
| `csrf_refused`           | 403    | A cookie-authenticated write lacks `X-Forge-Studio: 1` or comes from another origin                                                                                                                                                  |
| `claim_email_mismatch`   | 403    | The claim link is for another e-mail address                                                                                                                                                                                         |
| `invite_email_mismatch`  | 403    | The invitation is for another e-mail address                                                                                                                                                                                         |
| `not_found`              | 404    | No such route or resource, or one the key or person may not see                                                                                                                                                                      |
| `form_not_found`         | 404    | A contact form submission names no form of the site's published snapshot                                                                                                                                                             |
| `booking_not_found`      | 404    | A website booking names no booking section of the site's published snapshot, or the site takes no bookings                                                                                                                           |
| `method_not_allowed`     | 405    | The route does not take the method, such as `GET /mcp`                                                                                                                                                                               |
| `conflict`               | 409    | A slug, page path or hostname is taken or reserved, the home page cannot be deleted, a page holds 100 sections, an invited address is already a member, or a domain or data source limit; see `details.reason`                       |
| `revision_conflict`      | 409    | The page, site, custom section or data source changed since it was read; `details.currentRevision`                                                                                                                                   |
| `draft_changed`          | 409    | The draft kept changing while it was being published; publish again                                                                                                                                                                  |
| `media_in_use`           | 409    | The media is still used; `details.usages`                                                                                                                                                                                            |
| `custom_section_in_use`  | 409    | Pages still use the custom section; `details.usages`                                                                                                                                                                                 |
| `last_owner`             | 409    | The change would leave the site without an owner                                                                                                                                                                                     |
| `slot_taken`             | 409    | A booking or time off already holds the time of the booking                                                                                                                                                                          |
| `claim_used`             | 410    | The claim link has been used or revoked                                                                                                                                                                                              |
| `claim_expired`          | 410    | The claim link has expired                                                                                                                                                                                                           |
| `invite_used`            | 410    | The invitation has been used or revoked                                                                                                                                                                                              |
| `invite_expired`         | 410    | The invitation has expired                                                                                                                                                                                                           |
| `payload_too_large`      | 413    | The body or file exceeds its limit; `details.maxBytes`                                                                                                                                                                               |
| `unsupported_media_type` | 415    | The file is not an accepted type, cannot be read, or is an unsafe SVG                                                                                                                                                                |
| `invalid_props`          | 422    | Section props, a header, a footer or item data break their type; `details.issues`                                                                                                                                                    |
| `invalid_document`       | 422    | The draft has issues that block publishing; `details.issues`                                                                                                                                                                         |
| `url_not_allowed`        | 422    | An import or data source address is refused; `details.reason`                                                                                                                                                                        |
| `invalid_hostname`       | 422    | A custom domain's hostname is refused; `details.reason`                                                                                                                                                                              |
| `invalid_custom_section` | 422    | The sandbox does not compile the custom section; `details.diagnostics`                                                                                                                                                               |
| `invalid_submission`     | 422    | A contact form submission is not filled in correctly; `details.issues`                                                                                                                                                               |
| `rate_limited`           | 429    | Too many submissions or bookings from a visitor or for a site, or too many requests to the API ([Rate limits](#rate-limits)): then `details.reason` `address_limit` or `action_limit`, `details.retryAfterSeconds` and `Retry-After` |
| `internal_error`         | 500    | An unexpected failure, logged with the request id                                                                                                                                                                                    |
| `fetch_failed`           | 502    | An import's or data source's host did not resolve, answered an error, redirected too often or timed out, or a data source's answer is too large or not JSON; `details.reason` for data sources                                       |
| `cloudflare_failed`      | 502    | The Cloudflare API refused the token, ran out of quota, rate limited, failed or did not answer; `details.reason`                                                                                                                     |
| `auth_not_configured`    | 503    | Sign-in with Google is requested but no Google client is configured                                                                                                                                                                  |
| `domains_not_configured` | 503    | A custom domain is added, checked or removed, but the Cloudflare setup its kind needs (Cloudflare for SaaS or managed DNS) is not configured                                                                                         |
| `sandbox_not_configured` | 503    | A custom section is saved but the API has no `SANDBOX_TOKEN`                                                                                                                                                                         |
| `sandbox_busy`           | 503    | The sandbox is busy; `details.retryAfterSeconds`                                                                                                                                                                                     |
| `sandbox_unavailable`    | 503    | The sandbox did not answer, or refused the request                                                                                                                                                                                   |

## MCP server

The API serves an MCP server at `POST /mcp` (Streamable HTTP, stateless: no sessions, one server per request), through which agents build sites with the same services, scopes and checks as the content API. Other methods answer `405`. A request body is at most 16 MB, room for a 10 MB upload as base64.

**Authentication.** Every request sends a workspace API key as `Authorization: Bearer fk_…` (create one with [`create-key`](#the-forge-cli)). A missing, unknown or revoked key answers `401` with a `WWW-Authenticate` header. The tools act as the key: they see its workspace, or its one site, and need the scopes below.

**Host and Origin.** Against DNS rebinding, the `Host` header, and the `Origin` header when a client sends one, must name a hostname in `MCP_ALLOWED_HOSTS` or the host of `MCP_PUBLIC_URL`; any other answers `403`. A deployment sets `MCP_PUBLIC_URL` to the endpoint's public address (`https://api.example.com/mcp`), and adds further hostnames it is reached on to `MCP_ALLOWED_HOSTS`.

**Connecting a client.** Most MCP clients take the address and the header in their configuration, for example:

```json
{
  "mcpServers": {
    "web-forge": {
      "url": "http://localhost:3100/mcp",
      "headers": { "Authorization": "Bearer fk_<prefix>_<secret>" }
    }
  }
}
```

### Tools

| Area            | Tools                                                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery       | `forge_get_guide`, `forge_list_templates`, `forge_list_section_types`, `forge_get_section_type`                                                                                                                     |
| Sites           | `forge_list_sites`, `forge_create_site`, `forge_get_site`, `forge_update_site_settings`, `forge_archive_site`                                                                                                       |
| Domains         | `forge_list_domains`, `forge_add_domain`, `forge_check_domain`, `forge_set_primary_domain`, `forge_remove_domain`                                                                                                   |
| Pages           | `forge_create_page`, `forge_get_page`, `forge_update_page`, `forge_delete_page`, `forge_reorder_pages`                                                                                                              |
| Sections        | `forge_set_page_sections`, `forge_add_section`, `forge_update_section`, `forge_move_section`, `forge_duplicate_section`, `forge_remove_section`                                                                     |
| Collections     | `forge_list_collections`, `forge_create_collection`, `forge_update_collection`, `forge_delete_collection`, `forge_list_items`, `forge_create_item`, `forge_update_item`, `forge_delete_item`, `forge_reorder_items` |
| Custom sections | `forge_get_custom_section_guide`, `forge_list_custom_sections`, `forge_get_custom_section`, `forge_save_custom_section`, `forge_delete_custom_section`                                                              |
| Data sources    | `forge_list_data_sources`, `forge_get_data_source`, `forge_save_data_source`, `forge_delete_data_source`                                                                                                            |
| Languages       | `forge_get_translations`, `forge_set_translations`                                                                                                                                                                  |
| Media           | `forge_import_media`, `forge_upload_media`, `forge_list_media`, `forge_update_media`, `forge_reprocess_media`, `forge_delete_media`                                                                                 |
| Publishing      | `forge_validate_site`, `forge_create_preview_link`, `forge_screenshot_page`, `forge_publish_site`, `forge_list_snapshots`, `forge_rollback_site`, `forge_create_claim_link`                                         |
| Booking setup   | `forge_get_booking_setup`, `forge_update_booking_settings`, `forge_save_booking_service`, `forge_delete_booking_service`, `forge_save_booking_employee`, `forge_delete_booking_employee`                            |

The discovery tools and `forge_get_custom_section_guide` work with any key; `forge_get_section_type` for a `custom:<slug>` type takes the `siteId` and needs `sites:read`. The tools that list, get or validate need `sites:read`; creating and changing sites, pages, sections, collections and items, custom sections, data sources, translations, the booking setup, preview links and screenshots need `sites:write`; importing, uploading, changing, reprocessing and deleting media `media:write`; publishing and rolling back `publish`; archiving a site, creating claim links, and adding, checking, making primary and removing domains `workspace:admin`. A refused call is a tool error whose text is the JSON `{ code, message, details?, hint? }`, with the codes of [Errors](#errors) and a `hint` that tells the agent what to do next.

`forge_get_section_type` takes `type` for one section type, or `types` for several at once, answered as `{ sectionTypes: [...] }`. `forge_create_site` takes the home page's `title` and `description` as `homePage`, and `forge_update_site_settings` takes `draftRevision` optionally, as `PATCH /settings` does.

The domain tools answer each domain as the Studio's domain card shows it, for the agent to carry on without the Studio: every record with `required` and a `note` on its purpose, and `next: { action, steps }`, where `action` is one of `create_dns_records` (pending, ownership record not found), `wait_for_certificate` (pending, ownership record found), `make_primary` (active, not primary), `fix_records` (failed, a refresh can bring it back), `add_again` (failed as `deleted` or `ownership_not_verified`), `contact_operator` (blocked, or a failed domain of the forge's own zones) or `none`, and `steps` say what to do in order, naming the tool to call. The summary text holds the same card. An API key adds `custom` domains only, also to a site nobody has claimed yet; the refusals carry hints by `details.reason` (see [Custom domains](#custom-domains)).

An agent places a custom section with the section tools and the type `custom:<slug>`. `forge_get_custom_section_guide` is the guide to writing one: the source rules, the `@forge/kit` exports, styling, limits and the diagnostics. `forge_save_custom_section` answers a source that does not compile as a tool error `invalid_custom_section` with the diagnostics, so the agent can fix its code and save again.

`forge_save_data_source` and `forge_get_data_source` answer a source's `fields`, the values a `dataRef` can point to, and its value, cut after 16 000 characters as JSON with `valueTruncated`. The authoring guides tell agents to use a data source only for live figures the source site showed, and show it with the `keyFigures` section type or a custom section.

`forge_screenshot_page` exists only when `SCREENSHOT_TOKEN` is set. It needs the [screenshot service](#screenshot-service) at `SCREENSHOT_URL`, with the same token, and the renderer serving previews at `SCREENSHOT_PREVIEW_BASE_URL` (or `PREVIEW_BASE_URL`), which the service's `SCREENSHOT_ALLOWED_PREFIXES` must allow. It captures the whole page or the first screen, or with `sectionId` one section, the header or the footer at full size; an id the page does not show is the tool error `not_found`. The service waits for the page's images and draws embeds such as maps as grey boxes labelled with their title, and the tool's summary says when the image is cut or images had not loaded. The API asks for WebP. When the WebP is over 4 MB it takes a JPEG instead, and refuses with `image_too_large` when that is over 4 MB too; when the WebP is cut, it takes a JPEG that fits in 4 MB and shows more of the page. With `link: true` the tool also answers a public address of the image that works for 15 minutes, `{ url, expiresAt }` as structured content (see [Shared screenshots](#shared-screenshots)).

### Resource and prompt

- **`forge://guide`** (Markdown): the authoring guide, also returned by `forge_get_guide`. It holds the workflow for rebuilding a business's website and the rules for sections, content, the theme, accessibility, images and SEO.
- **`rebuild_site`** with `sourceUrl` and `businessName`: the steps for recreating a business's website from its current one, from studying the source to publishing and creating a claim link for the owner.

## Studio and sign-in

The [Studio](apps/studio/README.md) is where people edit the sites they are members of. They sign in with Google, the API keeps their session in a cookie, and every `/v1` route takes that session as it takes an API key, deciding per site what the person may do.

**Serving.** With `STUDIO_DIST_DIR` set to the built Studio (`npm run build -w @forge/studio` writes `apps/studio/dist/`), the API serves it on its own origin: every `GET` outside `/v1`, `/auth`, `/mcp`, `/internal`, `/healthz` and `/readyz` answers a file of the build, or `index.html` for the Studio's own routes. `STUDIO_URL` is then the API's public address. In development the Studio runs on Vite at <http://localhost:5173>, which proxies `/v1` and `/auth` to the API on port 3100, so the browser sees one origin there as well.

### Signing in

- **Google.** Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` together; without them `/auth/google/*` answers `503 auth_not_configured`. In the Google Cloud console, create an OAuth client of type _Web application_ with the Studio's origin (`STUDIO_URL` without a path) as authorised JavaScript origin and `AUTH_CALLBACK_URL` (default `<STUDIO_URL>/auth/google/callback`) as authorised redirect URI. `GET /auth/google/start?returnTo=<path>` sends the browser to Google, and the callback signs the person in and returns to `returnTo`, a path on the Studio's origin. Only a verified Google address is accepted, and an address belongs to one Google account: signing in with another account of the same address is refused. A failed sign-in answers a page with a link back to the sign-in screen.
- **Development login.** With `AUTH_DEV_LOGIN=true`, which the API accepts only with `NODE_ENV=development`, `GET /auth/dev-login?email=<address>&name=<name>&returnTo=<path>` signs in that address without Google.
- **Signing out.** `POST /auth/logout` ends the session and answers `204`.

**Sessions.** A session is the cookie `forge_session` (`HttpOnly`, `SameSite=Lax`, and `Secure` with `NODE_ENV=production`). It lasts 30 days from its last use, renewed at most once a day, and the database holds only a hash of its token. A request with an `Authorization` header is authenticated by its API key alone.

**Cookie-authenticated writes.** A request that rides on the session cookie with any method other than `GET`, `HEAD` and `OPTIONS` must send `X-Forge-Studio: 1` and, when it sends an `Origin` header, the origin of `STUDIO_URL`; otherwise it answers `403 csrf_refused`.

### Roles

A member of a site holds one or more roles and may do what any of them allows:

| Who            | May                                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------------------- |
| `editor`       | Read and edit the site, upload and change media, publish and roll back, handle the inbox and set up booking           |
| `staff`        | Read the site, handle the inbox, and handle bookings and customers                                                    |
| `owner`        | Everything an editor and staff may, and manage members, invitations and custom domains, and archive the site          |
| Platform admin | Everything on every site, list every site, and create sites in a workspace named by `workspaceId` in `POST /v1/sites` |

Platform admins are the people whose sign-in address is in `PLATFORM_ADMIN_EMAILS` (any case), checked on every request, so it applies to existing sessions too. To anyone else, a site they are not a member of answers `404 not_found`, and an action their roles do not allow `403 forbidden` with `details.reason` `role` and `details.roles`. `GET /v1/sites/:siteId` answers the site with `actions`, the actions the caller's roles or a key's scopes allow: `read`, `write`, `media`, `publish`, `manage_members`, `inbox`, `bookings` and `bookings_setup`. An archived site allows reading only, whatever `actions` holds. A site always keeps at least one owner. Keys reach the member routes with `workspace:admin`; the routes for the signed-in person (`/v1/me`, `/v1/claims/*`, `/v1/invites/*`) refuse keys with `403 forbidden` and `details.reason` `people_only`.

### Claim links and invitations

**Claim links** hand a site an agent built to the business owner. An agent creates one with the MCP tool `forge_create_claim_link` (with `workspace:admin`), an operator with [`create-claim-link`](#the-forge-cli), and a platform admin or owner on the Studio's People screen (`POST /v1/sites/:siteId/claim-links`), all only while nobody has claimed the site; for a claimed site creating one answers `409 conflict` (`site_claimed`) and redeeming one `410 claim_used`, and the owners invite people instead. The link is `<STUDIO_URL>/claim#<token>`, with the token in the fragment, which browsers never send to a server; it works once, expires after `ttlDays` (1–30, default 14), and with an `email` only for the person signed in with that address. Creating a link stops the site's older unused links. Redeeming it makes the signed-in person an owner, marks a draft site as claimed and stops the site's other unused links. Removing a member, or taking the owner role from them, stops the unused claim links and open invitations that member created on the site, and revoking an API key those it created on any site.

**Invitations** add members. An owner invites an address with one or more of the roles `owner`, `editor` and `staff`; the invitation is `<STUDIO_URL>/invite#<token>`, works once, for 14 days, and only for the person signed in with that address. Inviting the address again revokes its open invitation. Accepting adds the invited roles to the ones the person holds.

### Studio routes

| Route                                        | Answers                                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `GET /v1/me`                                 | `{ user: { id, email, name, avatarUrl }, isPlatformAdmin, sites: [{ id, name, slug, roles, status }] }`          |
| `GET /v1/claims/:token`                      | `{ site: { id, name }, expiresAt, emailRequired, emailMatches }`                                                 |
| `POST /v1/claims/:token/redeem`              | `{ siteId }`                                                                                                     |
| `GET /v1/invites/:token`                     | `{ site: { id, name }, roles, expiresAt, emailMatches }`                                                         |
| `POST /v1/invites/:token/accept`             | `{ siteId }`                                                                                                     |
| `GET /v1/sites/:siteId/members`              | `{ members: [{ userId, email, name, roles, isYou }], invites: [{ id, email, roles, expiresAt }] }`, owners first |
| `PATCH /v1/sites/:siteId/members/:userId`    | Body `{ roles }`, which replaces the member's roles; answers `{ member }`                                        |
| `DELETE /v1/sites/:siteId/members/:userId`   | `204`                                                                                                            |
| `POST /v1/sites/:siteId/invites`             | Body `{ email, roles }`; answers `201` with `{ url, expiresAt }`                                                 |
| `DELETE /v1/sites/:siteId/invites/:inviteId` | `204`                                                                                                            |
| `GET /v1/sites/:siteId/claim-links`          | `{ claimLinks: [{ id, email, status, expiresAt, usedAt, createdBy, createdAt }] }`, newest first, without tokens |
| `POST /v1/sites/:siteId/claim-links`         | Body `{ email?, ttlDays? }`; answers `201` with `{ url, expiresAt, claimLink }`                                  |
| `DELETE /v1/sites/:siteId/claim-links`       | Stops the site's unused claim links; answers `{ revoked }`                                                       |

The claim link routes take the `manage_members` permission: owners, platform admins and keys with `workspace:admin`. A link's `status` is `active`, `used`, `revoked` or `expired`.

The errors of these routes, besides `401 unauthorized` without a valid session:

- **Claim links and invitations:** `404 not_found` for an unknown token, `410 claim_used` or `invite_used` for one used or revoked, `410 claim_expired` or `invite_expired` for an expired one, `403 claim_email_mismatch` or `invite_email_mismatch` when it is for another address, and `403 forbidden` (`site_archived`) for an archived site.
- **Members and invitations of a site:** `409 last_owner` when a role change or removal would leave no owner, `409 conflict` (`already_member`) when inviting a member's address, and `404 not_found` for an unknown member or open invitation.

## Custom domains

A business can serve its site on its own hostname, such as `www.bakeri.no`. A domain is one of three kinds, and the API picks it when the hostname is added:

| Kind       | When                                                                                                                          | DNS                                                                                       | Certificate                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `custom`   | The customer keeps the domain's DNS at their own provider                                                                     | The customer creates a `CNAME` to `CLOUDFLARE_CNAME_TARGET` and an ownership `TXT` record | Cloudflare for SaaS issues and renews it                        |
| `zone`     | The hostname lies in a Cloudflare zone the `CLOUDFLARE_DNS_API_TOKEN` can see (see [Managed DNS](#managed-dns))               | The API points the hostname's record at `CLOUDFLARE_DNS_TARGET` itself                    | The zone's Universal SSL covers the apex and one label below it |
| `external` | The hostname is the host of `SITES_BASE_URL` or a name under it (see [Names of the sites domain](#names-of-the-sites-domain)) | The operator, at whatever provider holds the sites domain                                 | The operator's, as for the sites' own addresses                 |

For `custom` domains, the forge's sites zone on Cloudflare (the domain of `SITES_BASE_URL`) uses Cloudflare for SaaS: each custom domain is a custom hostname of that zone. The customer points the hostname at `CLOUDFLARE_CNAME_TARGET`, Cloudflare validates it and issues its certificate, then proxies it to the zone's fallback origin, where the renderer serves the site by its `Host`. Each kind can be set up without the others; `external` needs no setup in the forge.

### One-time Cloudflare setup

1. **Enable Cloudflare for SaaS** on the sites zone (_SSL/TLS › Custom Hostnames_ in the dashboard).
2. **Fallback origin.** Create a proxied `A` or `CNAME` record, such as `fallback.<sites domain>`, that reaches the cluster's ingress, and set it as the fallback origin on the Custom Hostnames page. Wait until its status is _Active_.
3. **CNAME target.** Create a proxied `CNAME` record such as `customers.<sites domain>` pointing at the fallback origin, and set `CLOUDFLARE_CNAME_TARGET` to it.
4. **SSL mode** _Full_ on the zone (_SSL/TLS › Overview_), so Cloudflare reaches the origin over https.
5. **API token.** Create a token with the permission _Zone › SSL and Certificates › Edit_ (`SSL and Certificates Write` in the API reference), limited to the sites zone, and set it as `CLOUDFLARE_API_TOKEN`, with the zone's id as `CLOUDFLARE_ZONE_ID`.
6. **Origin.** The cluster's ingress routes every hostname it does not know otherwise to the renderer, which answers `404` for hostnames that are not an active domain.

The plan of the zone sets how many custom hostnames it can hold; past it, adding a domain answers `502 cloudflare_failed` with `details.reason` `quota`.

**Custom hostnames the forge does not know.** Adding a hostname that is already a custom hostname of the zone, without a domain in the database, answers `409 conflict` with `details.reason` `hostname_on_zone`; the API never takes such a hostname over. It is left behind when someone created it by hand, or when the API stopped between creating it and saving the domain. Find it with `GET /zones/<zone id>/custom_hostnames?hostname=<hostname>` or on the dashboard's Custom Hostnames page, check that no site uses it (`select * from domains where hostname = '<hostname>'`), and delete it there; the customer can then add the domain again.

### What the customer does

An owner adds the hostname in the Studio, with `POST /v1/sites/:siteId/domains`, or through an agent with the MCP tool `forge_add_domain`, once the site is claimed; a platform admin, and an API key with `workspace:admin`, may add one before. The answer lists the DNS records to create at the customer's DNS provider. Both of the first two are needed:

- **`routing`**: a `CNAME` from the hostname to `CLOUDFLARE_CNAME_TARGET`. Cloudflare validates the hostname and its certificate through it within minutes of its creation.
- **`ownership`**: a `TXT` record `_forge-verify.<hostname>` with the value `forge-verify=<token>`, a random token of this domain. It proves the hostname belongs to the site that added it: Cloudflare alone would accept any hostname whose DNS already points at the target, whoever added it. It may be removed once the domain is active.
- **`certificate`**: `TXT` records Cloudflare offers for issuing the certificate before the `CNAME` is moved, when the hostname serves another site until the switch. They are optional.

Use a subdomain such as `www.`: Cloudflare for SaaS needs a `CNAME`, and an apex domain (`bakeri.no`) can point at the target only through a provider's CNAME flattening or `ALIAS` record, which Cloudflare proxies for Enterprise plans only. Most DNS providers can forward the apex to `https://www.<domain>` instead. A domain whose zone is in the forge's Cloudflare account can use its apex as a [managed DNS](#managed-dns) domain.

### Managed DNS

A hostname in a Cloudflare zone of the forge's own account, such as a domain the forge's operator holds, needs neither Cloudflare for SaaS nor records from a customer. The API writes the zone's DNS itself:

1. **API token.** Create a token with the permissions _Zone › Zone › Read_ and _Zone › DNS › Edit_, limited to the zones the forge may manage, and set it as `CLOUDFLARE_DNS_API_TOKEN`. The zones the token can see are the zones the forge manages: add a zone to the token to manage it.
2. **Target.** Set `CLOUDFLARE_DNS_TARGET` to the hostname that reaches the cluster's ingress through Cloudflare, such as the Cloudflare Tunnel's `<tunnel id>.cfargotunnel.com`. The tunnel accepts a hostname only when its zone is in the tunnel's Cloudflare account.
3. **Origin.** As for custom domains, the cluster's ingress routes every hostname it does not know otherwise to the renderer.

Only a platform admin adds or removes a hostname of a managed zone: every hostname of those zones would otherwise be open to any site's owner, who gets `403 forbidden` with `details.reason` `managed_zone_admin_only`. The hostname must be the zone's apex or one label below it (`eldenpool.com`, `www.eldenpool.com`), which Cloudflare's Universal SSL covers; a deeper name answers `422 invalid_hostname` with `not_covered_by_certificate`.

When the name already has a proxied `CNAME` to the target, the domain adopts it and removing the domain leaves it in place. Any other `A`, `AAAA` or `CNAME` record at the name refuses the hostname with `409 conflict` and `dns_record_exists`: remove the record in Cloudflare first. Without a record, the API creates a proxied `CNAME` to the target with the comment `Web Forge domain <domain id>` and deletes it again when the domain is removed or its site archived. The domain is `active` as soon as the record is in place; it has no ownership record, since the zone is the forge's own.

### Names of the sites domain

The host of `SITES_BASE_URL` and the names under it are the forge's own, so a site's owner cannot add one: it answers `422 invalid_hostname` with `reserved`. A platform admin can, to give a site such as the operator's own a name like `www.<sites domain>` or the sites domain itself. The domain is of the kind `external`: the API stores it as `active` at once and calls no DNS or certificate provider, so it works whatever provider holds the sites domain and whether or not Cloudflare is set up.

- **Reaching the renderer.** A name one label below the sites domain reaches the renderer the way every site's `<slug>.<sites domain>` does, so it needs nothing more. The sites domain itself, and deeper names, need DNS records and a certificate that bring them to the renderer; the operator sets them up at the provider. The API never checks an `external` domain, so it cannot tell when they are missing.
- **The forge's own hostnames.** The hostnames of `STUDIO_URL`, `PREVIEW_BASE_URL` and `MCP_PUBLIC_URL`, `CLOUDFLARE_CNAME_TARGET`, the domains of `DOMAINS_RESERVED` and the names under them stay `reserved` for a platform admin too.
- **Sites' addresses.** A name one label below the sites domain whose label is another site's slug or `<slug>-<preview token>` answers `409 conflict` with `hostname_taken`, since the renderer looks up domains before slugs. A site's own slug is allowed. In turn, a new site cannot take a slug whose address is a domain of a site (see [the site's address](#getting-started)).

Removing an `external` domain, or archiving its site, changes nothing outside the forge.

### Status and primary domain

A `zone` domain is checked daily, and with `POST …/refresh` at once: it becomes `failed` as `deleted` when its record is gone and as `moved` when the record no longer leads to the target, and a refresh makes it `active` again once the record is back. To use a record that was deleted and created again, remove the domain and add it anew.

A `custom` domain is `pending` until Cloudflare reports both the hostname and its certificate active and the ownership record holds exactly the domain's value, then `active`: the renderer serves the site on it from then on. The API checks pending domains every 60 seconds, those pending for more than seven days hourly, and active ones daily; one process at a time does it, under a Postgres advisory lock. `POST …/refresh` checks one now and starts validation again, and [`refresh-domains`](#the-forge-cli) checks every pending and active one. A domain becomes `failed` when Cloudflare reports it `moved` (its DNS no longer points at the target), `blocked` or `deleted`, when its certificate fails (`certificate_<status>`), when it has been pending for 14 days (`timed_out`), or when its site is archived (`site_archived`); a refresh retries it, except after archiving. An active domain whose ownership record has gone stays active.

An unverified domain is released after 72 hours: when the ownership record has not been found once in that time, the domain fails with `ownership_not_verified`, its custom hostname is deleted at Cloudflare, and the hostname is free, so whoever adds it next (on any site) gets it. When the deletion at Cloudflare fails, the poller retries it on its next runs, and adding the hostname tries it first and answers `502 cloudflare_failed` while it still fails. This keeps someone who adds another business's hostname from holding it. To try again, remove the domain and add it anew. A domain whose ownership record was found keeps the 14-day limit while Cloudflare validates it.

An `external` domain is `active` from the moment it is added and is never checked. Archiving a site deletes its custom hostnames, and the DNS records the API created for its `zone` domains, at Cloudflare, and fails every domain of the site with `site_archived`. The domains of archived sites are never checked; the poller finishes releasing them when archiving did not, and retries deletions that failed. Owners can still remove the domains of an archived site.

One active domain per site can be primary (`POST …/primary`; `DELETE …/primary` unsets it). The renderer then redirects the site's other domains, and its `<slug>-<preview token>` and slug hostnames once the site is claimed, to the same path on the primary domain, and uses the primary domain in canonical addresses and the sitemap (see [the renderer's README](apps/renderer/README.md#host-resolution)). Removing a domain deletes its custom hostname, or the DNS record the API created for it, at Cloudflare; when it was primary, the site has no primary domain afterwards.

### Domain routes

Listing takes the `read` permission of the site (`sites:read` for keys); every change is for owners, platform admins and keys with `workspace:admin`, and is recorded in the audit log.

| Route                                                | Answers                                              |
| ---------------------------------------------------- | ---------------------------------------------------- |
| `GET /v1/sites/:siteId/domains`                      | `{ domains: [domain], configured }`, oldest first    |
| `POST /v1/sites/:siteId/domains`                     | Body `{ hostname }`; answers `201` with `{ domain }` |
| `POST /v1/sites/:siteId/domains/:domainId/refresh`   | `{ domain }`                                         |
| `POST /v1/sites/:siteId/domains/:domainId/primary`   | `{ domain }`                                         |
| `DELETE /v1/sites/:siteId/domains/:domainId/primary` | `{ domain }`                                         |
| `DELETE /v1/sites/:siteId/domains/:domainId`         | `204`                                                |

A `domain` is `{ id, hostname, kind, status, isPrimary, records: [{ type, name, value, purpose }], ownershipVerified, createdAt, checkedAt?, failureReason?, errors? }`, where `kind` is `custom`, `zone` or `external`, `records` lists what the customer must create (none for a `zone` or `external` domain), `ownershipVerified` says whether the ownership record was found at the last check and `errors` holds Cloudflare's messages while the domain is not active. `configured` says whether the caller can add a domain: Cloudflare for SaaS is set up, or the caller is a platform admin, who can always add a [name of the sites domain](#names-of-the-sites-domain). The hostname is stored lowercase, in punycode and without a trailing dot. The errors:

- `422 invalid_hostname` with `details.reason`: `malformed`, `ip_address`, `single_label`, `wildcard`, `reserved` (the hosts of `STUDIO_URL`, `PREVIEW_BASE_URL` and `MCP_PUBLIC_URL`, `CLOUDFLARE_CNAME_TARGET`, a domain of `DOMAINS_RESERVED`, or a name under one of them; for anyone but a platform admin also the host of `SITES_BASE_URL` and the names under it), `refused_by_cloudflare` or `not_covered_by_certificate` (a name more than one label below a managed zone's apex).
- `409 conflict` with `details.reason`: `hostname_taken` (any site has it, or a name of the sites domain is another site's address), `hostname_on_zone` (see the operator's cleanup above), `domain_limit` (a site has at most 10), `dns_record_exists` (a managed zone's name has a record that leads elsewhere) or `domain_not_active` (only an active domain can be primary).
- `403 forbidden` with `details.reason` `site_not_claimed` for an owner adding a domain to a site nobody has claimed (platform admins and API keys may), and `managed_zone_admin_only` for a hostname of a managed zone added or removed by anyone but a platform admin.
- `502 cloudflare_failed` with `details.reason`: `unauthorized`, `quota`, `rate_limited`, `timeout`, `network` or `error`; `503 domains_not_configured` when the kind the hostname needs is not set up.

## Screenshot service

`@forge/screenshot` captures desktop and mobile images of draft preview pages for the API, one page per request, in a shared Chromium headless shell. It is internal: only the API calls it, with a shared bearer token, and each capture may load only its own draft. Its setup, HTTP API, configuration and container requirements are in [apps/screenshot/README.md](apps/screenshot/README.md).

## Scripts

| Script                | Does                                                                                            |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run dev`         | Starts the API with reload on change, reading `.env`                                            |
| `npm run typecheck`   | Type-checks every workspace                                                                     |
| `npm run lint`        | Biome lint and format check                                                                     |
| `npm run format`      | Formats with Biome                                                                              |
| `npm test`            | Runs every test with Vitest, reading `.env`. The `db` and `api` tests need Postgres (see below) |
| `npm run db:generate` | Generates a migration in `packages/db/drizzle/` from changes to `packages/db/src/schema.ts`     |
| `npm run db:migrate`  | Applies pending migrations to `DATABASE_URL`                                                    |
| `npm run db:seed`     | Creates or restores the demo site in `DATABASE_URL`                                             |

`npm run forge -w @forge/api -- <command>` runs the [`forge` CLI](#the-forge-cli), and `npm run dev -w <package>` starts `@forge/studio`, `@forge/renderer`, `@forge/screenshot` or `@forge/sandbox` (see [Run everything locally](#run-everything-locally)).

## Development services and ports

`docker-compose.yml` is for development only: its credentials are fixed and documented below, so it publishes every port on `127.0.0.1` and the services cannot be reached from other machines.

| Service            | Address                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| API                | <http://localhost:3100> (`npm run dev`, not a container)                                                                 |
| Studio             | <http://localhost:5173> (`npm run dev -w @forge/studio`, not a container)                                                |
| Renderer           | <http://localhost:3200>, previews on <http://preview.localhost:3200> (`npm run dev -w @forge/renderer`, not a container) |
| Sandbox            | <http://localhost:3300> (`npm run dev -w @forge/sandbox`, not a container)                                               |
| Screenshot service | <http://localhost:3400> (`npm run dev -w @forge/screenshot`, not a container)                                            |
| Postgres           | `localhost:55432`, user and password `forge`, databases `forge`, `forge_test` and `forge_api_test`                       |
| RustFS S3 API      | <http://localhost:59000>, access key `forge`, secret `forge-dev-secret`, bucket `forge-media`                            |
| RustFS console     | <http://localhost:59001>                                                                                                 |
| Mailpit SMTP       | `localhost:51025`                                                                                                        |
| Mailpit inbox      | <http://localhost:58025>                                                                                                 |

The databases are created when the Postgres volume is first created (`docker/postgres/init.sql`), and the one-shot `rustfs-init` service creates the bucket. To start over with empty services, run `docker compose down -v` and the quick start again.

## Configuration

`.env.example` lists every variable of the API and the tests, and the variables of the other services that local development needs, with a development value that matches `docker-compose.yml`. Every service validates its variables at start-up and exits with a list of every one that is missing or invalid: the API in `apps/api/src/config.ts`, the database scripts and the `forge` CLI in `packages/db/src/config.ts`. An empty value counts as unset, and a variable set in the environment takes precedence over `.env`. The table lists the variables of the API, the CLI and the tests; the renderer's own variables (`FORMS_SIGNING_SECRET`, `TURNSTILE_SITE_KEY`, `SITES_DOMAIN`, `PREVIEW_HOST`, `API_INTERNAL_URL` and the `RENDERER_*` variables, among others), the screenshot service's and the sandbox's are listed in [the renderer's](apps/renderer/README.md#configuration), [the screenshot service's](apps/screenshot/README.md#configuration) and [the sandbox's](apps/sandbox/README.md#configuration) READMEs.

| Variable                       | Default                                                 | Read by                                             | Value                                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                 | required                                                | API, renderer, `forge` CLI, `db:migrate`, `db:seed` | `postgres://` or `postgresql://` URL                                                                                                                                                                        |
| `TEST_DATABASE_URL`            | `postgres://forge:forge@localhost:55432/forge_test`     | `npm test` (`db` tests)                             | Postgres URL of a database whose name ends in `_test`; the tests empty it                                                                                                                                   |
| `API_TEST_DATABASE_URL`        | `postgres://forge:forge@localhost:55432/forge_api_test` | `npm test` (`api` tests)                            | Postgres URL of a database whose name ends in `_test`; created when missing, the tests empty it                                                                                                             |
| `NODE_ENV`                     | `development`                                           | Every service                                       | `development`, `test` or `production`                                                                                                                                                                       |
| `LOG_LEVEL`                    | `info`                                                  | Every service                                       | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`                                                                                                                                              |
| `API_HOST`                     | `0.0.0.0`                                               | API                                                 | Interface to listen on                                                                                                                                                                                      |
| `API_PORT`                     | `3100`                                                  | API                                                 | Port to listen on                                                                                                                                                                                           |
| `S3_ENDPOINT`                  | required                                                | API, renderer                                       | URL of the S3 API                                                                                                                                                                                           |
| `S3_REGION`                    | `us-east-1`                                             | API, renderer                                       | Region                                                                                                                                                                                                      |
| `S3_ACCESS_KEY_ID`             | required                                                | API, renderer                                       | Access key                                                                                                                                                                                                  |
| `S3_SECRET_ACCESS_KEY`         | required                                                | API, renderer                                       | Secret key                                                                                                                                                                                                  |
| `S3_BUCKET`                    | required                                                | API, renderer                                       | Bucket for files; `/readyz` checks that it exists and is accessible                                                                                                                                         |
| `S3_FORCE_PATH_STYLE`          | `true`                                                  | API, renderer                                       | `true`, `false`, `1` or `0`; RustFS needs path-style addressing                                                                                                                                             |
| `PREVIEW_SIGNING_SECRET`       | required                                                | API                                                 | Secret that signs preview links, at least 32 characters (see below)                                                                                                                                         |
| `PREVIEW_BASE_URL`             | `http://preview.localhost:3200`                         | API                                                 | `http` or `https` address of the renderer that shows previews                                                                                                                                               |
| `MEDIA_MAX_IMAGE_BYTES`        | `26214400` (25 MB)                                      | API                                                 | Largest accepted image, in bytes                                                                                                                                                                            |
| `MEDIA_MAX_DOCUMENT_BYTES`     | `52428800` (50 MB)                                      | API                                                 | Largest accepted document, in bytes                                                                                                                                                                         |
| `MEDIA_MAX_AUDIO_BYTES`        | `52428800` (50 MB)                                      | API                                                 | Largest accepted audio file, in bytes                                                                                                                                                                       |
| `MEDIA_MAX_VIDEO_BYTES`        | `209715200` (200 MB)                                    | API                                                 | Largest accepted video, in bytes                                                                                                                                                                            |
| `MEDIA_MAX_IMAGE_PIXELS`       | `100000000`                                             | API                                                 | Largest accepted image in pixels (width × height × frames)                                                                                                                                                  |
| `MEDIA_FETCH_TIMEOUT_MS`       | `20000`                                                 | API                                                 | Time limit of a whole import by URL, at least `1000`                                                                                                                                                        |
| `MEDIA_FETCH_ALLOWED_PORTS`    | empty                                                   | API                                                 | Comma-separated ports an import by URL and a data source may use besides 80 and 443                                                                                                                         |
| `MEDIA_FETCH_ALLOW_PRIVATE`    | `false`                                                 | API                                                 | `true`, `false`, `1` or `0`; `true` lets imports and data sources reach private and loopback addresses (see below)                                                                                          |
| `DATA_FETCH_TIMEOUT_MS`        | `20000`                                                 | API                                                 | Time limit of one fetch of a [data source](#data-sources), 1000–30000                                                                                                                                       |
| `DATA_FETCH_MAX_BYTES`         | `1048576` (1 MB)                                        | API                                                 | Largest answer of a data source, in bytes                                                                                                                                                                   |
| `STUDIO_URL`                   | `http://localhost:5173`                                 | API, `forge` CLI                                    | Address of the Studio; links are `<STUDIO_URL>/claim#<token>` and `<STUDIO_URL>/invite#<token>`, and its origin is the only one cookie-authenticated writes may come from                                   |
| `STUDIO_DIST_DIR`              | unset                                                   | API                                                 | Directory of the built Studio, relative to the API's working directory; unset, the API serves no Studio                                                                                                     |
| `GOOGLE_CLIENT_ID`             | unset                                                   | API                                                 | Client id of the Google OAuth client; set together with `GOOGLE_CLIENT_SECRET`, unset `/auth/google/*` answers `503`                                                                                        |
| `GOOGLE_CLIENT_SECRET`         | unset                                                   | API                                                 | Client secret of the Google OAuth client                                                                                                                                                                    |
| `AUTH_CALLBACK_URL`            | `<STUDIO_URL>/auth/google/callback`                     | API                                                 | The redirect URI registered on the Google client                                                                                                                                                            |
| `SESSION_SECRET`               | required                                                | API, `forge` CLI                                    | Secret that signs the sign-in state cookie and, through a derived key, the links in booking e-mails, at least 32 characters                                                                                 |
| `PLATFORM_ADMIN_EMAILS`        | empty                                                   | API                                                 | Comma-separated addresses, any case, whose sessions act as [platform admins](#roles)                                                                                                                        |
| `AUTH_DEV_LOGIN`               | `false`                                                 | API                                                 | `true`, `false`, `1` or `0`; `true` enables `/auth/dev-login` (see below)                                                                                                                                   |
| `SITES_BASE_URL`               | `http://localhost:3200`                                 | API, `forge` CLI                                    | The renderer's address for sites; a site is served on `<slug>-<preview token>.<host>` until it is claimed and on `<slug>.<host>` after; only a platform admin may add a domain equal to or under the host   |
| `SITES_RESERVED_SLUGS`         | empty                                                   | API                                                 | Comma-separated slugs no site may have besides the built-in ones, such as the first labels of other applications' hostnames under the host of `SITES_BASE_URL` (see [the site's address](#getting-started)) |
| `DOMAINS_RESERVED`             | empty                                                   | API                                                 | Comma-separated domains that no domain may be or be under, besides the hosts of `STUDIO_URL`, `PREVIEW_BASE_URL` and `MCP_PUBLIC_URL` and `CLOUDFLARE_CNAME_TARGET`; also for platform admins               |
| `CLOUDFLARE_API_TOKEN`         | unset                                                   | API, `forge` CLI                                    | Cloudflare API token for the sites zone's custom hostnames; set together with the two below, unset custom domains cannot be added                                                                           |
| `CLOUDFLARE_ZONE_ID`           | unset                                                   | API, `forge` CLI                                    | The 32-character id of the sites zone                                                                                                                                                                       |
| `CLOUDFLARE_CNAME_TARGET`      | unset                                                   | API, `forge` CLI                                    | The hostname customers point their `CNAME` at, such as `customers.<sites domain>`                                                                                                                           |
| `CLOUDFLARE_DNS_API_TOKEN`     | unset                                                   | API, `forge` CLI                                    | Cloudflare API token with Zone Read and DNS Edit on the zones the forge manages itself ([Managed DNS](#managed-dns)); set together with `CLOUDFLARE_DNS_TARGET`                                             |
| `CLOUDFLARE_DNS_TARGET`        | unset                                                   | API, `forge` CLI                                    | What a managed domain's proxied `CNAME` points at, such as `<tunnel id>.cfargotunnel.com`                                                                                                                   |
| `CLOUDFLARE_API_BASE`          | `https://api.cloudflare.com/client/v4`                  | API, `forge` CLI                                    | Base address of the Cloudflare API; changed only for tests and local fakes                                                                                                                                  |
| `MCP_PUBLIC_URL`               | `http://localhost:<API_PORT>/mcp`                       | API                                                 | Public address of the [MCP endpoint](#mcp-server); its host is always allowed in `Host` and `Origin`                                                                                                        |
| `MCP_ALLOWED_HOSTS`            | `localhost,127.0.0.1`                                   | API                                                 | Comma-separated further hostnames the `Host` and `Origin` headers of an MCP request may name                                                                                                                |
| `SCREENSHOT_URL`               | `http://localhost:3400`                                 | API                                                 | Address of the screenshot service                                                                                                                                                                           |
| `SCREENSHOT_TOKEN`             | unset                                                   | API, screenshot service                             | Bearer token of the screenshot service, at least 32 characters; unset, the API offers no `forge_screenshot_page`                                                                                            |
| `SCREENSHOT_PREVIEW_BASE_URL`  | `PREVIEW_BASE_URL`                                      | API                                                 | The renderer's preview address as the screenshot service reaches it                                                                                                                                         |
| `SANDBOX_URL`                  | `http://localhost:3300`                                 | API                                                 | Address of the [custom-section sandbox](apps/sandbox/README.md)                                                                                                                                             |
| `SANDBOX_TOKEN`                | unset                                                   | API, sandbox                                        | Bearer token of the sandbox, at least 32 characters; unset, the API cannot save or render [custom sections](#custom-sections)                                                                               |
| `FORMS_INTERNAL_TOKEN`         | required                                                | API, renderer                                       | Bearer token of `/internal`, which the renderer sends with contact form posts and requests for live data, at least 32 characters                                                                            |
| `FORMS_IP_SALT`                | required                                                | API                                                 | Key of the HMAC that stores a visitor's address as `ip_hash`, at least 32 characters; changing it resets the rate limits per visitor                                                                        |
| `FORMS_RETENTION_DAYS`         | `180`                                                   | API, `forge` CLI                                    | Days a contact form submission is kept (1–3650)                                                                                                                                                             |
| `FORMS_RATE_LIMIT_PER_IP`      | `5`                                                     | API                                                 | Submissions accepted per visitor and site in 10 minutes                                                                                                                                                     |
| `FORMS_RATE_LIMIT_PER_SITE`    | `100`                                                   | API                                                 | Submissions accepted per site in an hour                                                                                                                                                                    |
| `BOOKINGS_RETENTION_DAYS`      | `730`                                                   | API, `forge` CLI                                    | Days a customer is kept after the last change, booking or note (30–3650)                                                                                                                                    |
| `BOOKINGS_RATE_LIMIT_PER_IP`   | `5`                                                     | API                                                 | Website bookings accepted per visitor and site in 10 minutes                                                                                                                                                |
| `BOOKINGS_RATE_LIMIT_PER_SITE` | `100`                                                   | API                                                 | Website bookings accepted per site in an hour                                                                                                                                                               |
| `SMTP_URL`                     | required                                                | API, `forge` CLI                                    | `smtp://` or `smtps://` URL of the server contact form submissions and booking e-mails go through, with `user:password@` when it needs them                                                                 |
| `MAIL_FROM`                    | required                                                | API, `forge` CLI                                    | Sender of those e-mails, such as `Web Forge <no-reply@example.com>`                                                                                                                                         |
| `TURNSTILE_SECRET_KEY`         | unset                                                   | API                                                 | Cloudflare Turnstile secret key; set, every submission needs an accepted Turnstile answer. Set it together with the renderer's `TURNSTILE_SITE_KEY`                                                         |

Some values are accepted only with a given `NODE_ENV`:

- **Example secrets.** With `NODE_ENV=production`, a secret containing `change-me`, as every placeholder in `.env.example` does, is refused at start-up: `PREVIEW_SIGNING_SECRET`, `SESSION_SECRET`, `SCREENSHOT_TOKEN`, `SANDBOX_TOKEN`, `FORMS_INTERNAL_TOKEN`, `FORMS_IP_SALT`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_DNS_API_TOKEN` by the API, `FORMS_SIGNING_SECRET` and `FORMS_INTERNAL_TOKEN` by the renderer, `SCREENSHOT_TOKEN` by the screenshot service and `SANDBOX_TOKEN` by the sandbox. Generate each with `openssl rand -hex 32`, except `CLOUDFLARE_API_TOKEN`, which Cloudflare issues (see [One-time Cloudflare setup](#one-time-cloudflare-setup)).
- **`PREVIEW_SIGNING_SECRET`.** Keep it in the API's secrets only; changing it invalidates every preview link.
- **`MEDIA_FETCH_ALLOW_PRIVATE`.** `true` is accepted only with `NODE_ENV=test`, so the API never fetches private addresses for imports or data sources in development or production.
- **`AUTH_DEV_LOGIN`.** `true` is accepted only with `NODE_ENV=development`, so sign-in without Google never reaches a test or production deployment.

## Images and CI

The `Dockerfile` builds one image per service, each from its own target. Build them from the repository root:

```sh
docker build --target api -t web-forge:api-local .
docker build --target renderer -t web-forge:renderer-local .
docker build --target sandbox -t web-forge:sandbox-local .
docker build --target screenshot -t web-forge:screenshot-local .
```

The build context holds only the manifests, the lockfile, the workspace sources and `docker/bundle.mjs`; tests, `dist`, `node_modules` and `.env` files stay out (`.dockerignore`). The API is bundled with `tsup`, the renderer and the screenshot service with `docker/bundle.mjs`, each with the `@forge/*` packages it imports, and every image holds only its service's production dependencies. The sandbox runs from source with the tsx loader, since it compiles custom sections against the kit's sources. The `api` target builds the Studio too: its View site links take their address from the build argument `VITE_SITE_URL_TEMPLATE` (see [the Studio's README](apps/studio/README.md#configuration)), and without it the Studio shows none. `images.yml` passes the repository variable `SITE_URL_TEMPLATE` (for example `https://{hostLabel}.<sites domain>`), so the link appears once that variable is set.

### Running the images

| Image        | Working directory      | Command                                                          | Port | Health checks                       |
| ------------ | ---------------------- | ---------------------------------------------------------------- | ---- | ----------------------------------- |
| `api`        | `/app/apps/api`        | `dist/main.js`, serving the Studio from `/app/studio`            | 3100 | `/healthz`, `/readyz`               |
| `renderer`   | `/app/apps/renderer`   | `src/main.js`; builds the stylesheet, scripts and fonts at start | 3200 | `/_forge/healthz`, `/_forge/readyz` |
| `sandbox`    | `/app/apps/sandbox`    | `--import tsx src/main.ts`, with `TSX_DISABLE_CACHE=1`           | 3300 | `/healthz`, `/readyz`               |
| `screenshot` | `/app/apps/screenshot` | `dist/main.js`, with Playwright's Chromium headless shell        | 3400 | `/healthz`, `/readyz`               |

- **Entrypoint.** The `api`, `renderer` and `sandbox` images are distroless Node.js 24 without a shell; their entrypoint is `/nodejs/bin/node` (with `--enable-source-maps` for the API and the renderer). The `screenshot` image is Debian slim with `tini` as process reaper, and its entrypoint `tini -- node --enable-source-maps`. The table's command is the image's `CMD`, so arguments given to the container replace it.
- **Runtime.** Every image sets `NODE_ENV=production` and runs as user and group `10001`. Each works with a read-only root filesystem when `/tmp` is writable, for example an `emptyDir`; the screenshot service keeps Chromium's profile there. Chromium's sandbox needs unprivileged user namespaces (see [the screenshot service's README](apps/screenshot/README.md#chromium-sandbox)).
- **Configuration.** The images hold no `.env`: pass every variable of [Configuration](#configuration) and the services' READMEs in the environment.

**Migrations and the `forge` CLI.** The `api` image holds the migrations, `dist/migrate.js` and `dist/forge.js`. Apply the migrations before a new version of the API starts, with a one-off container of the same image, for example a Kubernetes Job with `args: ["dist/migrate.js"]`. It needs only `DATABASE_URL`, and several at once apply each migration only once:

```sh
docker run --rm -e DATABASE_URL=<postgres url> web-forge:api-local dist/migrate.js
```

The CLI runs the same way, or in a running API container with the full path to Node, since the image has no shell:

```sh
kubectl exec <api pod> -- /nodejs/bin/node dist/forge.js <command>
```

### Registry and tags

`images.yml` pushes all four images to `docker.io/bjornadalno/web-forge`; the prefix of each tag names the image (`api`, `renderer`, `sandbox` or `screenshot`):

| Pushed by                      | Tags                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| A push to `main`               | `<app>-sha-<short commit>`, `<app>-<YYYY.MM.DD>-<run number>` (the date in Norwegian time, the workflow's run number), `<app>-latest` |
| A version tag such as `v1.4.3` | `<app>-sha-<short commit>` and `<app>-<version>`: `v1.4.3` gives `api-1.4.3`                                                          |

Deploy a fixed tag, the commit or the dated one; `<app>-latest` moves with every push to `main`. The images carry the OCI labels `source`, `revision` and `version`, and the pushed ones a provenance attestation and an SBOM. A run on `main` also deploys: once all four images are pushed, `images.yml` pins the deployment in the GitOps repository `danielbjornadal/bjornadal-k8s` to the run's dated tags (see [CI](#ci)); a version tag deploys nothing. How the images run in the cluster is described in the README of the deployment in the GitOps repository.

### CI

- **`ci.yml`** runs on every pull request, and on demand: `npm run typecheck`, `npm run lint` and `npm audit --omit=dev --audit-level=high` in one job, and `npm test` against a Postgres 17 service, with the Chromium headless shell installed, in another.
- **`images.yml`** runs on pushes to `main`, on `v*` tags and on demand. It runs `ci.yml` first, and once that passes builds the four images in parallel for `linux/amd64`. Each is built into the runner's Docker and scanned with Trivy for critical and high vulnerabilities that have a fix; the findings go to GitHub code scanning where the repository has it, and any such finding fails the image, except those listed in `.trivyignore`. Each entry there carries its reason and an expiry date (`exp:YYYY-MM-DD`), after which the finding fails the image again; code scanning still reports it. Only a passing image is pushed, from the cache of the scanned build, so the pushed layers are the scanned ones. The `screenshot` image's last stage runs `apt-get upgrade` and is built without cache every time, to pick up Debian's security updates. The dated tag `<YYYY.MM.DD>-<run number>` is computed once per run, so the four images and the deploy share it even when a run crosses midnight.
- **Deploy.** On `main`, a push or a run on demand, the `deploy` job of `images.yml` follows once all four images are pushed. It checks out `danielbjornadal/bjornadal-k8s` with `GITOPS_DEPLOY_KEY` and refuses to deploy when the `GRANT SELECT` lines of the renderer-role ConfigMap (`Internal/web-forge/api/configmap.yaml`) differ from `rendererGrants` in `packages/db/src/renderer.ts` (`.github/scripts/check-renderer-grants.mjs`): update the ConfigMap, push it and run the failed job again. It sets every `bjornadalno/web-forge:<app>-…` reference under `Internal/web-forge` to `<app>-<YYYY.MM.DD>-<run number>` and fails unless every reference took it, then commits only that folder as `github-actions[bot]`, with the message `Run Web Forge at <tag>` and a body naming the commit and the run, and pushes to `main`, rebasing onto a newer `main` up to three times; Fleet applies the push. Deploys run one at a time, and a run deploys nothing when the manifests pin the dated tag of a later run, so running an older run again never rolls back a later one.
- **Secrets.** `images.yml` needs the repository secrets (_Settings › Secrets and variables › Actions_) `DOCKERHUB_USERNAME`, the Docker Hub account, `DOCKERHUB_TOKEN`, a Docker Hub access token of that account with read and write access to the repository, and `GITOPS_DEPLOY_KEY`, the private half of an SSH deploy key of `danielbjornadal/bjornadal-k8s` with write access. Create the key pair with `ssh-keygen -t ed25519 -N '' -C web-forge-deploy -f gitops-deploy`, add `gitops-deploy.pub` in that repository's _Settings › Deploy keys_ with _Allow write access_, store the contents of `gitops-deploy` as the secret and delete both files.
- **Dependabot** (`.github/dependabot.yml`) opens pull requests every Monday at 06:00 for npm packages (minor and patch updates together in one), the base images of the `Dockerfile`, which are pinned by digest and stay on Node.js 24, and the GitHub Actions, which are pinned by commit.

## Development

### Tests

Run one project's tests with `npx vitest run --project <name>`, for example `schema`, `db`, `api` or `screenshot`. The `db` and `api` tests run against Postgres, so `docker compose up -d` must be running. They use two databases, since both projects run at once and each test file empties every table before it starts:

- The `db` tests use `TEST_DATABASE_URL` (`forge_test`): the run first migrates it and fails with a hint when it cannot reach it. A test file gets the database with `testDatabaseUrl()` and empties it with `truncateAll()`, both from `@forge/db/testing`.
- The `api` tests use `API_TEST_DATABASE_URL` (`forge_api_test`): the global setup in `apps/api/test/global-setup.ts` creates it when it is missing and migrates it. `apps/api/test/support.ts` holds the shared helpers, such as `testServices()` and `seedSite()`.

Within each project the test files run one after another.

### Adding a migration

1. Change the tables in `packages/db/src/schema.ts`.
2. Run `npm run db:generate`, or `npm run generate -w @forge/db -- --name <slug>` to name the file. drizzle-kit writes the next numbered SQL file to `packages/db/drizzle/` and updates `drizzle/meta/`.
3. Read the generated SQL, then apply it with `npm run db:migrate`. Commit the SQL file together with the `meta/` changes.

A migration that drizzle-kit cannot generate, such as a trigger or a data backfill, starts as an empty file from `npm run generate -w @forge/db -- --custom --name <slug>`. `db:migrate` holds a Postgres advisory lock, so several processes that start at once apply each migration only once.
