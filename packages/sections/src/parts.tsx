import { field, Heading, Icon, type IconName, useRenderContext } from "@forge/kit";
import type { BusinessDetails } from "@forge/schema";
import { createContext, type ReactNode, use } from "react";
import { useMessages } from "./messages";
import { cx, useTemplateStyle } from "./style";

/** Key of a list item. Pages render once on the server and lists never reorder, so the position is stable. */
export const itemKey = (index: number, label: string) => `${index}-${label}`;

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
