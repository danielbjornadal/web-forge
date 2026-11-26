import { useMessages } from "./messages";
import { type TemplateStyle, TemplateStyleProvider } from "./style";
import type { LayoutProps } from "./types";

/**
 * The page shell of the built-in templates: a skip link, the header, `<main>`
 * and the footer. It gives the sections inside it the template's style.
 */
export function SiteLayout({
  templateStyle,
  header,
  footer,
  banner,
  children,
}: LayoutProps & { templateStyle: TemplateStyle }) {
  const messages = useMessages();
  return (
    <TemplateStyleProvider value={templateStyle}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-theme focus:bg-background focus:px-4 focus:py-3 focus:font-semibold focus:text-text focus:shadow-lg"
      >
        {messages.skipToContent}
      </a>
      {banner}
      {header}
      <main id="main" tabIndex={-1} className="focus:outline-none">
        {children}
      </main>
      {footer}
    </TemplateStyleProvider>
  );
}
