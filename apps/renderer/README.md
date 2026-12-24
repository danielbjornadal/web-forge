# Renderer

`@forge/renderer` serves every site from data. It looks up the site a request's hostname belongs to, loads the document of the site's published snapshot and renders the requested page to static HTML with React, without hydration. It also serves draft previews for the Studio and agents, the sitemap, `robots.txt`, redirects, the site's media files, and one stylesheet, one script and the theme font files shared by every site.

The renderer only reads: snapshots, sites and domains from Postgres (through `@forge/db/renderer`, whose database role may read nothing else), files from the media bucket, and draft documents and the live data of published pages from the content API. Contact form posts it checks and forwards to the content API, which stores them.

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

1. An active row in `domains` with the hostname (custom domains, names of the sites domain a platform admin gave a site, and preview hostnames the API created). A domain at `<label>.<SITES_DOMAIN>` wins over a site whose slug is the label.
2. `<slug>-<preview token>.<SITES_DOMAIN>`, such as `nilsen-elektro-k7m2xq4d.<SITES_DOMAIN>`: the site with the slug, when the last 8 characters are its preview token. This is the address of a private site, one that is not [live](../../README.md#live-and-private-sites): the token keeps it from being found by the business's name.
3. `<slug>.<SITES_DOMAIN>` of a live site. With `RENDERER_SLUG_HOSTS=true` every site answers on its slug; that is meant for development and refused at start-up when `NODE_ENV=production`.

An unknown hostname, a slug with another site's or a wrong token, and the bare slug of a private site get the same plain `404` page that tells nothing about any site. An archived site answers `410` on its `<slug>-<preview token>` address and `404` on its slug, and a site without a published snapshot `404`.

A hostname with an active domain is looked up on every request, so a domain that is removed or moves to another site stops serving the old one at once. For the other hostnames only the site id is cached, for five seconds, and a hostname without a site is remembered as such for as long, so a new domain is served at most five seconds after it becomes active, and a slug at most five seconds after its site goes live. The site's status, whether it is live and its published snapshot are read on every request, so a publish, or making the site private, shows on the next request. Documents are cached in memory by snapshot id, since snapshots never change, in a least-recently-used cache of `RENDERER_DOCUMENT_CACHE_MB`.

A site is indexable only when it is live and served on a row of `domains`. Every other answer carries `X-Robots-Tag: noindex, nofollow` and `<meta name="robots">`, and its `robots.txt` disallows everything, whatever domains the site has. Canonical and social addresses and the sitemap use the site's primary domain when it has one, and the request's host otherwise; with `NODE_ENV=production` they use `https`, otherwise the request's scheme and port.

### Primary domain and the live site's address

A site's canonical host is its active primary domain, and for a live site without one `<slug>.<SITES_DOMAIN>`. A request on another of its hostnames answers `301` to the same path and query on the canonical host, with `Cache-Control: public, max-age=3600`:

| Request host                             | Site has a primary domain                                                             | Live site without a primary domain |
| ---------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------- |
| The primary domain                       | Served                                                                                | –                                  |
| Another active custom domain of the site | `301` to the primary domain                                                           | Served                             |
| `<slug>-<preview token>.<SITES_DOMAIN>`  | `301` to the primary domain when the site is live; served with `noindex` when private | `301` to `<slug>.<SITES_DOMAIN>`   |
| `<slug>.<SITES_DOMAIN>`                  | `301` to the primary domain when the site is live; `404` when private                 | Served                             |

Without a primary domain, each active domain serves the site under its own host, as the `<slug>-<preview token>` address of a private site does. An archived site answers `410` on every host but its slug. Which domain is primary is cached for five seconds.

## Routes

| Route                                                               | Host           | Answers                                                                                            |
| ------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------- |
| `/_forge/healthz`                                                   | any            | `200` while the process runs                                                                       |
| `/_forge/readyz`                                                    | any            | `200` when Postgres and the media bucket answer, `503` with the failed check otherwise             |
| `/_forge/assets/site.<hash>.css`, `/_forge/assets/site.<hash>.js`   | any            | The stylesheet and the script, cached for a year                                                   |
| `/_forge/assets/preview.<hash>.js`                                  | any            | The preview script, cached for a year                                                              |
| `/_forge/assets/booking.<hash>.js`                                  | any            | The booking sections' script, cached for a year                                                    |
| `/_forge/assets/<font file>.<hash>.woff2`                           | any            | A file of a theme font family as `font/woff2`, cached for a year; see [Assets](#assets)            |
| `POST [/<prefix>]/_forge/forms/<sectionId>`                         | site           | A post of the contact form of a section of the published site; see [Contact forms](#contact-forms) |
| `/_forge/booking/<sectionId>[/slots\|/manage\|/cancel]`             | site           | The requests of a booking section's script; see [Booking](#booking)                                |
| `/robots.txt`                                                       | site           | Allows everything and names the sitemap for an indexable site; disallows everything otherwise      |
| `/sitemap.xml`                                                      | site           | Every page without `noindex` in every language shown, on the canonical host                        |
| `/favicon.ico`                                                      | site           | `302` to the original file of the site's favicon; `404` for a site without one                     |
| `/_media/<mediaId>/original`, `/_media/<mediaId>/w<width>.<format>` | site           | A file of a media item the published document refers to                                            |
| A path in the site's `files`                                        | site, preview  | The media item's stored original; see [Files at fixed addresses](#files-at-fixed-addresses)        |
| `/<path>`                                                           | site           | The page with the path, a redirect, or the site's not-found page                                   |
| `/<prefix>`, `/<prefix>/<path>`                                     | site           | The same in a further language of the site; see [Languages](#languages)                            |
| `/_preview/<token>/<path>`                                          | `PREVIEW_HOST` | A page of the draft behind a preview token                                                         |
| `/_preview/<token>/_media/…`                                        | `PREVIEW_HOST` | A file of a media item the draft refers to                                                         |

Kubernetes probes use `/_forge/healthz` (liveness) and `/_forge/readyz` (readiness).

### Files at fixed addresses

A request whose path is the `path` of an entry in the site's `files` setting is answered, before pages, redirects and the not-found page, with the stored original of the entry's media item: the bytes as they were uploaded, with the item's content type (`; charset=utf-8` for `text/*`), `X-Content-Type-Options: nosniff`, the media's ETag, and the sandboxing Content-Security-Policy for anything that is not an image and for SVGs. Published sites cache it for 5 minutes (`public, max-age=300`); a draft preview answers it under `/_preview/<token>/<path>` with `private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`. A path without an entry goes on to the pages.

### Pages and redirects

Paths are case-sensitive. A request path leads, in this order, to the page with that path; to the site redirect whose `from` is the path (`301`, or `302` for a redirect with `permanent: false`); to the path without its trailing slashes when that is a page or a redirect (`301`); and otherwise to a `404` page in the site's own look.

Each page is a complete HTML document: `<html lang>` from the site's locale, the title, the description, a canonical link, Open Graph and Twitter tags with the social image, the favicon links, `LocalBusiness` JSON-LD from the business details on the home page, preload links for the theme's fonts, and the theme's CSS variables and `@font-face` rules inline.

The favicon links all point to the favicon's original file: an SVG is `rel="icon"` with its type, any other image `rel="icon"` with its type and, when its size is known, `sizes`, and a PNG or JPEG of 180 pixels or more is also the `apple-touch-icon` for home screens. For clients that ask for `/favicon.ico` without reading the links, that path redirects (`302`, cached for 5 minutes) to the same file. The social image is the widest JPEG or PNG variant of at most 1600 pixels, else a JPEG or PNG original, else the widest WebP variant of at most 1600 pixels, else the original: link preview crawlers read JPEG and PNG everywhere, WebP mostly and AVIF hardly.

The title is the page's title through the site's title template, `%s | <site name>` without one. A page title that already holds the site's name or the template's own text (`Nilsen Elektro` of `%s | Nilsen Elektro`) as whole words, ignoring case, is used as it is: `Nilsen Elektro – elektriker i Bergen` stays, while `Kontakt` becomes `Kontakt | Nilsen Elektro`.

### Languages

A site in more than one [language](../../README.md#languages) serves its main language as above and each further one under its prefix: `/en` for the home page and `/en/about-us` for a page whose address is translated, `/en/om-oss` for one whose is not. A published page shows the languages with `live: true` in the snapshot; a preview shows every language of the draft. The first path segment picks the language when it is the prefix of one shown, and the rest of the path is routed as above in the document translated to it: each text with a translation replaced and the others in the main language, `<html lang>` the language, its own HTML of custom sections, and a `301` from a page's main-language path to its translated one (`/en/om-oss` to `/en/about-us`). A prefix of a language not shown is an ordinary path, so it answers `404`. The translated document is built once per published document and language.

Every page of such a site links to itself in each language: `<link rel="alternate" hreflang>` for each one and `x-default` for the main language, `og:locale:alternate` for the others, a language menu in the header and language links in the footer, and the sitemap lists each page in each language with the same alternates. The links of the lightbox and carousels read their labels in the page's language from `data-label-*` of `<html>`.

### Custom sections

A `custom:<slug>` section is output as the HTML the API had the sandbox render, from the document's `rendered` by section id, as it is: the API is its only writer, and the sandbox has sanitized it and wrapped it in the kit's `<section>`. The CSS of the custom section types the page uses, from their entries in `customSections`, goes into one `<style>` in the head, which cannot be closed from inside. A section without rendered HTML shows nothing on a published page.

## Live data

A published document with data sources is served with their current values, and one with a `reviews` section with the comments of customers that are published at the time. Before rendering a page of it, the renderer applies the live content of the snapshot: `GET ${API_INTERNAL_URL}/internal/sites/<siteId>/snapshots/<snapshotId>/live` with `Authorization: Bearer <FORMS_INTERNAL_TOKEN>`, which answers `{ data, rendered, reviews?, maxAgeSeconds }`. Its `data` replaces the document's values by slug, which sections read from the render context, and its `rendered` replaces the HTML of the custom sections that read data, by section id. On a page in a further language, a custom section whose HTML differs in that language keeps its published HTML, since the live HTML is the main language's. `reviews`, `{ moderated, items }`, goes to the reviews sections through the render context.

- The answer is reused per snapshot for `maxAgeSeconds`. After that the page is served with it while the next one loads in the background. An expired answer with reviews holds the page up for the next one like a first load, so a comment hidden since is not shown.
- The first load of a snapshot holds a page up for at most `RENDERER_LIVE_TIMEOUT_MS`; when it takes longer, the page is served as published and later pages get the answer once it is in.
- A refused, malformed or failed answer leaves the page as published, and the next try comes 30 seconds later.

Draft previews get their values from the draft document, which the API reads with them, and the published comments beside it. Pages carry `Cache-Control: public, max-age=60` as other pages do.

## Draft preview

The Studio and agents get a preview address from the content API: `http://<PREVIEW_HOST>/_preview/<token>/<path>`. For each request the renderer calls `GET ${API_INTERNAL_URL}/v1/preview/document` with `Authorization: Preview <token>`. The API answers `200 { siteId, document, issues, reviews? }`, or `401` for a token that is invalid or expired, which the renderer answers with `404`. A failing API, or one that does not answer within `RENDERER_PREVIEW_TIMEOUT_MS`, gives `503`. A draft is reused for three seconds per token.

The preview renders the draft in preview mode:

- Fields carry `data-field` and sections `data-section-id`, so a click in the Studio's frame can jump to the field.
- `<html data-studio-origin>` holds `STUDIO_ORIGIN`, and the page loads the preview script (`src/client/preview.ts`), which does nothing outside a frame. Inside the Studio's frame a click inside a section posts `{ type: "forge:select", sectionId, field }` (the nearest `data-field`) to the parent frame instead of following links or buttons, forms are not submitted, and hovering outlines a section. The parent can send `{ type: "forge:highlight", sectionId }`, which outlines the section and scrolls to it when it is out of view, and `{ type: "forge:restore-scroll", y }`. The page posts `{ type: "forge:scroll", y }` as it scrolls. Messages go only to `STUDIO_ORIGIN` and are accepted only from the parent frame on that origin.
- Page links, media addresses and redirects stay under `/_preview/<token>/`. In custom section HTML, every `href`, `src` and `srcset` address that starts with `/` (and not `//`) is put under the prefix as well, and page links among them keep `?template=`. Canonical and social addresses use `https://<PREVIEW_HOST>` with `NODE_ENV=production`, and the request's origin otherwise.
- `?template=<id>` shows the draft in another template; page links keep the parameter. Unknown ids are ignored.
- A banner lists the draft's problems when `issues` is not empty. A section whose props do not validate, or a custom section that did not render, shows a notice instead of its content.

Preview answers carry `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and `frame-ancestors` allowing `STUDIO_ORIGIN`. Logs show preview paths as `/_preview/[redacted]/…`, since the token grants access to the draft.

## Contact forms

A contact section with a form posts to `/_forge/forms/<sectionId>` on the site's own host, and on a page in a further language to `/<prefix>/_forge/forms/<sectionId>`. The renderer finds the site from the host as for pages and the section in the published snapshot, translated to the language of the prefix; a section that is not a contact section with a form, or a prefix of a language the published site does not show, answers `404`, and a post on `PREVIEW_HOST` `403`, since drafts take no messages. The answers, the redirect back to the page and the messages are in the page's language, and the post goes to the API with its `locale`.

1. **Origin.** A post whose `Sec-Fetch-Site` is anything but `same-origin` or `none`, or whose `Origin` names another host than the one it was sent to, answers `403`: a page of another site, also of a sibling site under `SITES_DOMAIN`, cannot post for its visitors.
2. **Body.** `application/x-www-form-urlencoded`, or a JSON object of strings, of at most 32 KB (`413` above, `400` for another type).
3. **Honeypot.** A value in the hidden `website` input is a bot: the post is answered as sent and dropped.
4. **Time stamp.** Every form carries `_ts`, `<unix seconds>.<HMAC>` signed with `FORMS_SIGNING_SECRET` for the site and section when the page was rendered. A post 0 to 3 seconds after that is answered as sent and dropped. A time stamp up to 60 seconds in the future, from a replica whose clock runs ahead, is accepted; a missing, forged, more than 24 hours old or further future time stamp answers `400`.
5. **Forwarding.** The other values go to `POST ${API_INTERNAL_URL}/internal/forms/submissions` with `Authorization: Bearer <FORMS_INTERNAL_TOKEN>`, with the site, snapshot, section and page path, the hostname it was sent to, the visitor's address, the user agent and the Turnstile answer. The API checks the values against the form, applies the rate limits, stores the submission and, when the site is live, e-mails it.

**The visitor's address** is the header `CLIENT_IP_HEADER` when the connection comes from an address in `RENDERER_TRUSTED_PROXIES`, the proxies in front of the renderer: `X-Real-IP` by default, which a Traefik with a Cloudflare plugin sets from Cloudflare's `CF-Connecting-IP`, or `CF-Connecting-IP` itself where Cloudflare's header reaches the renderer unchanged. From any other peer the header is ignored and the peer's own address is used, so a visitor cannot pick the address the API rate-limits them by. Set `RENDERER_TRUSTED_PROXIES` to the ranges the proxies connect from, and keep the renderer unreachable except through them.

A form post without script answers `303` to the page with `?sent=1#<sectionId>`, or `?sent=error#<sectionId>` when the API refused it or failed; the page then shows the section's message after sending, or that the message was not sent, in each contact form on it. The site script posts in the background with `Accept: application/json` and gets `{ "ok": true, "message" }` (`200`), or `{ "ok": false, "message" }` with `400`, `413`, `422` (the form is not filled in correctly), `429` (too many messages) or `502` (the API failed), and shows `message` in the form.

**Turnstile.** With `TURNSTILE_SITE_KEY` set, contact forms on published pages show the Cloudflare Turnstile widget, and only pages with a form load its script and allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`. The API's `TURNSTILE_SECRET_KEY` must be set at the same time; it refuses posts without an accepted answer solved on the hostname the post was sent to.

Logs carry the site and section ids of a dropped or refused post and its reason, never what was posted or the visitor's address.

## Booking

A booking section's page holds a form for the visitor's details, and a text for when the site takes no bookings, shown also without script. On pages with a booking section the renderer loads `booking.<hash>.js`, which says it is finding free times, asks the section's endpoint what it offers and, when the site takes bookings (it is live and booking is on), builds the choice of service, employee, day and free time around the form. The endpoints are on the site's own host, like contact form posts, and on a page in a further language under its prefix (`/en/_forge/booking/<sectionId>`), which the API then gets as `locale`:

| Request                                                                   | Forwarded to the API under `${API_INTERNAL_URL}/internal/sites/<siteId>/` | Answers                                                                                  |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /_forge/booking/<sectionId>`                                         | `GET snapshots/<snapshotId>/bookings/<sectionId>`                         | `{ open, services, employees, horizonDays }`, cached 15 s                                |
| `GET …/slots?serviceId=&employeeId=&from=&to=`                            | `GET snapshots/<snapshotId>/bookings/<sectionId>/slots`                   | `{ days: [{ date, slots: [{ startsAt, employeeIds }], full: [startsAt] }] }`, cached 5 s |
| `POST /_forge/booking/<sectionId>`                                        | `POST snapshots/<snapshotId>/bookings/<sectionId>`                        | `{ ok: true, status, startsAt, endsAt, arrivalWindow, serviceName, employeeName }`       |
| `POST …/manage`, `POST …/cancel` with `{ token }`                         | `POST bookings/manage`, `POST bookings/cancel`                            | The booking the token names, with `arrivalWindow`, `canCancel` and `feedback`            |
| `POST …/feedback` with `{ token, rating, comment, displayName, publish }` | `POST bookings/feedback`                                                  | The booking, with `feedback: "given"`                                                    |
| `POST …/stop-feedback` with `{ token }`                                   | `POST bookings/stop-feedback`                                             | `{ stopped: true }`                                                                      |

On `PREVIEW_HOST` the script reads the draft instead: `GET /_preview/<token>/_forge/booking/<sectionId>` and its `/slots` go to `GET draft/bookings` and `GET draft/bookings/slots`, uncached, when the draft holds the section. They answer whether or not the site is live and booking is on, so a preview shows the services, free times and the whole form. Sending the form in a preview only says that nothing was sent, and a `POST` to a booking endpoint on `PREVIEW_HOST` answers `403`.

Each service gives `arrivalWindow` and `confirmation`. For an appointment the script shows the start time. For an arrival window it shows a range, using `durationMinutes` for the choices and the booking's `endsAt` on the customer's link. Slots list employees with a place left, not their capacity or other bookings. The starts in `full` are arrival windows without a place left, which the script shows as disabled buttons marked as fully booked among the free ones; a booked appointment is only left out. With `confirmation: "manual"` the form sends a request (`requested`), which holds a place pending approval.

The script sends `windowMinutes` for an arrival window. If the window length or type has changed, `slot_taken` prompts a fresh selection. The receipt shows the saved range. The form keeps the same `submissionId` (UUID) when retrying a submission, so a lost response does not cost another place or send duplicate e-mails.

The published section controls whether the form asks for a visit address (`addressInput`) and a comment (`commentInput`), with an optional `commentLabel` and `commentPrompt`. The API ignores hidden fields. The submitted `address` and `comment` stay on the booking for staff; neither is in the public booking, manage or cancel responses or in booking e-mails.

Every call carries `Authorization: Bearer <FORMS_INTERNAL_TOKEN>`. A booking is checked like a contact form post: the origin (`403` with `invalid`), the body, the honeypot `website`, the signed `_ts` (bound to the booking section) and the visitor's address behind `RENDERER_TRUSTED_PROXIES`; a dropped one is answered `{ ok: true, status: "requested" }`. A refusal answers `{ ok: false, code }`, with `code` `closed` (`404`: no such booking section, or the site takes no bookings), `slot_taken` (`409`), `invalid` (`422`, with `issues`, or `400`), `captcha_failed` (`400`), `rate_limited` (`429`), `link_invalid` (`404`), `too_late` (`409`: too late to cancel with the link), `not_held` (`409`: the booking is already cancelled, declined or over), `feedback_given` or `feedback_closed` (`409`: the customer has answered, or is not asked) or `unavailable` (`502`). The link in a booking e-mail ends in `#booking=<token>`; the script reads it from the address fragment, which browsers never send to a server, removes it from the address bar and shows the booking with a button to cancel it. When its `feedback` is `open`, a form for a rating and a comment follows, and with `open` or `given` a button to not be asked again. With `TURNSTILE_SITE_KEY` set, the booking form shows the Turnstile widget as contact forms do.

## Rate limits

A visitor may send 300 requests a minute to `/_forge/forms/…` and `/_forge/booking/…`, over every site and the previews together, with bursts up to that many. Beyond it the renderer answers `429` with `{ ok: false, code: "rate_limited" }` and `Retry-After`, without asking the API. It counts in memory, per process, by the visitor's address behind `RENDERER_TRUSTED_PROXIES`; an IPv6 address counts by its /64. The API holds accepted messages and bookings to [lower limits](../../README.md#contact-forms).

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

Every HTML answer carries a Content-Security-Policy that allows scripts, styles, images, fonts and media from the site itself only (plus inline styles and `data:` images), frames only from the map and video hosts `https://www.google.com/maps/embed`, `https://www.openstreetmap.org`, `https://www.youtube-nocookie.com` and `https://player.vimeo.com` (and Turnstile's script and frame on pages with a contact form or a booking section when it is configured), forms that post to the site only, no `<base>`, no plugins, and `frame-ancestors 'none'` for published pages. It also sends `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff` and a `Permissions-Policy` that turns off camera, microphone, geolocation, payment, USB and topics.

Map and video sections build their embed addresses from fixed hosts and validated ids, never from the text an author typed.

## Assets

At start-up the renderer compiles the Tailwind stylesheet from `siteStylesheet` in `@forge/kit`, with the class names found in the source of the kit, the sections and the renderer's `src/render/` and `src/client/`. It bundles `src/client/site.ts`, `src/client/booking.ts` for published pages with a booking section, and `src/client/preview.ts` for draft previews only, with esbuild, together with the modules they import, such as `@forge/kit/calc`. All are served under names that hold a hash of their content.

The script only enhances pages that work without it: it closes the mobile menu on Escape or a link, shows the carousel buttons, opens gallery photos in a lightbox (its `<img>` is in the page only while it is open, so tools that check a page's images find no image without a source), sends contact forms in the background and shows the answer in the form, and computes the results of the kit's calculators again as a visitor changes an input.

The renderer hosts the theme fonts itself; fonts are never loaded from a third-party host. At start-up it reads the WOFF2 files of the `latin` and `latin-ext` subsets of the ten theme families from their Fontsource packages (`src/assets.ts`): the variable font where one exists, else the static weights 400 to 800 (Poppins), in normal and, where the package has it, italic style. They are served under `/_forge/assets/` named by a hash of their content, such as `inter-latin-wght-normal.<hash>.woff2`. Each page gets `@font-face` rules for the theme's heading and body families only (`src/render/fonts.ts`), with `font-display: swap` and each subset's `unicode-range`, so browsers fetch only the files the page's text needs, and preload links for the `latin` files of the body text's regular weight and the headings' semibold. Until a file has loaded, text shows in a system font stack that fits the family.

## Configuration

The renderer validates its variables at start-up and exits with a list of every one that is missing or invalid. An empty value counts as unset.

| Variable                      | Default                                                                | Value                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | `development`                                                          | `development`, `test` or `production`; production makes canonical addresses `https` and refuses `RENDERER_SLUG_HOSTS` |
| `LOG_LEVEL`                   | `info`                                                                 | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`                                                        |
| `RENDERER_HOST`               | `0.0.0.0`                                                              | Interface to listen on                                                                                                |
| `RENDERER_PORT`               | `3200`                                                                 | Port to listen on                                                                                                     |
| `DATABASE_URL`                | required                                                               | Postgres URL of the renderer's read-only role; `?sslmode=require` for TLS, as for the API                             |
| `S3_ENDPOINT`                 | required                                                               | URL of the S3 API                                                                                                     |
| `S3_REGION`                   | `us-east-1`                                                            | Region                                                                                                                |
| `S3_ACCESS_KEY_ID`            | unset                                                                  | Access key, set together with the secret key; both unset, the AWS SDK's default credentials apply (EKS Pod Identity)  |
| `S3_SECRET_ACCESS_KEY`        | unset                                                                  | Secret key                                                                                                            |
| `S3_BUCKET`                   | required                                                               | The media bucket                                                                                                      |
| `S3_FORCE_PATH_STYLE`         | `true`                                                                 | `true`, `false`, `1` or `0`                                                                                           |
| `SITES_DOMAIN`                | `localhost`                                                            | Domain of the `<slug>-<preview token>` and `<slug>` hostnames of sites                                                |
| `PREVIEW_HOST`                | `preview.localhost`                                                    | Hostname of draft previews                                                                                            |
| `RENDERER_SLUG_HOSTS`         | `false`                                                                | Serve `<slug>.<SITES_DOMAIN>` of private sites too; development only                                                  |
| `API_INTERNAL_URL`            | `http://localhost:3100`                                                | Address of the content API for draft documents, contact form posts and live data                                      |
| `STUDIO_ORIGIN`               | `http://localhost:5173`                                                | Origin allowed to frame previews                                                                                      |
| `RENDERER_DOCUMENT_CACHE_MB`  | `64`                                                                   | Size of the in-memory cache of published documents                                                                    |
| `RENDERER_PREVIEW_TIMEOUT_MS` | `15000`                                                                | How long the renderer waits for a draft document, 1000–120000; longer than the API's 8 seconds of preview rendering   |
| `RENDERER_LIVE_TIMEOUT_MS`    | `2000`                                                                 | How long the first page of a published snapshot with data sources waits for its [live data](#live-data), 0–30000      |
| `FORMS_SIGNING_SECRET`        | required                                                               | Signs the time stamp of every contact form, at least 32 characters; only the renderer holds it                        |
| `FORMS_INTERNAL_TOKEN`        | required                                                               | Bearer token of the API's `/internal` routes, at least 32 characters; the same value as the API's                     |
| `TURNSTILE_SITE_KEY`          | unset                                                                  | Cloudflare Turnstile site key; set, contact forms show the widget                                                     |
| `RENDERER_TRUSTED_PROXIES`    | `127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7` | Comma-separated CIDRs or addresses of the proxies whose `CLIENT_IP_HEADER` names the visitor of a form post           |
| `CLIENT_IP_HEADER`            | `x-real-ip`                                                            | The header, any case, in which those proxies name the visitor: `x-real-ip`, or `cf-connecting-ip` behind Cloudflare   |

With `NODE_ENV=production`, `FORMS_SIGNING_SECRET` and `FORMS_INTERNAL_TOKEN` containing `change-me`, as the placeholders in `.env.example` do, are refused at start-up. Generate each with `openssl rand -hex 32`.

## Tests

`npx vitest run --project renderer` runs the app against injected sources (`HostResolver`, `DocumentSource`, `LiveContent`, `MediaStore` in `src/sources.ts`), so it needs no database, bucket or API.
