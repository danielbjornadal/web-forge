# Sandbox

`@forge/sandbox` is an internal service that runs what AI agents write. It compiles and renders custom sections: sections an agent writes for one site as a single TSX file, compiled when they are saved and rendered to static HTML on preview and publish; their JavaScript never reaches a browser. And it runs the [scripts](../../README.md#scripts-instead-of-tools) with which agents call Web Forge's functions. Only the API calls the service, with a shared bearer token; it is not meant to be reachable from the internet.

A compile type-checks the source against the real types of React and `@forge/kit`, bundles it, builds its CSS with Tailwind and renders it once with sample props. A render runs a stored bundle in QuickJS-ng, compiled to WebAssembly, with fresh memory per render, and sanitizes the HTML with `@forge/sanitize` in the same worker thread and within the same deadline.

## Run it in development

```sh
SANDBOX_TOKEN=$(openssl rand -hex 32) npm run dev -w @forge/sandbox
```

The dev script reloads on change and reads the root `.env`. At start the service bundles the prelude (React's static renderer, the kit and the render harness), starts the render workers, the script workers and the compile worker, and listens at once; `/readyz` answers `200` once a render worker, a script worker and the compiler are ready, about two seconds after start.

```sh
curl -sS -X POST http://localhost:3300/v1/compile \
  -H "Authorization: Bearer $SANDBOX_TOKEN" -H "Content-Type: application/json" \
  -d '{"slug":"hello","source":"export default function Hello({ title }: Props) { return <h2 className=\"text-primary\">{title}</h2>; }","fields":{"title":{"kind":"text","label":"Title","required":true}}}'
```

## Writing a custom section

A section is one TSX file with a default export: the component. It may import only `react` and `@forge/kit` (`Container`, `Section`, `Heading`, `Image`, `Link`, `Button`, `RichText`, `Icon`, `QrCode`, `field()`, the formatters, `useRenderContext()`, and `useData()` and `useDataRef()` for the values of the site's data sources).

- **Props.** The source sees an ambient `type Props` generated from the section's fields, without importing it: a field is present when it is required or has a default, and optional otherwise. The value types `RichTextDocument`, `ImageValue`, `FileValue`, `LinkValue` and `DataRef` are ambient as well. A compile answers the generated type as `propsType`.
- **Synchronous.** Rendering is `renderToStaticMarkup` without timers or a microtask queue: promises never settle, so `use(promise)`, Suspense and effects do nothing. There is no `fetch`, `process`, `console`, `WebAssembly` or DOM.
- **No `Intl`.** `toLocaleString`, `toLocaleDateString`, `toLocaleUpperCase`, `localeCompare` and the other locale methods throw. Format with the kit's `formatNumber`, `formatPrice`, `formatDate`, `formatTime` and friends.
- **Styling** is Tailwind utility classes in `className`, with the site's theme: `bg-primary`, `text-muted`, `font-heading`, `rounded-theme`, `rounded-box`, `py-section`, `gap-gutter` and Tailwind's default scale. No `style` attribute and no `<style>`; arbitrary values that load a resource (`bg-[url(…)]`) are refused. Pictures go through the kit's `Image`.
- **Markup** passes the allow-list of `@forge/sanitize` ([packages/sanitize/src/index.ts](../../packages/sanitize/src/index.ts)): no `h1` (the page owns it), scripts, frames, forms, `style` or event handlers, and no inputs besides the number inputs of the kit's calculator (every `input` comes out as `type="number"`); links go to `https:`, `http:`, `mailto:`, `tel:`, site paths or fragments; images come from the site's media. `data-section-id` is removed, and every `id` becomes `<sectionId>--<id>`, with fragment links (`href="#id"`) and ARIA references (`aria-labelledby`, `aria-describedby`, `aria-controls` …) rewritten to match, so a section cannot collide with the page's own ids. `data-field` from the kit's `field()` is kept. A compile warns when the sample render lost markup to the sanitizer.

## HTTP API

Every `/v1` route requires `Authorization: Bearer <SANDBOX_TOKEN>`, compared in constant time, and answers `401` without it. Bodies are JSON; unknown fields are refused.

### `POST /v1/compile`

Body, at most 4 MB:

| Field    | Value                                                                                                          |
| -------- | -------------------------------------------------------------------------------------------------------------- |
| `slug`   | The section type's slug, 1–64 characters; the test render uses `custom-<slug>` as section id                   |
| `source` | The TSX source, at most 64 KB as UTF-8                                                                         |
| `fields` | The section's field descriptor (`FieldsDescriptor` of `@forge/schema`), validated with `parseFieldsDescriptor` |
| `data`   | Optional: the values of the data sources the section reads, `{ <slug>: { value, fetchedAt } }`                 |

The stages run in order and the first that fails answers:

1. **size**: the source is at most 64 KB.
2. **syntax**, **imports**, **types**: TypeScript parses the source, the import rules are checked (only `react`, `react/jsx-runtime` and `@forge/kit`; no dynamic `import()`, `require`, `import.meta`, top-level `await` or triple-slash directives; a default export) and the source is type-checked in strict mode against React's and the kit's types, with `Props` ambient.
3. **css**: Tailwind builds the utilities whose class names appear in the source, with the kit's theme mapping, as one `@layer utilities` block without preflight or theme variables. CSS containing `url(`, `src(`, `image-set(`, `image(`, `@import`, `expression(`, `javascript:`, a binding, `</` or `<!`, also behind CSS escapes, is refused.
4. esbuild bundles the source (JSX automatic, ES2023, CommonJS wrapped into one expression); a bundle over 256 KB fails as **size**.
5. **render**: the bundle renders once in preview mode, with props built from the fields (each field's default, else a plausible value of its kind) and sample media and pages, and with `data` in the render context. A `dataRef` field points to the first scalar of the first source in `data`, or to a sample source `sample` holding `{ "value": 42 }`.

`200` when it compiles:

```json
{
  "ok": true,
  "bundle": "(function(){…})()",
  "css": "@layer utilities { … }",
  "propsType": "type Props = {\n  title: string;\n};",
  "sampleHtml": "<section id=\"custom-hello\" data-section-id=\"custom-hello\" class=\"py-section\">…</section>",
  "warnings": []
}
```

`422` when it does not, with every problem of the failing stage:

```json
{
  "ok": false,
  "diagnostics": [
    {
      "stage": "types",
      "message": "Property 'size' does not exist on type 'string'.",
      "line": 6,
      "column": 85,
      "code": "TS2339"
    }
  ]
}
```

A diagnostic is `{ stage, message, line?, column?, code? }`: `stage` is `size`, `syntax`, `imports`, `types`, `css` or `render`; `line` and `column` are 1-based in the section's source; `code` is the TypeScript error (`TS2339`) or, for `render`, the render error code (see below). Warnings have the same shape. One deadline, `SANDBOX_COMPILE_TIMEOUT_MS`, covers the whole compile: the test render gets the smaller of `SANDBOX_RENDER_TIMEOUT_MS` and what is left of it. A compile that runs out of time, or whose type check needs more than 512 MB, fails at the stage it was in (`syntax` while bundling).

### `POST /v1/render`

Body, at most 4 MB:

| Field                 | Value                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `bundle`              | A bundle from a compile                                                                            |
| `props`               | The section's props, validated against its fields by the caller; a JSON object of at most 1 MB     |
| `context.locale`      | A site locale of `@forge/schema`, such as `nb-NO` or `en-GB`: the language of the page             |
| `context.mode`        | `published` or `preview`; preview adds `data-section-id` and the `data-field` markers of `field()` |
| `context.sectionId`   | The section's id, the `id` of its `<section>`                                                      |
| `context.pages`       | Page ids to addresses, for `resolvePage` and page links                                            |
| `context.media`       | Media ids to `MediaRef`s, for `resolveMedia` and `Image`                                           |
| `context.currentPath` | Optional: the path of the page being rendered, default `/`                                         |
| `context.today`       | Optional: today as an ISO date, default today in `Europe/Oslo`                                     |
| `context.renderedAt`  | Optional: milliseconds since the epoch, default the time of the request                            |
| `context.site`        | Optional: the site's settings, for sections that read them from the render context                 |
| `context.data`        | Optional: the values of the data sources the section reads, `{ <slug>: { value, fetchedAt } }`     |

The section renders inside the kit's `RenderContext`. Its HTML is sanitized with `sanitizeSectionHtml(html, { sectionId })` and then put in the kit's `Section`, rendered by the service itself: the wrapper is the only element with the section's `id` and, in preview, its `data-section-id`. The answer is final: sanitizing it again would also namespace the wrapper's own `id` and remove its `data-section-id`. Media addresses are root-relative, `/_media/<id>/<file>` with `<file>` `original` or `w<width>.<format>`, and page addresses are passed through as given, so the caller can prefix them for a preview.

`200 { "ok": true, "html": "<section …>…</section>" }`, or `422 { "ok": false, "code", "message" }`:

| Code               | When                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| `timeout`          | Rendering and sanitizing took longer than `SANDBOX_RENDER_TIMEOUT_MS`                          |
| `memory`           | The render needed more than `SANDBOX_RENDER_MEMORY_MB`                                         |
| `output_too_large` | The HTML is larger than `SANDBOX_MAX_OUTPUT_BYTES`, or has more than 10 000 elements           |
| `runtime_error`    | The section threw, or has no default export; `message` holds the error, at most 500 characters |
| `worker_failed`    | The render worker failed or stopped, not the section; rendering again may succeed              |
| `invalid_props`    | `props` is not an object or exceeds 1 MB                                                       |

### `POST /v1/render-batch`

For publishing: `{ "items": [ { "bundle", "props", "context" }, … ] }` with 1–50 items, body at most 32 MB. A batch is admitted when the render queue has room; its items enter the queue as far as it has room and the rest follow as renders finish, ahead of later requests, so the queue never exceeds `SANDBOX_QUEUE`. The answer is `200 { "ok": true, "results": [ … ] }` with one `/v1/render` result body per item, in order.

### `POST /v1/scripts` and `POST /v1/scripts/:id/answers`

Runs a script, an async arrow function in JavaScript, up to the point where it waits for calls. Body of the start, at most 1 MB: `{ "source" }`, at most 64 KB. `200 { "ok": true, "id", "step" }`, where `step` is one of:

| `state`    | Holds                            | Means                                                                                              |
| ---------- | -------------------------------- | -------------------------------------------------------------------------------------------------- |
| `paused`   | `calls`: `[{ id, name, input }]` | The script called `forge.<name>(input)`, once or several times, and waits; `input` is JSON         |
| `finished` | `result`                         | What the script returned, as JSON; `null` when it returned nothing                                 |
| `failed`   | `code`, `message`                | It ended with `timeout`, `memory`, `result_too_large`, `runtime_error`, `stuck` or `worker_failed` |

The caller answers every call of a `paused` step at `/v1/scripts/:id/answers` with `{ "answers": [{ "id", "answer" }] }`, at most 32 MB, and gets `200 { "ok": true, "step" }`. An `answer` is JSON in a string: `{ "ok": true, "value" }` settles the promise of the call, and `{ "ok": false, "error": { "code", "message", "details"? } }` rejects it. Calls the script did not wait for are handed over as well before it finishes. `404 not_found`: no such script waits, since it ended, ran out of time or the service restarted.

`DELETE /v1/scripts/:id` drops a script that waits and answers `204`.

A script keeps a worker thread, with its engine as it is, from its start to its end, at most 45 seconds; when all are taken, a start answers `busy`. It lives in the process that started it, so run one replica, or route the requests of a script to the same one.

`stuck` is a script that waits for a promise no answer settles. `line` numbers appear in the message of a syntax error.

### Other answers

Other errors answer `{ "ok": false, "code", "message", "issues"? }`:

| Code                | Status | When                                                                                                                  |
| ------------------- | ------ | --------------------------------------------------------------------------------------------------------------------- |
| `bad_request`       | 400    | The body is not JSON                                                                                                  |
| `validation_failed` | 400    | The body breaks the tables above; `issues` lists `{ path, message }`                                                  |
| `invalid_fields`    | 400    | `fields` of a compile is not a valid field descriptor; `issues` holds zod's issues                                    |
| `unauthorized`      | 401    | The bearer token is missing or wrong                                                                                  |
| `payload_too_large` | 413    | The body exceeds the route's limit                                                                                    |
| `busy`              | 503    | The render queue or the compile queue is full, or every script worker is taken; retry after the `Retry-After` seconds |

### `GET /healthz` and `GET /readyz`

Without a token. `/healthz` answers `200` while the process runs. `/readyz` answers `200` when a render worker, a script worker and the compiler are ready, else `503`; it does no work.

## Configuration

| Variable                     | Default       | Meaning                                                                   |
| ---------------------------- | ------------- | ------------------------------------------------------------------------- |
| `SANDBOX_TOKEN`              | required      | The bearer token of every `/v1` request, at least 32 characters           |
| `SANDBOX_HOST`               | `0.0.0.0`     | Listen address                                                            |
| `SANDBOX_PORT`               | `3300`        | Listen port                                                               |
| `SANDBOX_WORKERS`            | min(4, CPUs)  | Render worker threads                                                     |
| `SANDBOX_QUEUE`              | `32`          | Renders (and compiles) waiting for a worker before requests answer `busy` |
| `SANDBOX_RENDER_TIMEOUT_MS`  | `250`         | Time to render one section and sanitize its HTML                          |
| `SANDBOX_RENDER_MEMORY_MB`   | `64`          | Memory of one render                                                      |
| `SANDBOX_MAX_OUTPUT_BYTES`   | `524288`      | HTML of one render, in UTF-8 bytes                                        |
| `SANDBOX_COMPILE_TIMEOUT_MS` | `10000`       | Duration of one compile                                                   |
| `SANDBOX_RECYCLE_AFTER`      | `1000`        | Renders after which a render worker is replaced                           |
| `SANDBOX_SCRIPT_WORKERS`     | `4`           | Scripts at the same time, the waiting ones included                       |
| `LOG_LEVEL`                  | `info`        | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`            |
| `NODE_ENV`                   | `development` | `development`, `test` or `production`                                     |

An invalid or missing variable stops the service at start with a list of the problems.

## Isolation

Agent code runs only inside QuickJS-ng compiled to WebAssembly, never in Node's own JavaScript engine:

- **Fresh engine per render.** Every render instantiates the shared, precompiled WebAssembly module with a new linear memory whose maximum is fixed (`SANDBOX_RENDER_MEMORY_MB` plus 32 MB for the engine), creates a new QuickJS runtime and context, evaluates the prelude, the bundle and the props, and throws all of it away afterwards. Nothing carries over between renders, and a memory-safety bug in QuickJS stays inside that render's memory.
- **Nothing to reach.** A render registers no host function in its engine, so there is no path to Node, the file system or the network. Promise jobs are never run, and there are no timers.
- **Scripts reach one function.** A script runs in a worker of its own kind, apart from the renders. Its engine has a single host function, which takes a name and JSON as two bounded strings and hands them to the caller of the service; the service itself does nothing with them, and the API decides about each call. Every script gets a new engine in a new worker, which is terminated when the script ends. It has 2 seconds of computing in all, 64 MB, at most 100 calls waiting at the same time and 64 000 characters for its result.
- **Limits.** The QuickJS interrupt handler stops a render at its deadline; a built-in operation it cannot interrupt (such as joining a huge array), and markup that takes too long to sanitize, are stopped by terminating the worker thread 50 ms later, and a new worker takes its place. Memory is capped by QuickJS's limit and the WebAssembly maximum. Output and error text are measured inside the engine before they are copied out, so the worker's own heap holds one capped output and the sanitizer's work on it.
- **Queues.** Renders and compiles wait in bounded queues and answer `busy` beyond them, so a stream of slow sections costs at most the pool's CPUs. Workers are replaced after `SANDBOX_RECYCLE_AFTER` renders.
- **Compiles** never run agent code in Node: TypeScript reads only its own libraries, React's and `zod`'s types, the source of `@forge/schema` and the kit's declarations (emitted in memory at start), and esbuild resolves only the allowed modules. The type check runs in its own worker thread with a 512 MB heap, which is replaced when a compile overruns or exhausts it.
- **Output.** The HTML of every render passes `@forge/sanitize` in the worker thread, outside the engine, before it leaves the service. The API, its only caller, stores it and the renderer outputs it as it is, without sanitizing it again (see [`POST /v1/render`](#post-v1render)); published pages should still send a strict Content Security Policy.

## Container

- Node 24, run with the tsx loader with `apps/sandbox` as the working directory, as its `start` script does: `node --import tsx src/main.ts`. tsx reads the `tsconfig.json` of the working directory, and `apps/sandbox/tsconfig.json` is the one that compiles the kit's components with React's automatic JSX runtime; started from the repository root, every compile fails with `React is not defined`. The worker threads run with Node's own type stripping. The image needs the workspace sources of `apps/sandbox` and of the packages it uses (`@forge/kit`, `@forge/schema`, `@forge/sanitize`, `@forge/config`), the root `tsconfig.base.json` that `apps/sandbox/tsconfig.json` extends, and `node_modules` with `typescript`, `@types/react`, `tailwindcss`, `esbuild` with its binary for the image's platform, and the QuickJS-ng WebAssembly package. No compiler toolchain is needed.
- Read-only root filesystem: the service keeps everything in memory. Set `TSX_DISABLE_CACHE=1` so tsx writes no transform cache, or mount a tmpfs at `/tmp`.
- No network egress and no secrets besides `SANDBOX_TOKEN`. Expose port 3300 to the API only.
- Run as a non-root user with all capabilities dropped.
- Memory: a render worker takes about 25 MB, plus at most `SANDBOX_RENDER_MEMORY_MB` + 32 MB of WebAssembly memory while it renders, and a script worker about 25 MB, plus at most 96 MB while its script runs; the compile worker's heap is capped at 512 MB. With the defaults the process idles at about 700 MB and takes at most about 1.5 GB; set the container limit to 1.75 GiB. `/readyz` suits the readiness probe and `/healthz` the liveness probe.
