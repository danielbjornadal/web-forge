import { type Fields, f, fieldsSchema, type InferFields, type InferFieldsInput } from "./fields";

export type SectionVariant = { id: string; label: string; description: string };

export type SectionTypeDefinition = {
  label: string;
  /** One line agents read over MCP to choose a section. */
  description: string;
  /** The first variant is the default when a section names none. */
  variants: readonly [SectionVariant, ...SectionVariant[]];
  fields: Fields;
};

function defineSectionType<const D extends SectionTypeDefinition>(definition: D): D {
  return definition;
}

const heading = f.text({ label: "Heading", maxLength: 120 });
const intro = f.text({ label: "Introduction", multiline: true, maxLength: 600 });
const action = (label: string, help?: string) => f.link({ label, help });

/** Whether a form shows an input, and whether visitors must fill it in. */
const formInput = <const D extends "required" | "optional" | "hidden">(
  label: string,
  fallback: D,
) =>
  f.select({
    label,
    options: [
      { value: "required", label: "Required" },
      { value: "optional", label: "Optional" },
      { value: "hidden", label: "Hidden" },
    ],
    default: fallback,
  });

/** The most reviews a reviews section shows. */
export const MAX_REVIEWS = 20;

export const sectionTypes = {
  header: defineSectionType({
    label: "Header",
    description:
      "Site header shown on every page: logo or site name, main navigation and an optional call-to-action button.",
    variants: [
      { id: "simple", label: "Simple", description: "Logo left, navigation right." },
      { id: "centered", label: "Centered", description: "Logo centred above the navigation." },
    ],
    fields: {
      logo: f.image({ label: "Logo" }),
      siteTitle: f.text({
        label: "Site title",
        maxLength: 80,
        help: "Shown when there is no logo. Falls back to the site name.",
      }),
      navigation: f.list({
        label: "Navigation",
        of: f.link({ label: "Menu item" }),
        maxItems: 8,
        default: [],
      }),
      action: action("Button", "Highlighted link at the end of the navigation, such as Book now."),
    },
  }),

  footer: defineSectionType({
    label: "Footer",
    description:
      "Site footer shown on every page: business details, social links, link columns and a closing note.",
    variants: [
      { id: "simple", label: "Simple", description: "One centred block." },
      {
        id: "columns",
        label: "Columns",
        description: "Business details and link columns side by side.",
      },
    ],
    fields: {
      columns: f.list({
        label: "Link columns",
        maxItems: 4,
        default: [],
        of: f.group({
          label: "Column",
          fields: {
            heading: f.text({ label: "Heading", maxLength: 60 }),
            links: f.list({
              label: "Links",
              of: f.link({ label: "Link" }),
              maxItems: 10,
              default: [],
            }),
          },
        }),
      }),
      note: f.text({
        label: "Closing note",
        maxLength: 200,
        help: "For example © 2026 Business name.",
      }),
      showBusinessDetails: f.boolean({
        label: "Show business details",
        help: "Address, phone and e-mail from the site's business details.",
        default: true,
      }),
      showSocialLinks: f.boolean({ label: "Show social links", default: true }),
    },
  }),

  hero: defineSectionType({
    label: "Hero",
    description:
      "Large opening section at the top of a page with a headline, a short pitch, an image and up to two buttons.",
    variants: [
      { id: "centered", label: "Centered", description: "Centred text, image below or none." },
      { id: "split", label: "Split", description: "Text on one side, image on the other." },
      {
        id: "image-background",
        label: "Image background",
        description: "Text over a full-width background image.",
      },
    ],
    fields: {
      eyebrow: f.text({ label: "Eyebrow", maxLength: 60, help: "Short line above the heading." }),
      heading: f.text({ label: "Heading", required: true, maxLength: 120 }),
      subheading: f.text({ label: "Subheading", multiline: true, maxLength: 400 }),
      image: f.image({ label: "Image" }),
      primaryAction: action("Primary button"),
      secondaryAction: action("Secondary button"),
    },
  }),

  text: defineSectionType({
    label: "Text",
    description:
      "Formatted body text with an optional heading and image, for introductions, stories and policies.",
    variants: [
      { id: "standard", label: "Standard", description: "A single readable column." },
      {
        id: "image-left",
        label: "Image left",
        description: "Image on the left, text on the right.",
      },
      {
        id: "image-right",
        label: "Image right",
        description: "Text on the left, image on the right.",
      },
    ],
    fields: {
      heading,
      body: f.richText({ label: "Text", required: true }),
      image: f.image({ label: "Image" }),
    },
  }),

  services: defineSectionType({
    label: "Services",
    description:
      "What the business offers: a list of services or products, each with a title, description, image and price.",
    variants: [
      { id: "cards", label: "Cards", description: "A grid of cards." },
      { id: "list", label: "List", description: "Rows with the image beside the text." },
    ],
    fields: {
      heading,
      intro,
      items: f.list({
        label: "Services",
        minItems: 1,
        maxItems: 24,
        required: true,
        of: f.group({
          label: "Service",
          fields: {
            title: f.text({ label: "Title", required: true, maxLength: 80 }),
            description: f.text({ label: "Description", multiline: true, maxLength: 600 }),
            image: f.image({ label: "Image" }),
            price: f.text({
              label: "Price",
              maxLength: 40,
              help: "Free text, such as fra kr 450.",
            }),
            link: f.link({ label: "Link" }),
          },
        }),
      }),
    },
  }),

  gallery: defineSectionType({
    label: "Gallery",
    description: "A set of photos with optional captions, opened large in a lightbox.",
    variants: [
      { id: "grid", label: "Grid", description: "Even grid of square crops." },
      {
        id: "masonry",
        label: "Masonry",
        description: "Columns that keep each photo's proportions.",
      },
      { id: "carousel", label: "Carousel", description: "One photo at a time with arrows." },
    ],
    fields: {
      heading,
      intro,
      images: f.list({
        label: "Photos",
        minItems: 1,
        maxItems: 60,
        required: true,
        of: f.group({
          label: "Photo",
          fields: {
            image: f.image({ label: "Image", required: true }),
            caption: f.text({ label: "Caption", maxLength: 200 }),
          },
        }),
      }),
    },
  }),

  testimonials: defineSectionType({
    label: "Testimonials",
    description: "Quotes from happy customers with their name, role and an optional star rating.",
    variants: [
      { id: "cards", label: "Cards", description: "Quotes side by side." },
      { id: "carousel", label: "Carousel", description: "One quote at a time." },
    ],
    fields: {
      heading,
      items: f.list({
        label: "Testimonials",
        minItems: 1,
        maxItems: 20,
        required: true,
        of: f.group({
          label: "Testimonial",
          fields: {
            quote: f.text({ label: "Quote", required: true, multiline: true, maxLength: 800 }),
            author: f.text({ label: "Name", required: true, maxLength: 80 }),
            role: f.text({ label: "Role or place", maxLength: 80 }),
            rating: f.number({ label: "Rating", min: 1, max: 5, integer: true }),
            image: f.image({ label: "Photo" }),
          },
        }),
      }),
    },
  }),

  reviews: defineSectionType({
    label: "Customer reviews",
    description:
      "The newest comments and star ratings customers gave after a booking on the site, once the business has published them; it follows them without a publish and is left out while there are none. For quotes from elsewhere use testimonials.",
    variants: [
      { id: "cards", label: "Cards", description: "Reviews side by side." },
      { id: "carousel", label: "Carousel", description: "One review at a time." },
    ],
    fields: {
      heading,
      intro,
      count: f.number({
        label: "Reviews shown",
        min: 1,
        max: MAX_REVIEWS,
        integer: true,
        default: 6,
      }),
    },
  }),

  team: defineSectionType({
    label: "Team",
    description:
      "The people behind the business, each with name, role, a short bio, contact details, and an optional photo and link, such as a personal booking page.",
    variants: [
      { id: "grid", label: "Grid", description: "Portrait cards in a grid." },
      { id: "list", label: "List", description: "Rows with the photo beside the bio." },
    ],
    fields: {
      heading,
      intro,
      members: f.list({
        label: "People",
        minItems: 1,
        maxItems: 40,
        required: true,
        of: f.group({
          label: "Person",
          fields: {
            name: f.text({ label: "Name", required: true, maxLength: 80 }),
            role: f.text({ label: "Role", maxLength: 80 }),
            bio: f.text({ label: "Bio", multiline: true, maxLength: 600 }),
            image: f.image({ label: "Photo" }),
            email: f.text({ label: "E-mail", maxLength: 120, translate: false }),
            phone: f.text({ label: "Phone", maxLength: 40, translate: false }),
            link: f.link({ label: "Link", help: "Such as the person's own booking page." }),
          },
        }),
      }),
    },
  }),

  priceList: defineSectionType({
    label: "Price list",
    description:
      "Items grouped in categories, such as a menu, treatments or hourly rates; prices are free text and optional, as on a menu without prices.",
    variants: [
      { id: "columns", label: "Columns", description: "Categories in columns." },
      { id: "simple", label: "Simple", description: "One column, categories one after another." },
    ],
    fields: {
      heading,
      intro,
      categories: f.list({
        label: "Categories",
        minItems: 1,
        maxItems: 20,
        required: true,
        of: f.group({
          label: "Category",
          fields: {
            name: f.text({ label: "Name", maxLength: 80 }),
            items: f.list({
              label: "Items",
              minItems: 1,
              maxItems: 60,
              required: true,
              of: f.group({
                label: "Item",
                fields: {
                  name: f.text({ label: "Name", required: true, maxLength: 120 }),
                  description: f.text({ label: "Description", multiline: true, maxLength: 300 }),
                  price: f.text({ label: "Price", maxLength: 40 }),
                },
              }),
            }),
          },
        }),
      }),
      footnote: f.text({ label: "Footnote", multiline: true, maxLength: 300 }),
    },
  }),

  openingHours: defineSectionType({
    label: "Opening hours",
    description:
      "Opening hours by weekday plus upcoming exceptions; uses the site's business hours unless rows are given.",
    variants: [
      { id: "table", label: "Table", description: "One row per weekday." },
      {
        id: "compact",
        label: "Compact",
        description: "Days with equal hours grouped on one line.",
      },
    ],
    fields: {
      heading,
      rows: f.list({
        label: "Hours",
        help: "Leave empty to show the opening hours from the site's business details.",
        maxItems: 14,
        of: f.group({
          label: "Row",
          fields: {
            days: f.text({ label: "Days", required: true, maxLength: 60 }),
            hours: f.text({ label: "Hours", required: true, maxLength: 60 }),
          },
        }),
      }),
      showExceptions: f.boolean({
        label: "Show exceptions",
        help: "Holidays and other dates with special hours from the business details.",
        default: true,
      }),
      note: f.text({ label: "Note", multiline: true, maxLength: 300 }),
    },
  }),

  contact: defineSectionType({
    label: "Contact",
    description:
      "How to reach the business: address, phone and e-mail, falling back to the site's business details, and a contact form whose messages are kept in the site's inbox and, once the site is live, also e-mailed to the business.",
    variants: [
      { id: "split", label: "Split", description: "Contact details beside the text." },
      { id: "centered", label: "Centered", description: "Everything centred in one column." },
    ],
    fields: {
      heading,
      intro,
      address: f.text({
        label: "Address",
        multiline: true,
        maxLength: 300,
        translate: false,
        help: "Leave empty to use the address from the business details.",
      }),
      phone: f.text({
        label: "Phone",
        maxLength: 40,
        translate: false,
        help: "Leave empty to use the business phone.",
      }),
      email: f.text({
        label: "E-mail",
        maxLength: 120,
        translate: false,
        help: "Leave empty to use the business e-mail.",
      }),
      showOpeningHours: f.boolean({ label: "Show opening hours", default: false }),
      showForm: f.boolean({ label: "Show contact form", default: true }),
      formHeading: f.text({
        label: "Form heading",
        maxLength: 120,
        help: "Leave empty for Send us a message.",
      }),
      nameInput: formInput("Name field", "required"),
      emailInput: formInput("E-mail field", "required"),
      phoneInput: formInput("Phone field", "hidden"),
      messageInput: formInput("Message field", "required"),
      consentText: f.text({
        label: "Consent text",
        multiline: true,
        maxLength: 500,
        help: "When set, visitors tick a box with this text before sending, such as agreeing to the privacy policy.",
      }),
      privacyLink: f.link({
        label: "Privacy link",
        help: "Shown with the form, usually to the site's privacy page.",
      }),
      recipient: f.text({
        label: "Send messages to",
        maxLength: 254,
        translate: false,
        help: "An e-mail address. Leave empty to use the business e-mail.",
      }),
      successMessage: f.text({
        label: "Message after sending",
        multiline: true,
        maxLength: 300,
        help: "Leave empty for a standard thank-you.",
      }),
    },
  }),

  booking: defineSectionType({
    label: "Booking",
    description:
      "Lets visitors book or request an appointment or an arrival window for a visit. They get an e-mail with a link to see or cancel the booking. Set up services, employees and hours in the Studio's booking setup. While booking is off there or no service can be booked, the section shows its message for closed booking, or a standard text.",
    variants: [
      { id: "split", label: "Split", description: "The introduction beside the booking." },
      { id: "centered", label: "Centered", description: "Everything centred in one column." },
    ],
    fields: {
      heading,
      intro,
      phoneInput: formInput("Phone field", "required"),
      addressInput: formInput("Visit address field", "hidden"),
      commentInput: formInput("Comment field", "optional"),
      commentLabel: f.text({ label: "Comment field label", maxLength: 120 }),
      commentPrompt: f.text({ label: "Prompt above the comment box", maxLength: 300 }),
      consentText: f.text({
        label: "Consent text",
        multiline: true,
        maxLength: 500,
        help: "When set, visitors tick a box with this text before booking.",
      }),
      privacyLink: f.link({
        label: "Privacy link",
        help: "Shown with the booking, usually to the site's privacy page.",
      }),
      successMessage: f.text({
        label: "Message after booking",
        multiline: true,
        maxLength: 300,
        help: "Leave empty for a standard thank-you.",
      }),
      closedMessage: f.text({
        label: "Message when booking is closed",
        multiline: true,
        maxLength: 300,
        help: "Leave empty for a standard text.",
      }),
    },
  }),
  map: defineSectionType({
    label: "Map",
    description: "An embedded map pointing to an address, by default the site's business address.",
    variants: [
      { id: "contained", label: "Contained", description: "Map inside the page width." },
      { id: "full-width", label: "Full width", description: "Map across the whole window." },
    ],
    fields: {
      heading,
      address: f.text({
        label: "Address",
        maxLength: 300,
        translate: false,
        help: "Leave empty to use the address from the business details.",
      }),
      zoom: f.number({ label: "Zoom", min: 3, max: 20, integer: true, default: 15 }),
    },
  }),

  video: defineSectionType({
    label: "Video",
    description: "An embedded YouTube or Vimeo video with an optional heading and caption.",
    variants: [
      { id: "contained", label: "Contained", description: "Video inside the page width." },
      { id: "full-width", label: "Full width", description: "Video across the whole window." },
    ],
    fields: {
      heading,
      url: f.text({
        label: "Video address",
        translate: false,
        required: true,
        maxLength: 500,
        help: "A YouTube or Vimeo address.",
      }),
      caption: f.text({ label: "Caption", maxLength: 200 }),
    },
  }),

  callToAction: defineSectionType({
    label: "Call to action",
    description:
      "A short, prominent prompt with one or two buttons, such as Book a table or Ask for a quote.",
    variants: [
      { id: "banner", label: "Banner", description: "Full-width coloured band." },
      { id: "card", label: "Card", description: "A highlighted card inside the page width." },
    ],
    fields: {
      heading: f.text({ label: "Heading", required: true, maxLength: 120 }),
      text: f.text({ label: "Text", multiline: true, maxLength: 400 }),
      primaryAction: f.link({ label: "Primary button", required: true }),
      secondaryAction: action("Secondary button"),
    },
  }),

  faq: defineSectionType({
    label: "FAQ",
    description: "Frequently asked questions with formatted answers.",
    variants: [
      {
        id: "accordion",
        label: "Accordion",
        description: "Answers open when a question is clicked.",
      },
      { id: "list", label: "List", description: "All answers visible." },
    ],
    fields: {
      heading,
      intro,
      items: f.list({
        label: "Questions",
        minItems: 1,
        maxItems: 40,
        required: true,
        of: f.group({
          label: "Question",
          fields: {
            question: f.text({ label: "Question", required: true, maxLength: 200 }),
            answer: f.richText({ label: "Answer", required: true }),
          },
        }),
      }),
    },
  }),

  logos: defineSectionType({
    label: "Logos",
    description: "Logos of customers, partners, certifications or suppliers, optionally linked.",
    variants: [
      { id: "row", label: "Row", description: "A single row that wraps." },
      { id: "grid", label: "Grid", description: "An even grid." },
    ],
    fields: {
      heading,
      logos: f.list({
        label: "Logos",
        minItems: 1,
        maxItems: 40,
        required: true,
        of: f.group({
          label: "Logo",
          fields: {
            image: f.image({ label: "Image", required: true }),
            name: f.text({ label: "Name", required: true, maxLength: 80 }),
            link: f.link({ label: "Link" }),
          },
        }),
      }),
    },
  }),

  keyFigures: defineSectionType({
    label: "Key figures",
    description:
      "A few figures or facts read from the site's data sources, such as a count, a price or the next date, each with a label; they follow the source without a publish.",
    variants: [
      { id: "row", label: "Row", description: "Figures side by side in a band." },
      { id: "cards", label: "Cards", description: "Each figure on its own card." },
    ],
    fields: {
      heading,
      intro,
      items: f.list({
        label: "Figures",
        minItems: 1,
        maxItems: 12,
        required: true,
        of: f.group({
          label: "Figure",
          fields: {
            label: f.text({ label: "Label", required: true, maxLength: 80 }),
            value: f.dataRef({ label: "Value", required: true }),
            format: f.select({
              label: "Format",
              options: [
                { value: "number", label: "Number" },
                { value: "text", label: "Text" },
                { value: "date", label: "Date" },
                { value: "dateTime", label: "Date and time" },
                { value: "count", label: "Number of items" },
              ],
              default: "number",
            }),
            decimals: f.number({ label: "Decimals", min: 0, max: 6, integer: true }),
            divideBy: f.number({
              label: "Divide by",
              min: 0.000001,
              help: "Such as 60 to show seconds as minutes.",
            }),
            prefix: f.text({ label: "Before the value", maxLength: 20 }),
            suffix: f.text({
              label: "After the value",
              maxLength: 20,
              help: "Such as kr, min or %.",
            }),
            fallback: f.text({ label: "Text while there is no value", maxLength: 80 }),
          },
        }),
      }),
      showUpdated: f.boolean({ label: "Show when updated", default: true }),
    },
  }),

  downloads: defineSectionType({
    label: "Downloads",
    description: "Files visitors can download, such as menus, brochures, price lists or forms.",
    variants: [
      { id: "list", label: "List", description: "One file per row." },
      { id: "cards", label: "Cards", description: "Files as cards in a grid." },
    ],
    fields: {
      heading,
      intro,
      files: f.list({
        label: "Files",
        minItems: 1,
        maxItems: 40,
        required: true,
        of: f.group({
          label: "File",
          fields: {
            file: f.file({ label: "File", required: true }),
            title: f.text({ label: "Title", required: true, maxLength: 120 }),
            description: f.text({ label: "Description", maxLength: 300 }),
          },
        }),
      }),
    },
  }),
} satisfies Record<string, SectionTypeDefinition>;

export type SectionType = keyof typeof sectionTypes;

export const sectionTypeNames = Object.keys(sectionTypes) as SectionType[];

/** Props of each built-in section type: `SectionProps["hero"]`. */
export type SectionProps = {
  [K in SectionType]: InferFields<(typeof sectionTypes)[K]["fields"]>;
};

/** What a writer may send as props of each built-in section type: fields with a default may be omitted. */
export type SectionInput = {
  [K in SectionType]: InferFieldsInput<(typeof sectionTypes)[K]["fields"]>;
};

/** Variant ids of each built-in section type: `SectionVariantId<"hero">`. */
export type SectionVariantId<K extends SectionType> =
  (typeof sectionTypes)[K]["variants"][number]["id"];

export function isSectionType(type: string): type is SectionType {
  return Object.hasOwn(sectionTypes, type);
}

const propsSchemas = new Map<SectionType, ReturnType<typeof fieldsSchema>>();

/** The zod schema of a built-in section type's props, built once per type. */
export function sectionPropsSchema<K extends SectionType>(type: K) {
  let schema = propsSchemas.get(type);
  if (!schema) {
    schema = fieldsSchema(sectionTypes[type].fields);
    propsSchemas.set(type, schema);
  }
  return schema as ReturnType<typeof fieldsSchema<(typeof sectionTypes)[K]["fields"]>>;
}
