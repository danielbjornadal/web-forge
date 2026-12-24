import type {
  DataValue,
  MediaRef,
  MediaVariant,
  Reviews,
  SiteLocale,
  SiteSettings,
  ThemeTokens,
} from "@forge/schema";
import { createContext, use } from "react";

/** A media item of the document, with the address of each of its files. */
export type ResolvedMedia = MediaRef & {
  /** The address of a variant (`w800.avif`), or of the original file when no variant is given. */
  url(variant?: Pick<MediaVariant, "width" | "format">): string;
};

/**
 * Everything a section needs from outside its props. The renderer provides it;
 * sections read it with `useRenderContext()`.
 */
export type RenderContextValue = {
  locale: SiteLocale;
  /** `preview` marks fields and sections for the Studio's click-to-jump. */
  mode: "published" | "preview";
  /** The address of a page of the site, by id; undefined when the document has no such page. */
  resolvePage(pageId: string): string | undefined;
  /** The address of a path of the site, such as `/` for the home page. */
  resolvePath(path: string): string;
  resolveMedia(mediaId: string): ResolvedMedia | undefined;
  /** Where the contact form of a section posts to. */
  formAction(sectionId: string): string;
  /** What contact forms need besides their address; absent where forms are not sent. */
  form?: {
    /** The signed time stamp a section's form carries in `_ts`. */
    token(sectionId: string): string;
    /** The outcome of the visitor's last post without script, from `?sent=` in the page's address. */
    result?: "sent" | "error";
    /** The Cloudflare Turnstile site key; set, forms show the Turnstile widget. */
    turnstileSiteKey?: string;
  };
  /** Where a booking section's script asks for free times and books; absent where it cannot ask. */
  booking?: { action(sectionId: string): string };
  /** The comments of customers the site shows; absent where none are loaded. */
  reviews?: Reviews;
  /** The path of the page being rendered, for marking the current menu item. */
  currentPath: string;
  /** Today in the site's time zone, as an ISO date (`2026-11-26`). */
  today: string;
  /** When the page was rendered, in milliseconds since the epoch. */
  renderedAt: number;
  site: SiteSettings;
  theme: ThemeTokens;
  /** The values of the site's data sources by slug; a custom section gets those it reads. */
  data?: Readonly<Record<string, DataValue>>;
  /**
   * The page in each language of a site in more than one, main language first: the
   * language's own name and the page's address in it. Absent for a site in one language.
   */
  languages?: readonly { locale: SiteLocale; name: string; href: string; current: boolean }[];
};

/** The React context holding the render context. */
export const RenderContext = createContext<RenderContextValue | null>(null);

/** The render context of the page being rendered; throws outside a `RenderContext` provider. */
export function useRenderContext(): RenderContextValue {
  const context = use(RenderContext);
  if (!context) throw new Error("Rendered outside a RenderContext provider");
  return context;
}
