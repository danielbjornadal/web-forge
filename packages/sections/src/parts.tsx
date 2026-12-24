import { field, Heading, Icon, type IconName, Image, useRenderContext } from "@forge/kit";
import type { BusinessDetails, ImageValue } from "@forge/schema";
import { createContext, type ReactNode, use } from "react";
import { useMessages } from "./messages";
import { cx, useTemplateStyle } from "./style";

/** Key of a list item. Pages render once on the server and lists never reorder, so the position is stable. */
export const itemKey = (index: number, label: string) => `${index}-${label}`;

/**
 * A menu of the site's languages, each linking to the page in it: a disclosure showing the
 * current language's name. Nothing for a site in one language.
 */
export function LanguageMenu({ className }: { className?: string }) {
  const { languages } = useRenderContext();
  const messages = useMessages();
  if (!languages || languages.length < 2) return null;
  const current = languages.find((language) => language.current);
  return (
    <details className={cx("group relative shrink-0", className)} data-menu>
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-theme px-3 font-medium hover:bg-text/5 [&::-webkit-details-marker]:hidden">
        <span className="sr-only">{messages.language}: </span>
        <span lang={current?.locale}>{current?.name}</span>
        <Icon name="chevron-down" className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <nav
        aria-label={messages.language}
        className="absolute right-0 z-50 mt-2 min-w-44 rounded-theme border border-text/10 bg-background py-2 shadow-lg"
      >
        <ul>
          {languages.map((language) => (
            <li key={language.locale}>
              <a
                href={language.href}
                hrefLang={language.locale}
                lang={language.locale}
                aria-current={language.current ? "page" : undefined}
                className="flex min-h-11 items-center px-4 no-underline hover:bg-text/5 aria-[current=page]:font-semibold aria-[current=page]:text-primary"
              >
                {language.name}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}

/** Links to the page in the site's other languages, for the footer. Nothing for a site in one language. */
export function LanguageLinks({ className }: { className?: string }) {
  const { languages } = useRenderContext();
  const messages = useMessages();
  if (!languages || languages.length < 2) return null;
  return (
    <nav aria-label={messages.language} className={className}>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {languages.map((language) => (
          <li key={language.locale}>
            <a
              href={language.href}
              hrefLang={language.locale}
              lang={language.locale}
              aria-current={language.current ? "page" : undefined}
              className="inline-flex min-h-8 items-center underline-offset-4 hover:underline aria-[current=page]:font-semibold"
            >
              {language.name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The id of a section's heading, for `aria-labelledby`. */
export const headingId = (sectionId: string) => `${sectionId}-heading`;

/** The id of the section whose heading is the page's `<h1>`, on a page without a hero. */
export const MainHeadingContext = createContext<string | undefined>(undefined);

/** The level of a section's heading: 1 for the section carrying the page's main heading, else 2. */
export function useSectionHeadingLevel(sectionId: string): 1 | 2 {
  return use(MainHeadingContext) === sectionId ? 1 : 2;
}

/** Eyebrow, heading and introduction at the top of a section, aligned by the template. */
export function SectionIntro({
  sectionId,
  heading,
  intro,
  eyebrow,
  align,
  className,
}: {
  sectionId: string;
  heading?: string;
  intro?: string;
  eyebrow?: string;
  /** Overrides the template's alignment. */
  align?: "center" | "start";
  className?: string;
}) {
  const style = useTemplateStyle();
  const level = useSectionHeadingLevel(sectionId);
  if (!heading && !intro && !eyebrow) return null;
  return (
    <div
      className={cx(
        "mb-10",
        (align ?? style.align) === "center" ? "mx-auto max-w-2xl text-center" : "max-w-3xl",
        className,
      )}
    >
      {eyebrow && (
        <p className={style.eyebrow} {...field("eyebrow")}>
          {eyebrow}
        </p>
      )}
      {heading && (
        <Heading
          level={level}
          id={headingId(sectionId)}
          className={style.heading}
          {...field("heading")}
        >
          {heading}
        </Heading>
      )}
      {intro && (
        <p className={cx(style.intro, "whitespace-pre-line")} {...field("intro")}>
          {intro}
        </p>
      )}
    </div>
  );
}

/**
 * A row of items that scrolls sideways with snap points. The site script shows
 * the previous and next buttons; without it the row scrolls by itself.
 */
export function Carousel({ children }: { children: ReactNode }) {
  const messages = useMessages();
  const style = useTemplateStyle();
  const button = cx("inline-flex size-11 items-center justify-center rounded-full", style.band);
  return (
    <div data-carousel className="relative">
      <ul
        data-carousel-track
        className="flex snap-x snap-mandatory gap-gutter overflow-x-auto scroll-smooth pb-4 motion-reduce:scroll-auto"
      >
        {children}
      </ul>
      <div className="mt-4 flex justify-center gap-3" data-carousel-controls hidden>
        <button type="button" data-carousel-prev aria-label={messages.previous} className={button}>
          <Icon name="chevron-left" className="size-5" />
        </button>
        <button type="button" data-carousel-next aria-label={messages.next} className={button}>
          <Icon name="chevron-right" className="size-5" />
        </button>
      </div>
    </div>
  );
}

/** Shown in preview only, where a section cannot render from its content. */
export function PreviewNotice({ children }: { children: ReactNode }) {
  const { mode } = useRenderContext();
  if (mode !== "preview") return null;
  return (
    <p className="mx-auto my-6 max-w-3xl rounded-box border-2 border-dashed border-muted p-4 text-center text-muted">
      {children}
    </p>
  );
}

export function Stars({ rating }: { rating: number }) {
  const messages = useMessages();
  const stars = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <p className="flex gap-0.5 text-accent" role="img" aria-label={messages.rating(stars)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Icon key={n} name="star" filled={n <= stars} className="size-5" />
      ))}
    </p>
  );
}

/** What a customer said, as an item of a list or a carousel: their stars, words and name. */
export function QuoteCard({
  quote,
  rating,
  author,
  detail,
  image,
  carousel,
  mark,
}: {
  quote: string;
  rating?: number | undefined;
  author: string;
  /** What stands under the name, such as the customer's role. */
  detail?: string | undefined;
  image?: ImageValue | undefined;
  carousel: boolean;
  /** Marks the card as a field of its section, from `field()`. */
  mark?: Record<string, string>;
}) {
  const style = useTemplateStyle();
  return (
    <li
      className={cx(
        style.card,
        "flex flex-col",
        carousel && "w-full shrink-0 snap-center sm:w-[80%] lg:w-[60%]",
      )}
      data-carousel-item={carousel ? "" : undefined}
      {...mark}
    >
      <figure className="flex h-full flex-col">
        <Icon name="quote" className="size-8 text-accent" />
        {rating !== undefined && (
          <div className="mt-3">
            <Stars rating={rating} />
          </div>
        )}
        <blockquote className={cx("mt-4 flex-1 text-lg", carousel && "sm:text-xl")}>
          <p className="whitespace-pre-line break-words">{quote}</p>
        </blockquote>
        <figcaption className="mt-6 flex items-center gap-3">
          {image && (
            <Image
              image={image}
              alt=""
              sizes="3rem"
              className="size-12 rounded-full object-cover"
            />
          )}
          <span>
            <span className="block font-semibold">{author}</span>
            {detail && <span className="block text-sm text-muted">{detail}</span>}
          </span>
        </figcaption>
      </figure>
    </li>
  );
}

const socialIcons: Partial<Record<string, IconName>> = {
  facebook: "facebook",
  instagram: "instagram",
  linkedin: "linkedin",
  youtube: "youtube",
  tiktok: "tiktok",
  x: "x",
};

const socialNames: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  tiktok: "TikTok",
  x: "X",
  pinterest: "Pinterest",
  tripadvisor: "Tripadvisor",
};

/** The site's social links as icon buttons. */
export function SocialLinks({
  links,
  className,
}: {
  links: NonNullable<BusinessDetails["socialLinks"]>;
  className?: string;
}) {
  const messages = useMessages();
  if (links.length === 0) return null;
  return (
    <ul className={cx("flex flex-wrap gap-2", className)}>
      {links.map((link) => {
        const name = socialNames[link.network] ?? new URL(link.url).hostname;
        const icon = socialIcons[link.network];
        return (
          <li key={link.url}>
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={messages.socialLink(name)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-theme border border-current/25 px-2 hover:bg-current/10"
            >
              {icon ? <Icon name={icon} className="size-5" /> : <span>{name}</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** The postal address in lines: street, then postcode and city. */
export function addressLines(address: BusinessDetails["address"]): string[] {
  if (!address) return [];
  return [address.street, `${address.postalCode} ${address.city}`];
}

/** `tel:` address of a phone number as people write it. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** Address, phone and e-mail with icons; empty values are left out. */
export function ContactDetails({
  address,
  phone,
  email,
  className,
  fields = false,
}: {
  address: string[];
  phone?: string;
  email?: string;
  className?: string;
  /** Mark the values as the section's `address`, `phone` and `email` fields. */
  fields?: boolean;
}) {
  const messages = useMessages();
  const mark = (name: string) => (fields ? field(name) : {});
  return (
    <ul className={cx("space-y-3", className)}>
      {address.length > 0 && (
        <li className="flex gap-3">
          <Icon name="map-pin" className="mt-1 size-5 shrink-0 opacity-80" />
          <span>
            <span className="sr-only">{messages.address}: </span>
            <address className="not-italic whitespace-pre-line" {...mark("address")}>
              {address.join("\n")}
            </address>
          </span>
        </li>
      )}
      {phone && (
        <li className="flex gap-3">
          <Icon name="phone" className="mt-1 size-5 shrink-0 opacity-80" />
          <span>
            <span className="sr-only">{messages.phone}: </span>
            <a href={telHref(phone)} className="underline" {...mark("phone")}>
              {phone}
            </a>
          </span>
        </li>
      )}
      {email && (
        <li className="flex gap-3">
          <Icon name="mail" className="mt-1 size-5 shrink-0 opacity-80" />
          <span>
            <span className="sr-only">{messages.email}: </span>
            <a href={`mailto:${email}`} className="break-all underline" {...mark("email")}>
              {email}
            </a>
          </span>
        </li>
      )}
    </ul>
  );
}
