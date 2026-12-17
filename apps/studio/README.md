# Studio

`@forge/studio` is the editor where site owners sign in and change the site an AI agent built for them: forms for each section beside a live preview of the draft, where a click on something in the preview opens its field. Nothing reaches the live site until the owner presses Publish. The Studio speaks English and Norwegian (bokmål).

It is a Vite and React single-page app. In production the API serves the built Studio on its own origin: `/` is the Studio, `/v1` and `/auth` are the API.

## Development

The Studio needs the API and the renderer running (see the [quick start](../../README.md#quick-start) and the [renderer's README](../renderer/README.md#running-it)):

```sh
npm run dev -w @forge/api
npm run dev -w @forge/renderer
npm run dev -w @forge/studio
```

The Studio then answers on <http://localhost:5173>. Vite proxies `/v1` and `/auth` to the API on `http://localhost:3100`, so the browser sees one origin, as in production. The renderer's `STUDIO_ORIGIN` must be `http://localhost:5173` (its default) for the preview to load in the Studio's frame.

### Development sign-in

A development build (`npm run dev`) shows a development sign-in form under the provider buttons. It takes an e-mail address and a name and opens the API's `/auth/dev-login?email=…&name=…&returnTo=…`, which signs in that person without a provider. The route exists only when the API runs with `AUTH_DEV_LOGIN=true`, which it accepts only with `NODE_ENV=development`. Production builds leave the form out (`import.meta.env.DEV`).

### Configuration

| Variable                 | Default                                                   | Value                                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_SITE_URL_TEMPLATE` | `http://{hostLabel}.localhost:3200` in `.env.development` | Address of a live site for the View site links; `{hostLabel}` is filled in from the site: `<slug>-<preview token>` until it is claimed, its slug after. Without it the Studio shows no link to the live site |

Vite reads it at build time from `apps/studio/.env*` or the environment, so set it before `npm run build`.

## Build and serving

```sh
npm run build -w @forge/studio
```

writes the app to `apps/studio/dist/`. The API serves it when `STUDIO_DIST_DIR` points at that directory (see [Studio and sign-in](../../README.md#studio-and-sign-in) in the main README): files of the build, hashed files under `/assets/` cached for a year, and `index.html` for every other `GET` outside `/v1`, `/auth`, `/mcp`, `/internal`, `/healthz` and `/readyz`, so the Studio's own router takes over. Its Content-Security-Policy allows frames from the origin of the API's `PREVIEW_BASE_URL` only.

When the API serves the Studio, `STUDIO_URL` on the API and `STUDIO_ORIGIN` on the renderer are the API's public address.

## Screens

| Path                          | Screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/sign-in`                    | A button per provider of `GET /auth/providers` (Google, the deployment's OpenID provider), and the development sign-in form in development builds; the claim and invitation screens send people here to sign in                                                                                                                                                                                                                                                                                         |
| `/claim#<token>`              | Takes over a site from a claim link                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/invite#<token>`             | Accepts an invitation to a site                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/`                           | The signed-in person's sites, with their status and last publish; platform administrators see every site, with their roles where they are a member                                                                                                                                                                                                                                                                                                                                                    |
| `/sites/<id>/edit[/<pageId>]` | The editor: a page's sections, the header and footer, and the preview at desktop or mobile width                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/sites/<id>/pages`           | Adds, renames, reorders and deletes pages; address, search description and `noindex` per page                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/sites/<id>/media`           | The media library: upload, fetch from an address, descriptions, file names, deletion of files nothing uses                                                                                                                                                                                                                                                                                                                                                                                            |
| `/sites/<id>/collections`     | Collections, their fields and their items                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/sites/<id>/data-sources`    | Data sources: adding one with its address and how often it is read, the last fetch or why it failed, fetch now, its values and the raw answer, changing and removing it. A `dataRef` field picks a source, then one of its values                                                                                                                                                                                                                                                                     |
| `/sites/<id>/design`          | Template (with a preview of the draft in each template), colours with a WCAG AA contrast check, fonts, corners and spacing                                                                                                                                                                                                                                                                                                                                                                            |
| `/sites/<id>/languages`       | The site's main language and its other languages: adding and removing one, Show on the site per language, and every text of the site once, by whole site, page and collection, to translate beside a preview in that language, with each page's address in it. `?locale=` opens a language, which the lists of things to fix and the publish dialog link to                                                                                                                                           |
| `/sites/<id>/publish`         | Publish, and the published versions with a rollback to any of them                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/sites/<id>/bookings`        | The calendar: a day with a column per employee (or only the signed-in person's own, the employee whose e-mail is their address), upcoming bookings by day, and requests to confirm or decline. A booking opens its details, the changes its status allows and moving it to another free time; New booking books a customer, known or new, at a free time; time off closes an employee or the whole business. The navigation shows how many requests wait                                              |
| `/sites/<id>/customers`       | The customer register: search, a filter by a custom field and its value, the customer card with details, tags (badges; existing tags are suggested while typing and the most used offered to click) and custom fields (rows of a field and a value, with the site's fields and their values suggested and their spelling kept), notes (changed by their author or an owner), and the history of bookings, notes and contact form messages from the same address; new booking, CSV export and deletion |
| `/sites/<id>/inbox`           | Messages from the site's contact forms, newest first, 25 at a time: read, mark unread or spam, delete. Opening a new message marks it read; the navigation shows how many are new, and warns in a message that was not e-mailed, and why                                                                                                                                                                                                                                                              |
| `/sites/<id>/settings`        | Site name, business details, social profiles, opening hours with exceptions, search and sharing, redirects                                                                                                                                                                                                                                                                                                                                                                                            |
| `/sites/<id>/booking-setup`   | Booking on the website on or off, the booking rules, the booking hours (or the published opening hours), and the services and employees with the services each does and their own hours                                                                                                                                                                                                                                                                                                               |
| `/sites/<id>/members`         | People: members with a checkbox per role, and invitations with the roles they give; while nobody has claimed the site, a claim link to hand it over (optionally for one address, working 1 to 30 days) and a button to stop the active one; owners and platform administrators only                                                                                                                                                                                                                   |
| `/sites/<id>/domains`         | The site's address and its own domains: adding one, the DNS records to create with a short guide (none for a domain whose DNS Web Forge manages), status, check now, the primary domain, removal; owners and platform administrators only                                                                                                                                                                                                                                                             |

The navigation of a site groups its screens in the order of the table: Website (Edit to Publish), Day to day (Bookings, Customers, Messages) and Setup (Settings to Domains), defined in `src/screens/site/site-screens.ts`. From 1280 pixels wide it is a sidebar beside the screen; narrower, and in the editor at any width, a menu button with the site's name opens it as a drawer from the left. The editor shows that button in its own toolbar, and the button counts the new messages and booking requests together.

A member holds one or more of the roles `owner`, `editor` and `staff` (see [Roles](../../README.md#roles)). `GET /v1/sites/:siteId` answers the actions they allow, and the navigation shows only the screens whose action is among them, and only the groups that keep one: building screens need `write` (Media `media`, Publish `publish`), Bookings and Customers `bookings`, Booking setup `bookings_setup`, Messages `inbox`, People and Domains `manage_members`. A site opens on the first screen shown, and a screen opened by address that the roles do not allow shows a notice. An archived site shows a notice and takes no changes. A visitor who is not signed in, on a claim or invitation link too, is sent to sign in first and comes back to the page afterwards. The editor opens a field from `?section=<sectionId|header|footer>&field=<path>`, which the lists of things to fix link to.

## How editing works

- **Forms from field descriptors.** A section's form is generated from its fields: `toDescriptor(sectionTypes[type].fields)` for built-in types, the field list in the draft's `customSections` for `custom:<slug>`. Values are checked with the field's own zod schema (`fieldsSchema`) before anything is saved, and errors show under the field. One rule is the Studio's own: an image needs a description unless it is marked decorative (`alt: ""`). `invalid_props` issues from the API are shown on the fields their `path` points at.
- **Page sessions.** Each open page has a session that keeps the owner's edits and saves each section 0.8 seconds after its last change, one request at a time, with the page's `revision`. Adding, moving, duplicating and removing sections queue behind those saves; a removed section can be undone from its notice. When the answer is `409 revision_conflict` (someone else, often the AI agent, changed the page), the session reloads the page, keeps the owner's changes to props nobody else changed, keeps the other version of props both changed, says so, and saves again, up to three attempts. A new section whose required fields cannot be filled in for the owner (an image, for example) stays in the Studio, marked as not added, until its form is valid. Leaving a page saves what is pending, and the next session of that page loads once that save is done, or after 15 seconds.
- **Header and footer.** They are edited in the editor and saved to the site settings with the site's `draftRevision` by one store per site, which lives while the app runs and keeps saving after the owner leaves the editor. When someone else changed other fields of the header or footer, the owner's changes are merged in; when they changed the same field, or replaced the section, the edit waits until the owner chooses Keep my version or Use theirs.
- **Languages.** Every other screen edits the main language, one input per field. The Languages screen lists each text of the draft once, however often it is used (`GET /translations`), with where it is used, the original beside one input in the chosen language that keeps to the original's length and line limits, and a suggestion for an edited text: the translation of the text that was in its place. To translate shows the texts without a translation, and keeps a text the owner is filling in on the list. Translations and page addresses are saved together 0.8 seconds after the last change, one request at a time (`PATCH /translations`); a change the API refuses is dropped with a message, one that failed to reach it is sent again with the next change. The preview shows the page of the text in focus in that language and reloads after each save; a click on a text in it opens the text's row. Adding, removing and showing a language on the site save `languages` of the settings at once. The publish dialog says how many texts each live language lacks, which then show in the main language.
- **Settings and design** are saved with their Save buttons. On a `revision_conflict` the Studio saves again when nobody else changed the same settings, and otherwise loads the other version and says so.
- **Time limits.** A request fails with `timeout` after 30 seconds, an upload after 5 minutes and a publish after 2 minutes. A failed save is shown in the editor's save status and sent again on the next edit.
- **Publishing.** Publish, in the editor or on the Publish screen, first waits for every pending save of the site's pages. A header or footer edit that is unsaved or waiting for the owner's choice stops the publish with a link to it in the editor. Otherwise the Studio reads `GET /v1/sites/:siteId/draft` and lists its issues with links to the fields, or confirms and publishes; an `invalid_document` answer lists the issues the same way.
- **Signing out** saves every open page and every header and footer edit first. When something could not be saved, the Studio asks before signing out and discarding it.

## Preview

The preview is a frame on the address from `POST /v1/sites/:siteId/preview-links` (one hour), renewed every 50 minutes. After each save it reloads in a second, hidden frame, which is scrolled to where the owner was and then swapped in.

The renderer's [preview script](../renderer/README.md#draft-preview) reports clicks (`forge:select`, with the section and the nearest field) and scrolling (`forge:scroll`). A click opens that section's form and focuses the field; the selected section is outlined in the preview (`forge:highlight`), and `forge:restore-scroll` keeps the position across reloads. The Studio accepts messages only from the origin of the preview address and of a known shape, and posts only to that origin.

## Languages and dates

The catalogues are `src/i18n/en.ts` and `src/i18n/nb.ts`; `src/i18n/schema-nb.ts` translates the labels and help of the built-in sections and fields. The first visit follows the browser's languages (`nb`, `nn` and `no` give Norwegian, otherwise English); the choice in the user menu is kept in `localStorage` (`forge.lang`).

Dates and times are shown in Norwegian time with the day before the month and a 24-hour clock in both languages: `30.10.2026 14:30` in English, `30.10.2026 kl. 14:30` in Norwegian. Calendar dates are written out: `Friday 30 October 2026`, `fredag 30. oktober 2026`.

## The API it expects

Every request is sent with `credentials: "same-origin"` and the header `X-Forge-Studio: 1`, which the API requires of state-changing requests that ride on the session cookie. Errors are read from the API's `{ "error": { "code", "message", "details" } }`; a `401` on any request moves to `/sign-in?returnTo=<the current path>`.

It uses these [content routes](../../README.md#content-api) under `/v1/sites/:siteId`, with the session instead of an API key:

| Area        | Routes                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Site        | `GET` (the site), `PATCH /settings`, `GET /draft`, `POST /publish`, `GET /snapshots`, `POST /rollback`, `POST /preview-links`               |
| Pages       | `GET`, `POST /pages`, `GET`, `PATCH`, `DELETE /pages/:pageId`, `POST /pages/reorder`                                                        |
| Sections    | `POST /pages/:pageId/sections`, `PATCH`, `DELETE /pages/:pageId/sections/:sectionId`, `POST …/:sectionId/move`, `…/duplicate`               |
| Media       | `GET`, `POST /media`, `POST /media/import`, `PATCH`, `DELETE /media/:mediaId`, `GET /media/:mediaId/content[?variant=]`                     |
| Collections | `GET`, `POST /collections`, `PATCH`, `DELETE /collections/:id`, items under `/collections/:id/items`, `POST …/items/reorder`                |
| Data        | `GET /data-sources`, `GET`, `PUT`, `DELETE /data-sources/:slug`, `POST /data-sources/:slug/refresh`                                         |
| Languages   | `GET /translations`, `PATCH /translations`                                                                                                  |
| Messages    | `GET /form-submissions?status=&limit=&offset=`, `PATCH /form-submissions/:id` with `{ status }`, `DELETE /form-submissions/:id`             |
| Domains     | `GET`, `POST /domains`, `POST /domains/:id/refresh`, `POST` and `DELETE /domains/:id/primary`, `DELETE /domains/:id`                        |
| Booking     | `GET`, `PATCH /booking-setup`, `POST`, `PATCH`, `DELETE /booking-services[/:id]` and `/booking-employees[/:id]`                             |
| Bookings    | `GET`, `POST /bookings`, `PATCH /bookings/:id`, `GET /booking-slots`, `GET`, `POST /booking-blocks`, `DELETE /booking-blocks/:id`           |
| Customers   | `GET`, `POST /customers`, `GET /customers/export`, `…/tags`, `…/fields`, `GET`, `PATCH`, `DELETE /customers/:id`, notes under `…/:id/notes` |

Besides them, the Studio calls:

| Request                                      | Answer                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET /v1/me`                                 | `{ user: { id, email, name, avatarUrl }, isPlatformAdmin, sites: [{ id, name, slug, roles, status }] }`, or `401` |
| `GET /v1/sites`                              | `{ sites: [site] }`, newest first: every site, for platform administrators only                                   |
| `GET /auth/providers`                        | `{ providers: [{ id, name }] }`: the configured ways to sign in                                                   |
| `GET /auth/<id>/start?returnTo=<path>`       | Full-page navigation; the API signs in with that provider and redirects back to `returnTo` with a session cookie  |
| `GET /auth/dev-login?email=&name=&returnTo=` | Development only: the same, without a provider                                                                    |
| `POST /auth/logout`                          | `204`                                                                                                             |
| `GET /v1/claims/:token`                      | `{ site: { id, name }, expiresAt, emailRequired, emailMatches }`                                                  |
| `POST /v1/claims/:token/redeem`              | `{ siteId }`; errors `claim_expired`, `claim_used`, `claim_email_mismatch`, `not_found`                           |
| `GET /v1/invites/:token`                     | `{ site: { id, name }, roles, expiresAt, emailMatches }`                                                          |
| `POST /v1/invites/:token/accept`             | `{ siteId }`                                                                                                      |
| `GET /v1/sites/:siteId/members`              | `{ members: [{ userId, email, name, roles, isYou }], invites: [{ id, email, roles, expiresAt }] }` (owners only)  |
| `POST /v1/sites/:siteId/invites`             | Body `{ email, roles }`; answers `{ url, expiresAt }`                                                             |
| `DELETE /v1/sites/:siteId/invites/:id`       | Withdraws an invitation                                                                                           |
| `GET /v1/sites/:siteId/claim-links`          | `{ claimLinks: [claimLink] }`, newest first; the People screen shows the active one of a site nobody has claimed  |
| `POST /v1/sites/:siteId/claim-links`         | Body `{ email?, ttlDays }`; answers `{ url, expiresAt, claimLink }`                                               |
| `DELETE /v1/sites/:siteId/claim-links`       | Stops the site's unused claim links                                                                               |
| `PATCH /v1/sites/:siteId/members/:userId`    | Body `{ roles }`                                                                                                  |
| `DELETE /v1/sites/:siteId/members/:userId`   | Removes a member; `409 last_owner` for the last owner                                                             |

## Structure

| Path                 | What it is                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/api/`           | The API client (`client.ts`) with its time limits, every call the Studio makes (`endpoints.ts`), response types                                                                |
| `src/auth/`          | The signed-in person (`useMe`), the guard for signed-in screens, the user menu, saving before sign-out, the development sign-in form                                           |
| `src/editor/`        | Editing logic without screens: page sessions, the header and footer store, settings saves, the publish check, validation, rich text, preview messages, contrast                |
| `src/editor/fields/` | The generated forms: one widget per field kind, the media picker                                                                                                               |
| `src/screens/`       | Sign-in, claim, invitation, not-found and the sites dashboard                                                                                                                  |
| `src/screens/site/`  | The screens of one site: editor, pages, media, collections, data sources, design, settings, publish and history, bookings, customers, booking setup, messages, people, domains |
| `src/i18n/`          | The message catalogues (`en.ts`, `nb.ts`, which must have the same keys), Norwegian for the schema's labels, date formatting                                                   |
| `src/ui/`            | The Studio's own components: buttons, inputs, switch, dialog, drawer, toast, tabs, sortable lists                                                                              |

## Tests

```sh
npx vitest run --project studio
```

runs in jsdom: the generated forms for each field kind, rich text conversion, the conflict handling of page sessions and of the header and footer store, preview message origins, the theme contrast check, the count of new messages after one is marked read, the count of booking requests after one is confirmed, the screens each set of actions shows, the texts the Languages screen lists to translate and when it saves them, and the messages shown for the API's refusals of a new domain.
