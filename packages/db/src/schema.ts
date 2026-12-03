import {
  type FieldsDescriptor,
  type MediaVariant,
  mediaKinds,
  type PageDoc,
  type SiteDocument,
  type SiteSettings,
} from "@forge/schema";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const siteId = () =>
  uuid("site_id")
    .notNull()
    .references((): AnyPgColumn => sites.id, { onDelete: "cascade" });

const quoted = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

/** A check constraint limiting a text column to fixed values. */
const oneOf = (
  name: string,
  column: AnyPgColumn,
  values: readonly string[],
): ReturnType<typeof check> => check(name, sql`${column} in (${quoted(values)})`);

/** A check constraint limiting a text array column to a non-empty set of fixed values. */
const someOf = (
  name: string,
  column: AnyPgColumn,
  values: readonly string[],
): ReturnType<typeof check> =>
  check(name, sql`cardinality(${column}) > 0 and ${column} <@ array[${quoted(values)}]::text[]`);

export const siteStatuses = ["draft", "claimed", "archived"] as const;
/**
 * What a member does on a site; a member holds one or more. An owner may do everything, an
 * editor builds the website, and staff handle bookings and customers.
 */
export const memberRoles = ["owner", "editor", "staff"] as const;
export const actorKinds = ["user", "api_key", "system"] as const;
export const customSectionStatuses = ["pending", "ready", "failed"] as const;
export const domainKinds = ["preview", "custom"] as const;
export const domainStatuses = ["pending", "active", "failed"] as const;
export const submissionStatuses = ["new", "read", "spam"] as const;
/** `pending` until the e-mail to the site is tried; `skipped` when the site has no address to send to. */
export const submissionMailStatuses = ["pending", "sent", "failed", "skipped"] as const;

/** An operator of agents. Sites and API keys belong to a workspace. */
export const workspaces = pgTable("workspaces", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * A person signed in with Google, identified by `google_sub`. Platform admins come from
 * configuration, not from this table.
 */
export const users = pgTable(
  "users",
  {
    id: id(),
    googleSub: text("google_sub").notNull().unique(),
    /** Unique regardless of case, so a member invited by address matches one user. */
    email: text("email").notNull(),
    name: text("name"),
    avatarUrl: text("avatar_url"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_lower_unique").on(sql`lower(${t.email})`)],
);

export const sites = pgTable(
  "sites",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    settings: jsonb("settings").$type<SiteSettings>().notNull(),
    status: text("status", { enum: siteStatuses }).notNull().default("draft"),
    /** Random token in the hostname of an unclaimed site, `<slug>-<preview token>`. */
    previewToken: text("preview_token").notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /** One of the site's own snapshots. */
    publishedSnapshotId: uuid("published_snapshot_id"),
    /** Incremented on every draft change; writers send the revision they read (optimistic locking). */
    draftRevision: integer("draft_revision").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /** Target of foreign keys that keep a site-scoped row in the site's workspace. */
    unique("sites_workspace_id_unique").on(t.workspaceId, t.id),
    /**
     * The migration sets only published_snapshot_id to null (`ON DELETE SET NULL
     * (published_snapshot_id)`); Drizzle cannot express the column list.
     */
    foreignKey({
      name: "sites_published_snapshot_fk",
      columns: [t.id, t.publishedSnapshotId],
      foreignColumns: [snapshots.siteId, snapshots.id],
    }).onDelete("set null"),
    oneOf("sites_status_check", t.status, siteStatuses),
  ],
);

export const siteMembers = pgTable(
  "site_members",
  {
    siteId: siteId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** In the order of `memberRoles`, each once. */
    roles: text("roles", { enum: memberRoles }).array().notNull(),
    /** Read only by API versions that predate `roles`, during their rollout; nothing sets it. */
    role: text("role"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.userId] }),
    index("site_members_user_idx").on(t.userId),
    someOf("site_members_roles_check", t.roles, memberRoles),
  ],
);

export const pages = pgTable(
  "pages",
  {
    id: id(),
    siteId: siteId(),
    path: text("path").notNull(),
    title: text("title").notNull(),
    doc: jsonb("doc").$type<PageDoc>().notNull(),
    position: integer("position").notNull().default(0),
    revision: integer("revision").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("pages_site_path_unique").on(t.siteId, t.path),
    index("pages_site_position_idx").on(t.siteId, t.position),
  ],
);

export const collections = pgTable(
  "collections",
  {
    id: id(),
    siteId: siteId(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    fields: jsonb("fields").$type<FieldsDescriptor>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("collections_site_slug_unique").on(t.siteId, t.slug)],
);

export const collectionItems = pgTable(
  "collection_items",
  {
    id: id(),
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("collection_items_collection_position_idx").on(t.collectionId, t.position)],
);

export const media = pgTable(
  "media",
  {
    id: id(),
    siteId: siteId(),
    kind: text("kind", { enum: mediaKinds }).notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    mime: text("mime").notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    width: integer("width"),
    height: integer("height"),
    alt: text("alt"),
    originalFilename: text("original_filename"),
    sourceUrl: text("source_url"),
    /** Resized copies of an image, in the shape site documents carry them. */
    variants: jsonb("variants").$type<MediaVariant[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("media_site_sha256_unique").on(t.siteId, t.sha256),
    oneOf("media_kind_check", t.kind, mediaKinds),
  ],
);

/** An immutable published version of a site; a trigger refuses updates. */
export const snapshots = pgTable(
  "snapshots",
  {
    id: id(),
    siteId: siteId(),
    number: integer("number").notNull(),
    document: jsonb("document").$type<SiteDocument>().notNull(),
    /** The compiled bundles of the custom section types that read data sources, by slug, for re-rendering them as the data changes. */
    bundles: jsonb("bundles").$type<Record<string, string>>(),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("snapshots_site_number_unique").on(t.siteId, t.number),
    /** Target of the foreign key that keeps a site's published snapshot its own. */
    unique("snapshots_site_id_unique").on(t.siteId, t.id),
  ],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Set for read keys limited to one site of the key's workspace. */
    siteId: uuid("site_id"),
    name: text("name").notNull(),
    /** The start of the key, shown to people to tell keys apart. */
    prefix: text("prefix").notNull().unique(),
    /** Hex SHA-256 of the secret. */
    hash: text("hash").notNull().unique(),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("api_keys_workspace_idx").on(t.workspaceId),
    index("api_keys_site_idx").on(t.siteId),
    foreignKey({
      name: "api_keys_site_fk",
      columns: [t.workspaceId, t.siteId],
      foreignColumns: [sites.workspaceId, sites.id],
    }).onDelete("cascade"),
  ],
);

/** Who did what. Site and workspace ids carry no foreign key, so entries outlive what they describe. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    actorKind: text("actor_kind", { enum: actorKinds }).notNull(),
    actorId: text("actor_id"),
    workspaceId: uuid("workspace_id"),
    siteId: uuid("site_id"),
    action: text("action").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_log_site_created_idx").on(t.siteId, t.createdAt),
    index("audit_log_workspace_created_idx").on(t.workspaceId, t.createdAt),
    oneOf("audit_log_actor_kind_check", t.actorKind, actorKinds),
  ],
);

export const customSections = pgTable(
  "custom_sections",
  {
    id: id(),
    siteId: siteId(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    fields: jsonb("fields").$type<FieldsDescriptor>().notNull(),
    source: text("source").notNull(),
    compiled: text("compiled"),
    css: text("css"),
    /** Slugs of the data sources the section reads with `useData`. */
    dataSources: text("data_sources").array().notNull().default(sql`'{}'::text[]`),
    status: text("status", { enum: customSectionStatuses }).notNull().default("pending"),
    revision: integer("revision").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("custom_sections_site_slug_unique").on(t.siteId, t.slug),
    oneOf("custom_sections_status_check", t.status, customSectionStatuses),
  ],
);

/** A public JSON address a site's sections show values of, read again every `refresh_seconds`. */
export const dataSources = pgTable(
  "data_sources",
  {
    id: id(),
    siteId: siteId(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    refreshSeconds: integer("refresh_seconds").notNull(),
    revision: integer("revision").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("data_sources_site_slug_unique").on(t.siteId, t.slug),
    check("data_sources_refresh_check", sql`${t.refreshSeconds} between 60 and 86400`),
  ],
);

export const domains = pgTable(
  "domains",
  {
    id: id(),
    siteId: siteId(),
    /** Lowercase, without a trailing dot. */
    hostname: text("hostname").notNull().unique(),
    kind: text("kind", { enum: domainKinds }).notNull(),
    status: text("status", { enum: domainStatuses }).notNull().default("pending"),
    cloudflareId: text("cloudflare_id"),
    verification: jsonb("verification").$type<Record<string, unknown>>(),
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("domains_site_idx").on(t.siteId),
    uniqueIndex("domains_one_primary_per_site").on(t.siteId).where(sql`${t.isPrimary}`),
    oneOf("domains_kind_check", t.kind, domainKinds),
    oneOf("domains_status_check", t.status, domainStatuses),
    check("domains_hostname_lowercase", sql`${t.hostname} = lower(${t.hostname})`),
  ],
);

export const formSubmissions = pgTable(
  "form_submissions",
  {
    id: id(),
    siteId: siteId(),
    pagePath: text("page_path").notNull(),
    sectionId: text("section_id").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    ipHash: text("ip_hash"),
    userAgent: text("user_agent"),
    status: text("status", { enum: submissionStatuses }).notNull().default("new"),
    mailStatus: text("mail_status", { enum: submissionMailStatuses }).notNull().default("pending"),
    /** Why the e-mail failed or was skipped: an error code, never an address or content. */
    mailError: text("mail_error"),
    createdAt: createdAt(),
  },
  (t) => [
    index("form_submissions_site_created_idx").on(t.siteId, t.createdAt),
    /** Rate limits count a visitor's recent submissions to a site. */
    index("form_submissions_site_ip_created_idx").on(t.siteId, t.ipHash, t.createdAt),
    /** Retention deletes by age across sites. */
    index("form_submissions_created_idx").on(t.createdAt),
    oneOf("form_submissions_status_check", t.status, submissionStatuses),
    oneOf("form_submissions_mail_status_check", t.mailStatus, submissionMailStatuses),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    /** Hex SHA-256 of the session cookie value. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)],
);

export const claimLinks = pgTable(
  "claim_links",
  {
    id: id(),
    siteId: siteId(),
    /** Hex SHA-256 of the token in the link. */
    tokenHash: text("token_hash").notNull().unique(),
    email: text("email"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("claim_links_site_idx").on(t.siteId)],
);

/** An invitation to become a member of a site, accepted by the person signed in with `email`. */
export const siteInvites = pgTable(
  "site_invites",
  {
    id: id(),
    siteId: siteId(),
    /** Lowercase. */
    email: text("email").notNull(),
    /** The roles accepting gives, in the order of `memberRoles`, each once. */
    roles: text("roles", { enum: memberRoles }).array().notNull(),
    /** Read only by API versions that predate `roles`, during their rollout; nothing sets it. */
    role: text("role"),
    /** Hex SHA-256 of the token in the link. */
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("site_invites_site_idx").on(t.siteId),
    /** One open invitation per address and site. */
    uniqueIndex("site_invites_open_unique")
      .on(t.siteId, t.email)
      .where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
    someOf("site_invites_roles_check", t.roles, memberRoles),
    check("site_invites_email_lowercase", sql`${t.email} = lower(${t.email})`),
  ],
);

export type Workspace = typeof workspaces.$inferSelect;
export type User = typeof users.$inferSelect;
export type Site = typeof sites.$inferSelect;
export type SiteMember = typeof siteMembers.$inferSelect;
export type PageRow = typeof pages.$inferSelect;
export type CollectionRow = typeof collections.$inferSelect;
export type CollectionItemRow = typeof collectionItems.$inferSelect;
export type Media = typeof media.$inferSelect;
export type Snapshot = typeof snapshots.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type AuditEntry = typeof auditLog.$inferSelect;
export type CustomSection = typeof customSections.$inferSelect;
export type DataSource = typeof dataSources.$inferSelect;
export type Domain = typeof domains.$inferSelect;
export type FormSubmission = typeof formSubmissions.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type ClaimLink = typeof claimLinks.$inferSelect;
export type SiteInvite = typeof siteInvites.$inferSelect;
