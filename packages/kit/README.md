# Kit

`@forge/kit` holds the primitives that built-in sections and custom sections are written with. Custom sections import only `react` and `@forge/kit`, so the kit's exports are a stable interface.

## Rules

- **Pure and synchronous.** A primitive renders the same markup for the same props and render context. No effects, no state, no data fetching, and no browser APIs while rendering.
- **No `Intl`.** Custom sections render in a sandbox without `Intl`, so the formatters are written in plain JavaScript.
- **No HTML strings.** Rich text renders to elements; nothing in the kit uses `dangerouslySetInnerHTML`.

## Render context

`RenderContext` is a React context the renderer provides around every page; `useRenderContext()` reads it. It holds the site's locale and settings, the theme, the mode (`published` or `preview`), the page being rendered, today's date in the site's time zone, resolvers for page links, site paths, media items and the contact form's address, under `data` the values of the site's data sources by slug (a custom section gets those it reads), under `languages` the page in each language of a site in more than one (the language's name, the page's address in it, and which one is current), and, under `form`, what contact forms need besides: the signed time stamp of a section's form, the outcome of the visitor's last post, and the Turnstile site key. The renderer provides `form`; custom sections have none, as they cannot hold forms.

## Primitives

| Export        | Renders                                                                                                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Container`   | Content centred at a readable width (`narrow`, `default` or `wide`) with side padding                                                                                                    |
| `Section`     | The outer `<section>` of a section: its anchor id, theme spacing, and `data-section-id` in preview                                                                                       |
| `Heading`     | `<h1>`–`<h6>` in the theme's heading font                                                                                                                                                |
| `Link`        | An anchor for a link value: page links resolve through the render context, external links opening a new tab get `rel="noopener noreferrer"`, the current page gets `aria-current="page"` |
| `Button`      | A button-styled `Link`, or a `<button>`; variants `primary`, `secondary`, `accent`, `light` and `outline`                                                                                |
| `Image`       | `<picture>` with AVIF and WebP sources from the media item's variants, a JPEG or PNG fallback, `width` and `height`, lazy unless `priority`                                              |
| `RichText`    | A rich text document as paragraphs, headings, lists and marks; unknown nodes are left out                                                                                                |
| `Icon`        | An inline SVG icon from a small set (`iconNames`), hidden from assistive technology unless it has a `title`                                                                              |
| `QrCode`      | A QR code of a value as inline SVG, black on white whatever the theme, with error correction M; nothing for an empty value or one too long to encode                                     |
| `field(name)` | `{ "data-field": name }` in preview mode and `{}` otherwise; spread it on the element that shows a field                                                                                 |

## Data

| Export            | Gives                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `useData(slug)`   | `{ value, fetchedAt }` of a data source of the site, or `undefined` while it has no value                |
| `useDataRef(ref)` | `{ value, fetchedAt }` of the value a `dataRef` field points to, or `undefined`                          |
| `readDataPath`    | The value at a path of keys and array indexes (`events.0.startsAt`) in a JSON value; own properties only |

## Calculators

`Calculator`, `CalcInput` and `CalcOutput` give a section number inputs and results that follow them. A result is `base` plus the sum of its terms, each a factor times one input or times several (`{ "length*width": 450 }`); the section computes the factors while rendering. The page is served with the results of the calculator's `defaults`, as `<output>` elements whose terms travel in `data-calc-*` attributes, and the renderer's site script computes them again as a visitor changes an input. Both use `@forge/kit/calc`, which holds the arithmetic and the number format, so the server and the browser show the same result. An output with an empty input shows `–`.

Further kinds of input (a slider, a choice) each add a component here and a row in the sanitizer's allow-list; a result that is not a sum of products adds a kind beside `terms` in `@forge/kit/calc`.

## Formatters

`formatTime`, `formatTimeRange`, `formatDate`, `formatDateTime`, `formatWeekday`, `formatWeekdayRange`, `formatNumber`, `formatPrice` and `formatFileSize` format for every site locale, each one module of `src/locales/` (weekday and month names, how a written-out date is built, separators and prices). Dates put the day first (`30.10.2026`, `30. oktober 2026`, `30 October 2026`, `30 de octubre de 2026`), times use the 24-hour clock (`08:00–16:00`), and Norwegian weekday and month names are lower case. `formatDateTime` shows an instant (an RFC 3339 string, or milliseconds or Unix seconds since the epoch) in Norwegian time, CET or CEST by the date: `30.10.2026 kl. 14:30` in Norwegian, `30.10.2026 14:30` in English.

## Styling

Style with Tailwind utility classes. The theme maps them to the site's theme tokens: `bg-primary`, `text-text` and the other colour tokens, `font-heading` and `font-body`, `rounded-theme` and `rounded-box`, `py-section` and `gap-gutter`. `rich-text` styles rich text.

The theme has two corner radii. `rounded-theme` is the theme's radius as set, for buttons, badges and single-line inputs, so a round theme gives pill buttons. `rounded-box` is the same radius capped at 1.5rem, for photos, maps, videos, cards, panels and multi-line fields such as a textarea, which a round theme would otherwise turn into ovals. `siteStylesheet` is the Tailwind entry the renderer compiles.

## Tests

`npx vitest run --project kit`.
