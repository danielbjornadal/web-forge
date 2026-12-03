import { z } from "zod";
import { dataSourceDefSchema, dataValuesSchema, MAX_DATA_SOURCES } from "./data";
import { fieldsDescriptorSchema } from "./fields";
import { siteLocales } from "./locales";
import { richTextSchema } from "./rich-text";
import {
  type SectionInput,
  type SectionType,
  type SectionVariantId,
  sectionTypeNames,
} from "./sections";
import { themeTokensSchema } from "./theme";
import {
  externalHrefSchema,
  httpUrlSchema,
  idSchema,
  imageValueSchema,
  slugSchema,
} from "./values";

/** `/` for the home page; otherwise lowercase segments of letters, digits and hyphens, no trailing slash. */
export const pagePathSchema = z
  .string()
  .max(200)
  .regex(
    /^\/$|^(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+$/,
    "A path is / or starts with / and has lowercase segments of letters, digits and hyphens",
  );

export const sectionIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Letters, digits, - and _ (at most 64)");

/** `custom:<slug>`: a custom section type of the site. */
export const customSectionTypeSchema = z.templateLiteral(["custom:", slugSchema], {
  error: "Expected a built-in section type or custom:<slug>",
});

export type CustomSectionType = z.infer<typeof customSectionTypeSchema>;

/** A section on a page: a built-in type or `custom:<slug>`. Props are validated per type by `validateSiteDocument`. */
export const sectionSchema = z.strictObject({
  id: sectionIdSchema,
  type: z.union([
    z.enum(sectionTypeNames as [SectionType, ...SectionType[]]),
    customSectionTypeSchema,
  ]),
  variant: z.string().max(40).optional(),
  props: z.record(z.string(), z.unknown()),
});

export type Section = z.infer<typeof sectionSchema>;

/** A built-in section with typed props, for code that writes content (seed data, tests). */
export type BuiltInSection = {
  [K in SectionType]: {
    id: string;
    type: K;
    variant?: SectionVariantId<K>;
    props: SectionInput[K];
  };
}[SectionType];

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export const openingIntervalSchema = z
  .strictObject({
    opens: z.string().regex(timePattern, "Expected HH:MM"),
    closes: z.string().regex(timePattern, "Expected HH:MM"),
  })
  .refine((interval) => interval.opens < interval.closes, {
    message: "An interval closes after it opens",
    path: ["closes"],
  });

export const weekdays = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export type Weekday = (typeof weekdays)[number];

const intervals = z.array(openingIntervalSchema).max(4);

/**
 * Opening hours: per weekday, a list of intervals (empty or absent: closed),
 * and exceptions by ISO date that replace that day's hours (empty: closed).
 */
export const openingHoursSchema = z.strictObject({
  weekly: z.strictObject(
    Object.fromEntries(weekdays.map((day) => [day, intervals.optional()])) as Record<
      Weekday,
      z.ZodOptional<typeof intervals>
    >,
  ),
  exceptions: z
    .array(
      z.strictObject({
        date: z.iso.date(),
        intervals,
        note: z.string().max(120).optional(),
      }),
    )
    .max(100)
    .optional(),
});

export type OpeningHours = z.infer<typeof openingHoursSchema>;

export const socialNetworks = [
  "facebook",
  "instagram",
  "linkedin",
  "youtube",
  "tiktok",
  "x",
  "pinterest",
  "tripadvisor",
  "other",
] as const;

/** Business details. Contact, opening hours, map and footer sections fall back to them. */
export const businessDetailsSchema = z.strictObject({
  name: z.string().max(120).optional(),
  address: z
    .strictObject({
      street: z.string().min(1).max(120),
      postalCode: z.string().min(1).max(12),
      city: z.string().min(1).max(80),
      /** ISO 3166-1 alpha-2, such as NO. */
      country: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .optional(),
    })
    .optional(),
  phone: z.string().max(40).optional(),
  email: z.email().max(254).optional(),
  openingHours: openingHoursSchema.optional(),
  socialLinks: z
    .array(z.strictObject({ network: z.enum(socialNetworks), url: httpUrlSchema }))
    .max(12)
    .optional(),
});

export type BusinessDetails = z.infer<typeof businessDetailsSchema>;

/** A further language of the site, besides its main `locale`; `live` serves it on the published site. */
export const siteLanguageSchema = z.strictObject({
  locale: z.enum(siteLocales),
  live: z.boolean(),
});

export type SiteLanguage = z.infer<typeof siteLanguageSchema>;

export const redirectSchema = z.strictObject({
  /** A path of the old site; it may hold any characters a URL path does, but no query or fragment. */
  from: z
    .string()
    .max(500)
    .regex(/^\/[^\s?#]*$/, "Expected a path starting with /"),
  to: z.union([pagePathSchema, externalHrefSchema]),
  permanent: z.boolean().optional(),
});

export type Redirect = z.infer<typeof redirectSchema>;

/** Paths the renderer answers itself, compared without case. */
const platformFilePaths = new Set(["/robots.txt", "/sitemap.xml", "/favicon.ico"]);

/** Folders a site file may not be in: the renderer's own, and those certificate authorities read. */
const platformFileFolders = [
  "/_forge/",
  "/_media/",
  "/_preview/",
  "/.well-known/acme-challenge/",
  "/.well-known/pki-validation/",
];

/**
 * The address of a site file: segments of letters, digits, `.`, `_` and `-`, ending in a
 * name with an extension (`/ads.txt`, `/.well-known/security.txt`), so it is never a page
 * path. Never `.` or `..`, a path the renderer answers itself or a folder it reserves.
 */
export const siteFilePathSchema = z
  .string()
  .max(200)
  .regex(
    /^(?:\/[A-Za-z0-9._-]+)*\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.[A-Za-z0-9]{1,10}$/,
    "A path such as /file.txt or /folder/file.json: letters, digits, . _ - and an extension",
  )
  .refine((path) => path.split("/").every((segment) => segment !== "." && segment !== ".."), {
    message: "A path may not hold . or .. segments",
  })
  .refine(
    (path) => {
      const lower = path.toLowerCase();
      return (
        !platformFilePaths.has(lower) &&
        !platformFileFolders.some((folder) => lower.startsWith(folder))
      );
    },
    { message: "The site answers this path itself" },
  );

/** A media item served as it is at an address of the site. */
export const siteFileSchema = z.strictObject({ path: siteFilePathSchema, mediaId: idSchema });

export type SiteFile = z.infer<typeof siteFileSchema>;

export const MAX_SITE_FILES = 50;

export const siteSettingsSchema = z.strictObject({
  name: z.string().min(1).max(120),
  templateId: slugSchema,
  theme: themeTokensSchema,
  /** The main language: content is written in it, and its pages have no language prefix. */
  locale: z.enum(siteLocales),
  /** The site's other languages; each is served under its prefix, with translations in `site_translations`. */
  languages: z.array(siteLanguageSchema).max(siteLocales.length).optional(),
  business: businessDetailsSchema.optional(),
  /** The browser tab icon: a square image, ideally an SVG or a PNG of at least 180 pixels. */
  favicon: imageValueSchema.optional(),
  seo: z
    .strictObject({
      /** `%s` stands for the page title; without a template the renderer uses `%s | <site name>`. */
      titleTemplate: z.string().max(120).includes("%s").optional(),
      description: z.string().max(300).optional(),
      socialImage: imageValueSchema.optional(),
    })
    .optional(),
  redirects: z.array(redirectSchema).max(1000).optional(),
  /** Media items served at addresses of the site, such as `/.well-known/security.txt`. */
  files: z.array(siteFileSchema).max(MAX_SITE_FILES).optional(),
  header: sectionSchema.extend({ type: z.literal("header") }).optional(),
  footer: sectionSchema.extend({ type: z.literal("footer") }).optional(),
});

export type SiteSettings = z.infer<typeof siteSettingsSchema>;

export const pageSchema = z.strictObject({
  id: idSchema,
  path: pagePathSchema,
  title: z.string().min(1).max(120),
  description: z.string().max(300).optional(),
  noindex: z.boolean().optional(),
  sections: z.array(sectionSchema).max(100),
});

export type Page = z.infer<typeof pageSchema>;

/** What the `pages.doc` column holds: the page without the columns of its own. */
export const pageDocSchema = pageSchema.pick({ description: true, noindex: true, sections: true });

export type PageDoc = z.infer<typeof pageDocSchema>;

export const collectionSchema = z.strictObject({
  id: idSchema,
  slug: slugSchema,
  name: z.string().min(1).max(80),
  fields: fieldsDescriptorSchema,
});

export type Collection = z.infer<typeof collectionSchema>;

/** An item of a collection; items keep the order of the document's `items` array. */
export const collectionItemSchema = z.strictObject({
  id: idSchema,
  collectionId: idSchema,
  data: z.record(z.string(), z.unknown()),
});

export type CollectionItem = z.infer<typeof collectionItemSchema>;

export const mediaKinds = ["image", "document", "video", "audio"] as const;

export type MediaKind = (typeof mediaKinds)[number];

export const mediaVariantFormats = ["avif", "webp", "jpeg", "png"] as const;

export type MediaVariantFormat = (typeof mediaVariantFormats)[number];

/**
 * Object keys in the media bucket: `sites/<siteId>/media/<mediaId>/<file>`, or
 * `sites/<siteId>/media/<mediaId>/<build>/<file>` for files a rebuild wrote, where
 * `<build>` is a UUID.
 */
const storageKeySchema = z
  .string()
  .max(300)
  .regex(
    /^sites\/[A-Za-z0-9-]+\/media\/[A-Za-z0-9-]+\/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/)?[a-z0-9.]+$/,
  );

/** A resized copy of an image, made when the image is stored. */
export const mediaVariantSchema = z.strictObject({
  format: z.enum(mediaVariantFormats),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  byteSize: z.number().int().nonnegative(),
  storageKey: storageKeySchema,
});

export type MediaVariant = z.infer<typeof mediaVariantSchema>;

/**
 * A media item the document refers to. `storageKey` and `variants` tell the
 * renderer which objects to deliver; a document built by hand may leave them out.
 */
export const mediaRefSchema = z.looseObject({
  id: idSchema,
  kind: z.enum(mediaKinds),
  mime: z.string().min(1).max(120),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  alt: z.string().max(300).optional(),
  filename: z.string().max(255).optional(),
  byteSize: z.number().int().nonnegative().optional(),
  storageKey: storageKeySchema.optional(),
  variants: z.array(mediaVariantSchema).max(20).optional(),
});

export type MediaRef = z.infer<typeof mediaRefSchema>;

/** A site's custom section type, by slug: `custom:<slug>` sections are validated against its fields. */
export const customSectionDefSchema = z.strictObject({
  slug: slugSchema,
  name: z.string().min(1).max(80),
  fields: fieldsDescriptorSchema,
  /** The data sources the section reads with `useData`, by slug; its sections re-render as they change. */
  dataSources: z.array(slugSchema).max(MAX_DATA_SOURCES).optional(),
  /** The utilities the section's markup uses, built by the sandbox: one `@layer utilities` block. */
  css: z
    .string()
    .max(64 * 1024)
    .optional(),
});

export type CustomSectionDef = z.infer<typeof customSectionDefSchema>;

export const MAX_RENDERED_SECTION_LENGTH = 512 * 1024;
export const MAX_RENDERED_TOTAL_LENGTH = 32 * 1024 * 1024;

/**
 * The final HTML of every `custom:<slug>` section, by section id, as the sandbox
 * rendered and sanitized it. Only the API writes it; the renderer outputs it as it is.
 */
export const renderedSectionsSchema = z
  .record(sectionIdSchema, z.string().max(MAX_RENDERED_SECTION_LENGTH))
  .refine(
    (rendered) =>
      Object.values(rendered).reduce((sum, html) => sum + html.length, 0) <=
      MAX_RENDERED_TOTAL_LENGTH,
    { message: `The rendered sections exceed ${MAX_RENDERED_TOTAL_LENGTH} characters in total` },
  );

/** A text people entered: plain text, or a rich text document. */
export const translatableTextSchema = z.union([z.string().max(100_000), richTextSchema]);

/**
 * The site in one of its further languages. Each translation belongs to the original text it
 * translates, wherever that text is used; a text without one shows in the main language.
 */
export const translationSchema = z.strictObject({
  texts: z
    .array(z.strictObject({ source: translatableTextSchema, value: translatableTextSchema }))
    .max(20_000),
  /** The page addresses in this language by page id, without the language prefix; the home page keeps `/`. */
  paths: z.record(idSchema, pagePathSchema).optional(),
  /** The HTML of the custom sections whose HTML differs in this language, by section id. Only the API writes it. */
  rendered: renderedSectionsSchema.optional(),
});

export type Translation = z.infer<typeof translationSchema>;

/** Everything needed to render a site: what a snapshot stores and the renderer reads. */
export const siteDocumentSchema = z.strictObject({
  site: siteSettingsSchema,
  pages: z.array(pageSchema).max(500),
  collections: z.array(collectionSchema).max(50),
  items: z.array(collectionItemSchema).max(10_000),
  media: z.array(mediaRefSchema).max(10_000),
  customSections: z.array(customSectionDefSchema).max(100),
  rendered: renderedSectionsSchema.optional(),
  /** The site's data sources; left out when it has none. */
  dataSources: z.array(dataSourceDefSchema).max(MAX_DATA_SOURCES).optional(),
  /** The value of each data source by slug, as the API fetched it. Only the API writes it. */
  data: dataValuesSchema.optional(),
  /** The translations of the site's further languages, by locale. */
  translations: z.partialRecord(z.enum(siteLocales), translationSchema).optional(),
});

export type SiteDocument = z.infer<typeof siteDocumentSchema>;
