import { z } from "zod";

/** Ids of rows (pages, media, collections) are UUIDs in the database; the contract only needs opaque strings. */
export const idSchema = z.string().min(1).max(64);

export const slugSchema = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Lowercase letters, digits and single hyphens");

export const httpUrlSchema = z.url({ protocol: /^https?$/, hostname: z.regexes.domain }).max(2000);
const mailtoSchema = z
  .string()
  .max(320)
  .regex(/^mailto:[^\s@<>"]+@[^\s@<>"]+$/, "Expected mailto:name@example.com");
const telSchema = z
  .string()
  .max(40)
  .regex(/^tel:\+?[0-9][0-9 ()-]{1,30}$/, "Expected tel: followed by a phone number");

/** An address outside the site: http(s), `mailto:` or `tel:`. Other schemes (`javascript:`, `data:`) are refused. */
export const externalHrefSchema = z.union([httpUrlSchema, mailtoSchema, telSchema]);

const pageTarget = { type: z.literal("page"), pageId: idSchema };
const urlTarget = { type: z.literal("url"), href: externalHrefSchema };

export type LinkTarget = { type: "page"; pageId: string } | { type: "url"; href: string };

/** Value of a `link` field: a page of the same site by id, or an external address. */
export type LinkValue = LinkTarget & { label: string; newTab?: boolean };

const linkExtras = { label: z.string().min(1).max(120), newTab: z.boolean().optional() };

export const linkValueSchema: z.ZodType<LinkValue> = z.discriminatedUnion("type", [
  z.strictObject({ ...pageTarget, ...linkExtras }),
  z.strictObject({ ...urlTarget, ...linkExtras }),
]);

/** Attributes of a link inside rich text: the same targets as a link field, without a label. */
export type RichTextLinkAttrs = LinkTarget & { newTab?: boolean };

export const richTextLinkAttrsSchema: z.ZodType<RichTextLinkAttrs> = z.discriminatedUnion("type", [
  z.strictObject({ ...pageTarget, newTab: z.boolean().optional() }),
  z.strictObject({ ...urlTarget, newTab: z.boolean().optional() }),
]);

/** Value of an `image` field: a media item of the site and its alternative text. */
export type ImageValue = { mediaId: string; alt?: string };

export const imageValueSchema: z.ZodType<ImageValue> = z.strictObject({
  mediaId: idSchema,
  alt: z.string().max(300).optional(),
});

/** Value of a `file` field: a media item of the site. */
export type FileValue = { mediaId: string };

export const fileValueSchema: z.ZodType<FileValue> = z.strictObject({ mediaId: idSchema });

export const colourSchema = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Expected a hex colour such as #1a2b3c");
