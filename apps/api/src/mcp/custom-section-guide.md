# Custom sections

A custom section is a section type of one site, written as one TSX file. Use one only when no built-in section type and variant can express the content: check `forge_list_section_types` first. The sandbox compiles it when you save it and renders it to static HTML on preview and publish; no JavaScript of it reaches the browser.

## Workflow

1. Design the fields: the content the owner edits, with the same field kinds as a collection (`text`, `richText`, `image`, `file`, `link`, `number`, `boolean`, `select`, `colour`, `list`, `group`, `collectionRef`, `dataRef`). Text and rich text fields are translated on a site in several languages; give a `text` field that holds data rather than prose, such as a phone number or an address, `translate: false`.
2. `forge_save_custom_section` with `siteId`, `slug`, `name`, `fields`, `source` and, for a section that shows data sources, `dataSources`. A refused compile answers `invalid_custom_section` with `details.diagnostics`: fix the source at each `line` and `column` and save again. To change a saved section, send the `revision` from `forge_get_custom_section` or the last save.
3. Place it like any section: `forge_add_section` (or `forge_set_page_sections`, `forge_create_page`) with `type: "custom:<slug>"` and props for its fields. `forge_get_section_type` with `type: "custom:<slug>"` and `siteId` gives the JSON Schema of its props.
4. Check it with `forge_create_preview_link` or `forge_screenshot_page`, then publish. A section that fails to render is an issue (`custom_render_failed`, with the sandbox's code as `reason`) and blocks publishing.

Changing the fields keeps the sections already placed; those whose props no longer fit come back as `instanceIssues` and as draft issues. Fix their props with `forge_update_section`. A section type that pages use cannot be deleted.

## The source

- One file with a default-exported function component. It receives `Props`, a type generated from the fields and available without an import: a field is present when it is required or has a default, optional otherwise. `RichTextDocument`, `ImageValue`, `FileValue` and `LinkValue` are available the same way. The save answers the generated type as `propsType`.
- Imports: `react` and `@forge/kit` only. No other module, no dynamic `import()`, `require`, `import.meta` or top-level `await`.
- No clock: a render is cached and repeated only when its props, its data or the date change, so `Date.now()` and `new Date()` give a stale time. Take "now" from a data source's `fetchedAt`, and today's date from `useRenderContext().today`.
- Pure and synchronous: render from props, data sources and the render context only. No `useEffect`, `useState` updates, `fetch`, timers, promises, `Suspense`, `console`, `process` or DOM. `Intl`, `toLocaleString`, `toLocaleDateString`, `localeCompare` and the other locale methods throw: format with the kit.
- The sandbox wraps your output in the kit's `Section` (the section's `id`, `py-section` spacing and the Studio's markers). Do not render `Section` yourself; start with `Container` or your own element.
- TypeScript is strict: handle optional fields (`items ?? []`, `price != null`).

## `@forge/kit`

| Export                                             | Signature                                                                                                                                                                               |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Container`                                        | `<Container width?="narrow" \| "default" \| "wide" className? …div>`: centred content with side padding                                                                                 |
| `Heading`                                          | `<Heading level={1–6} className? …>`: heading in the theme's heading font; use 2–6, the page has the `h1`                                                                               |
| `Image`                                            | `<Image image={ImageValue \| undefined} sizes? priority? alt? className? pictureClassName? data-field?>`: responsive `<picture>`; renders nothing without an image                      |
| `Link`                                             | `<Link to={LinkValue} className? …a>{children?}</Link>`: page links resolve by id; children default to the label                                                                        |
| `Button`                                           | `<Button link={LinkValue} variant?="primary" \| "secondary" \| "accent" \| "light" \| "outline" className? data-field?>{children?}</Button>`: children default to the label             |
| `RichText`                                         | `<RichText value={RichTextDocument \| undefined} className? data-field?>`: paragraphs, headings, lists, links                                                                           |
| `Icon`                                             | `<Icon name={IconName} className? title? filled?>`; `iconNames` lists the names (`phone`, `mail`, `map-pin`, `clock`, `check`, `arrow`, `star`, `quote`, `download`, social networks …) |
| `QrCode`                                           | `<QrCode value={string} label={string} className?>`: a QR code of `value` as inline SVG, black on white; `label` is its accessible name (its `<title>`); size it with `className` (`h-40 w-40`)         |
| `field`                                            | `field(name: string)`: spread on the element that shows a field, `{...field("title")}`, `field("items.0.name")` for nested ones                                                         |
| `useRenderContext`                                 | `useRenderContext()`: `{ locale, mode, currentPath, today, resolvePage(id), resolveMedia(id) }`                                                                                         |
| `useData`                                          | `useData<T>(slug)`: `{ value: T, fetchedAt }` of a data source in `dataSources`, or `undefined` while it has no value                                                                   |
| `useDataRef`                                       | `useDataRef(ref)`: `{ value, fetchedAt }` of the value a `dataRef` field points to, or `undefined`                                                                                      |
| `readDataPath`                                     | `readDataPath(value, "events.0.startsAt")`: the value at a path of keys and indexes, or `undefined`                                                                                     |
| `formatDateTime`                                   | `formatDateTime(instant, locale, { style?, time? })`: an instant in Norwegian time, `03.12.2026 kl. 15:30`; `time: false` for the date only                                             |
| `formatPrice`                                      | `formatPrice(amount, locale, { currency? })`: `kr 1 234`, `kr 49,50`                                                                                                                    |
| `formatNumber`                                     | `formatNumber(value, locale, { decimals? })`: `1 234,5`                                                                                                                                 |
| `formatDate`                                       | `formatDate(isoDate, locale, { style?: "numeric" \| "long" \| "short" \| "dayMonth", weekday? })`: `30.10.2026`, `30. oktober 2026`                                                     |
| `formatTime`, `formatTimeRange`                    | `formatTime("8:00")`: `08:00`; `formatTimeRange("08:00", "16:00")`: `08:00–16:00`                                                                                                       |
| `formatWeekday`, `formatWeekdayRange`, `weekdayOf` | `formatWeekday("monday", locale, style?)`: `mandag`; `weekdayOf(isoDate)`                                                                                                               |
| `formatFileSize`                                   | `formatFileSize(bytes, locale)`: `2,4 MB`                                                                                                                                               |
| `resolveLink`                                      | `resolveLink(useRenderContext(), link)`: `{ href, target?, rel?, current }` or undefined                                                                                                |
| `Calculator`, `CalcInput`, `CalcOutput`            | Number inputs a visitor changes and results that follow them; see [Calculators](#calculators)                                                                                           |

Take the locale from `useRenderContext().locale`, not a literal, so the section follows the site's language.

## Data sources

A section shows values of the site's data sources (`forge_list_data_sources`) in two ways, and is rendered again whenever their values change, without a publish:

- **The whole value.** List the slugs in `dataSources` when saving, and read them with `useData("events")`. Use it for lists and tables, such as upcoming dates.
- **One value an editor picks.** A `dataRef` field holds `{ source, path }`; read it with `useDataRef(props.figure)`. Its sources need not be in `dataSources`.

Values are JSON as the address sent them: check their type before use, and render a fallback when `useData` or `useDataRef` gives `undefined` (the source has no value yet) or the value has another shape. Large amounts often come as strings: `Number(value)`. Show instants with `formatDateTime`, which converts them to Norwegian time and takes RFC 3339 strings, milliseconds and Unix seconds. The save's test render runs with the sources' current values.

```tsx
import { Container, formatDateTime, useData, useRenderContext } from "@forge/kit";

type Calendar = { events: { title: string; startsAt: string }[] };

export default function Events({ heading }: Props) {
  const { locale } = useRenderContext();
  const calendar = useData<Calendar>("events")?.value;
  const events = calendar && Array.isArray(calendar.events) ? calendar.events : [];
  return (
    <Container>
      <h2 className="font-heading text-3xl">{heading}</h2>
      {events.length === 0 ? (
        <p className="mt-4 text-muted">Ingen kommende arrangementer.</p>
      ) : (
        <ul className="mt-6 space-y-2">
          {events.map((event) => (
            <li key={`${event.startsAt}-${event.title}`}>
              {formatDateTime(event.startsAt, locale)}: {event.title}
            </li>
          ))}
        </ul>
      )}
    </Container>
  );
}
```

## Calculators

A calculator lets visitors enter numbers and see results change, such as a price estimate or the rewards of an amount. The page is served with the results of `defaults`, and the site's script computes them again as an input changes; none of your code reaches the browser.

- `<Calculator defaults={{ name: value }}>` holds the inputs and results; `className` lays them out.
- `<CalcInput name label min? max? step? />` is a number input inside its label.
- `<CalcOutput terms base? decimals? />` is a result: `base` plus each factor in `terms` times its input, or times several inputs joined by `*` (`{ "length*width": 450 }`). It shows `–` while an input it uses is empty. Add units as text around it.

Compute the factors while rendering, from props and data sources: a result is a sum of products of the visitor's inputs, so a rate or a price that changes the result goes into the factor. For a table of results, place one `CalcOutput` per cell.

```tsx
import { CalcInput, CalcOutput, Calculator, Container } from "@forge/kit";

export default function Estimate({ hourlyRate, callOut }: Props) {
  return (
    <Container width="narrow">
      <Calculator defaults={{ hours: 2 }} className="grid gap-4 rounded-box bg-surface p-gutter">
        <CalcInput name="hours" label="Timer" min={0} step={0.5} />
        <p className="text-2xl font-semibold">
          kr <CalcOutput terms={{ hours: hourlyRate }} base={callOut} />
        </p>
      </Calculator>
    </Container>
  );
}
```

## Styling

- Tailwind utility classes in `className`, with Tailwind's default scale and breakpoints (`md:grid-cols-2`, `gap-6`, `text-3xl`).
- Theme tokens follow the site's theme: colours `primary`, `secondary`, `accent`, `background`, `surface`, `text`, `muted`, plus `white` and `black` (`bg-primary`, `text-text`, `border-muted`, `bg-primary/10`); Tailwind's default palette (`gray-500`, `blue-600` …) gets no CSS. Fonts `font-heading` and `font-body`; `rounded-theme` for buttons and badges, `rounded-box` for photos, cards and panels (the theme's radius, at most 1.5 rem); spacing `section` and `gutter` with any spacing utility (`py-section`, `gap-gutter`, `p-gutter`); `rich-text` for body text.
- No `style` attribute and no `<style>`. Arbitrary values that load something (`bg-[url(…)]`) are refused. A `colour` field cannot be applied; offer a `select` of theme tokens instead.
- Class names must appear whole in the source (`"bg-primary"`, not `` `bg-${tone}` ``): only those get CSS.

## Markup and accessibility

- No `h1`: the page has one. Start at `h2` and do not skip levels.
- Pictures only through `Image` with media ids from `forge_import_media`; `alt` from the image value, `""` only for decoration.
- Links through `Link` or `Button`; their text says where they lead. External addresses are `https:`, `http:`, `mailto:` or `tel:`.
- No scripts, iframes, forms or event handlers, and no inputs besides the number inputs of a calculator: the sanitizer removes them, and the save lists what it removed in `warnings`. Interactive disclosure works with `<details>` and `<summary>`; numbers a visitor enters work with the kit's calculator.
- Lists as `ul`/`ol`, tables with `th` and `scope`, decorative icons without `title`.
- Charts are inline SVG with `svg`, `g`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon` and `title`, coloured with theme classes (`fill-primary`, `stroke-muted`); no `use`, `image`, `text`, gradients or animation. Put the figures in text or a table as well, and give the `svg` `role="img"` and an `aria-label`.
- Ids are prefixed with the section's id; `href="#id"` and `aria-labelledby` follow.

## Limits

Source 64 KB, compiled bundle 256 KB, a render 250 ms of CPU and 64 MB of memory, rendered HTML 512 KB with at most 10 000 elements. The lists' `minItems` may ask for at most 1000 values in all, counted through nested lists and groups.

## Diagnostics

Every diagnostic is `{ stage, message, line?, column?, code? }`, with `line` and `column` 1-based in your source:

| Stage     | Means                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `size`    | The source or the bundle is too large                                                                                           |
| `syntax`  | TypeScript cannot parse the source, or there is no default export                                                               |
| `imports` | A module other than `react` or `@forge/kit`, `import()`, `require`, `import.meta` or top-level `await`                          |
| `types`   | A type error; `code` is the TypeScript error (`TS2339`)                                                                         |
| `css`     | A class produced CSS that loads a resource or is not allowed                                                                    |
| `render`  | The test render with sample props failed; `code` is `runtime_error`, `timeout`, `memory`, `output_too_large` or `worker_failed` |

## Example

Fields:

```json
{
  "title": { "kind": "text", "label": "Title", "required": true },
  "intro": { "kind": "richText", "label": "Intro" },
  "items": {
    "kind": "list",
    "label": "Items",
    "of": {
      "kind": "group",
      "label": "Item",
      "fields": {
        "name": { "kind": "text", "label": "Name", "required": true },
        "price": { "kind": "number", "label": "Price" }
      }
    }
  }
}
```

Source:

```tsx
import { Container, RichText, field, formatPrice, useRenderContext } from "@forge/kit";

export default function PriceBoard({ title, intro, items }: Props) {
  const { locale } = useRenderContext();
  return (
    <Container>
      <h2 className="font-heading text-3xl text-primary" {...field("title")}>
        {title}
      </h2>
      {intro ? <RichText value={intro} className="mt-4" {...field("intro")} /> : null}
      <ul className="mt-8 grid gap-4 md:grid-cols-2">
        {(items ?? []).map((item, index) => (
          <li
            key={item.name}
            className="flex justify-between rounded-box bg-surface p-gutter"
            {...field(`items.${index}`)}
          >
            <span>{item.name}</span>
            {item.price != null ? (
              <span className="font-semibold">{formatPrice(item.price, locale)}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Container>
  );
}
```

Props of a section of this type:

```json
{
  "title": "Kaker",
  "items": [{ "name": "Skillingsbolle", "price": 45 }, { "name": "Kanelsnurr", "price": 39 }]
}
```
