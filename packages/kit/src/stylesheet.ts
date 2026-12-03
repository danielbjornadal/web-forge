/**
 * The Tailwind entry of every site, compiled by the renderer with the candidates
 * found in the kit, the sections and custom sections. The theme maps utilities
 * to the site's theme variables (`themeToCss` in @forge/schema), which the
 * renderer inlines per site:
 *
 * - `bg-primary`, `text-text`, `border-muted` …: `--color-<token>`
 * - `font-heading`, `font-body`: `--font-heading`, `--font-body`
 * - `rounded-theme`: `--radius`, for buttons, badges and single-line inputs
 * - `rounded-box`: `--radius` capped at 1.5rem, for photos, maps, videos, cards,
 *   panels and multi-line fields, which a round theme would otherwise turn into ovals
 * - `py-section`, `gap-gutter`, `p-gutter` …: `--space-section`, `--space-gap`
 * - `rich-text`: spacing and styles of rich text (`RichText` sets it)
 *
 * The values in `@theme` are fallbacks; the site's inline variables override them.
 * `@import "tailwindcss"` resolves from the directory the compiler is given as base.
 */
export const siteStylesheet = `@import "tailwindcss";

@theme {
  --color-*: initial;
  --color-white: #ffffff;
  --color-black: #000000;
  --color-primary: #1f4e79;
  --color-secondary: #2e7d6b;
  --color-accent: #e0a526;
  --color-background: #ffffff;
  --color-surface: #f4f5f7;
  --color-text: #1b1f24;
  --color-muted: #5f6b7a;
  --font-heading: ui-serif, Georgia, serif;
  --font-body: ui-sans-serif, system-ui, sans-serif;
}

@theme inline {
  --radius-theme: var(--radius, 0.5rem);
  --radius-box: min(var(--radius, 0.5rem), 1.5rem);
  --spacing-section: var(--space-section, 5rem);
  --spacing-gutter: var(--space-gap, 1.5rem);
}

@layer base {
  html {
    background-color: var(--color-background);
    color: var(--color-text);
    font-family: var(--font-body);
    line-height: 1.6;
    overflow-wrap: break-word;
    scroll-behavior: smooth;
    -webkit-font-smoothing: antialiased;
  }

  h1,
  h2,
  h3,
  h4 {
    font-family: var(--font-heading);
    line-height: 1.2;
  }

  a {
    text-underline-offset: 0.2em;
  }

  :focus-visible {
    outline: 3px solid currentColor;
    outline-offset: 3px;
  }

  [id] {
    scroll-margin-top: 5rem;
  }

  @media (prefers-reduced-motion: reduce) {
    html {
      scroll-behavior: auto;
    }

    *,
    ::before,
    ::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
}

/* Body text of a rich text field. */
@utility rich-text {
  max-width: 70ch;

  & > * + * {
    margin-top: 1em;
  }

  & h2 {
    font-size: 1.75rem;
    margin-top: 1.5em;
  }

  & h3 {
    font-size: 1.375rem;
    margin-top: 1.4em;
  }

  & h4 {
    font-size: 1.125rem;
    margin-top: 1.3em;
  }

  & ul {
    list-style: disc;
    padding-left: 1.5em;
  }

  & ol {
    list-style: decimal;
    padding-left: 1.5em;
  }

  & li + li {
    margin-top: 0.35em;
  }

  & a {
    color: var(--color-primary);
    text-decoration: underline;
  }

  & strong {
    font-weight: 700;
  }
}
`;
