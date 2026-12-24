# Sections

`@forge/sections` holds a React component for every built-in section type of `@forge/schema` and the templates that arrange them. The renderer renders a page with `SitePage`, inside a `RenderContext` from `@forge/kit`.

## Section types

Each type in `sectionTypes` of `@forge/schema` has a component in `src/sections/`. It receives `{ id, variant, props }`: the section's id, its variant (the type's first variant when the section names none) and its props, parsed with the field defaults filled in. Components render semantic markup, fall back to the site's business details where a field is empty, and mark fields with `field()` for the Studio.

`SitePage` parses every section's props before rendering it. A section whose props do not validate renders a notice in preview and nothing when published. A custom section renders what the `customSection` prop returns for it (the renderer's marker for its HTML), or that notice when it returns null. A reviews section shows the render context's `reviews`, and without any a notice in preview and nothing when published; its heading is then never the `<h1>`.

**Headings.** A page has one `<h1>`. On a page with a hero that renders, it is the hero's heading; otherwise `SitePage` makes the heading of the first built-in section that shows one the `<h1>`, and the other section headings are `<h2>`. A component that renders its own section heading takes the level from `useSectionHeadingLevel(id)` in `src/parts.tsx`; `SectionIntro` does so itself.

## Templates

A template is a `Layout` (skip link, header, `<main>`, footer), a component for every section type, and a default theme for new sites. The `Template` type requires a component for every type, so the compiler refuses a template that would lose content when a site switches to it.

The built-in templates share the section components and differ by their `TemplateStyle` (`src/style.ts`): the class names of headings, cards, coloured blocks, the header and the footer, and whether text is centred. A template's Layout provides its style to the sections inside it; components read it with `useTemplateStyle()`.

`templates` holds every template by id, `templateById(id)` falls back to the classic template, and `templateSummaries` lists id, name and description for agents and the Studio.

## Adding a variant

1. Add the variant to the type's `variants` in `packages/schema/src/sections.ts`.
2. Handle the variant id in the type's component in `src/sections/`. TypeScript knows the ids, so a misspelt id fails to compile.
3. Run `npx vitest run --project sections`: the template test renders every variant of every type in every template.

## Adding a template

1. Add the template's `TemplateStyle` to `src/style.ts`.
2. In `src/templates.tsx`, add a Layout that passes the style to `SiteLayout`, and a `Template` with its id, name, description, `sections` (usually `builtInSections`, with own components where the template differs) and default theme.
3. Add it to `templates`. The template test then renders it with every section type.

## Interface text

Text the sections show themselves (the skip link, "Opening hours", form labels) comes from `src/messages/` in the locale of the render context: one module per language of `localeInfo` in `@forge/schema`, each a complete `Messages` of `src/messages/types.ts`, listed in `src/messages/index.ts`. On a page in a further language of the site, that is the language of the page, and the props are already translated.

## Languages

On a site in more than one language, the render context's `languages` lists the page in each of them. The header shows them as a language menu (`LanguageMenu` in `src/parts.tsx`) and the footer as links (`LanguageLinks`); a site in one language shows neither.

## Tests

`npx vitest run --project sections`.
