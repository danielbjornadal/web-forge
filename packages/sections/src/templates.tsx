import type { ThemeTokens } from "@forge/schema";
import { SiteLayout } from "./layout";
import { BookingSection } from "./sections/booking";
import { CallToActionSection } from "./sections/call-to-action";
import { ContactSection } from "./sections/contact";
import { DownloadsSection } from "./sections/downloads";
import { FaqSection } from "./sections/faq";
import { FooterSection } from "./sections/footer";
import { GallerySection } from "./sections/gallery";
import { HeaderSection } from "./sections/header";
import { HeroSection } from "./sections/hero";
import { KeyFiguresSection } from "./sections/key-figures";
import { LogosSection } from "./sections/logos";
import { MapSection } from "./sections/map";
import { OpeningHoursSection } from "./sections/opening-hours";
import { PriceListSection } from "./sections/price-list";
import { ReviewsSection } from "./sections/reviews";
import { ServicesSection } from "./sections/services";
import { TeamSection } from "./sections/team";
import { TestimonialsSection } from "./sections/testimonials";
import { TextSection } from "./sections/text";
import { VideoSection } from "./sections/video";
import { classicStyle, modernStyle } from "./style";
import type { LayoutProps, Template, TemplateSummary } from "./types";

/** The built-in section components; templates share them and differ by their Layout's style. */
export const builtInSections: Template["sections"] = {
  header: HeaderSection,
  footer: FooterSection,
  hero: HeroSection,
  text: TextSection,
  services: ServicesSection,
  gallery: GallerySection,
  testimonials: TestimonialsSection,
  reviews: ReviewsSection,
  team: TeamSection,
  priceList: PriceListSection,
  openingHours: OpeningHoursSection,
  contact: ContactSection,
  booking: BookingSection,
  map: MapSection,
  video: VideoSection,
  callToAction: CallToActionSection,
  faq: FaqSection,
  logos: LogosSection,
  keyFigures: KeyFiguresSection,
  downloads: DownloadsSection,
};

function ClassicLayout(props: LayoutProps) {
  return <SiteLayout templateStyle={classicStyle} {...props} />;
}

function ModernLayout(props: LayoutProps) {
  return <SiteLayout templateStyle={modernStyle} {...props} />;
}

const classicTheme: ThemeTokens = {
  colours: {
    primary: "#7a3e1d",
    secondary: "#3f6b52",
    accent: "#d9a03f",
    background: "#fffaf3",
    surface: "#f5ebdd",
    text: "#2b211b",
    muted: "#6b5d53",
  },
  fonts: { heading: "Playfair Display", body: "Source Sans 3" },
  radius: "medium",
  spacing: "relaxed",
};

const modernTheme: ThemeTokens = {
  colours: {
    primary: "#1d4ed8",
    secondary: "#0f766e",
    accent: "#f59e0b",
    background: "#ffffff",
    surface: "#f1f5f9",
    text: "#0f172a",
    muted: "#475569",
  },
  fonts: { heading: "DM Sans", body: "Inter" },
  radius: "small",
  spacing: "normal",
};

export const classicTemplate: Template = {
  id: "classic",
  name: "Classic",
  description:
    "Warm and welcoming: serif headings, centred text, soft cards and generous spacing. Suits bakeries, cafés, restaurants, craftspeople and family businesses.",
  Layout: ClassicLayout,
  sections: builtInSections,
  defaultTheme: classicTheme,
};

export const modernTemplate: Template = {
  id: "modern",
  name: "Modern",
  description:
    "Clean and confident: sans-serif type, left-aligned text, asymmetric splits, bold colour blocks and a sticky header. Suits trades, clinics, salons, studios and consultancies.",
  Layout: ModernLayout,
  sections: builtInSections,
  defaultTheme: modernTheme,
};

/** Every template by id. */
export const templates: Record<string, Template> = {
  [classicTemplate.id]: classicTemplate,
  [modernTemplate.id]: modernTemplate,
};

/** Id, name and description of each template, for listing them to agents and owners. */
export const templateSummaries: TemplateSummary[] = Object.values(templates).map(
  ({ id, name, description }) => ({ id, name, description }),
);

/** The template with the id, or the classic template when there is none. */
export function templateById(id: string | undefined): Template {
  return (
    (id !== undefined && Object.hasOwn(templates, id) ? templates[id] : undefined) ??
    classicTemplate
  );
}
