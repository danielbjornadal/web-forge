import {
  type FieldsDescriptor,
  type MediaVariant,
  mediaKinds,
  type OpeningHours,
  type PageDoc,
  type PlanExtras,
  type SiteDocument,
  type SiteSettings,
  type TranslatableText,
} from "@forge/schema";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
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
/**
 * `custom`: a hostname whose DNS is managed outside the forge, proven the site's by an
 * ownership TXT record; `external`: the sites domain or a name under it, whose DNS the
 * operator sets up outside the forge.
 */
export const domainKinds = ["preview", "custom", "external"] as const;
export const domainStatuses = ["pending", "active", "failed"] as const;
/** `new` until somebody opens the message, then `read` until the business has `answered` it. */
export const submissionStatuses = ["new", "read", "answered", "spam"] as const;
/** `pending` until the e-mail to the site is tried; `skipped` when the site has no address to send to. */
export const submissionMailStatuses = ["pending", "sent", "failed", "skipped"] as const;
/** `pending` until the e-mail is sent or given up, also while it is tried again. */
export const outgoingEmailStatuses = ["pending", "sent", "failed"] as const;
/** Whom an e-mail is for; `operator` is the platform admins. */
export const mailAudiences = ["customer", "employee", "business", "operator"] as const;
/** `automatic` bookings are confirmed at once; `manual` ones wait as `requested` for the business. */
export const bookingConfirmations = ["automatic", "manual"] as const;
/** `requested` and `confirmed` bookings hold their time; the others free it. */
export const bookingStatuses = [
  "requested",
  "confirmed",
  "declined",
  "cancelled",
  "completed",
  "no_show",
] as const;
export const bookingSources = ["website", "studio"] as const;
/**
 * `private` feedback has no comment or the customer keeps it off the website, so it is never
 * shown there; `pending` waits for staff, `published` is on the website and `hidden` was taken
 * off it.
 */
export const feedbackStatuses = ["private", "pending", "published", "hidden"] as const;

/** An operator of agents. Sites and API keys belong to a workspace. */
export const workspaces = pgTable("workspaces", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * A person who signs in, identified by the provider they sign in with (`google`, `oidc`, or
 * `dev` for the development login) and their subject there. Platform admins come from
 * configuration, not from this table.
 */
export const users = pgTable(
  "users",
  {
    id: id(),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    /** Unique regardless of case, so a member invited by address matches one user. */
    email: text("email").notNull(),
    name: text("name"),
    avatarUrl: text("avatar_url"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_provider_subject_unique").on(t.provider, t.subject),
    uniqueIndex("users_email_lower_unique").on(sql`lower(${t.email})`),
  ],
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
    /** Random token in the hostname of a site that is not live, `<slug>-<preview token>`. */
    previewToken: text("preview_token").notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /**
     * Since when the site is live: open to search engines on its own domain, sending its e-mail
     * and taking bookings. Null keeps it private. An archived site keeps the value.
     */
    liveAt: timestamp("live_at", { withTimezone: true }),
    /** The id of one of the deployment's plans; null for a site without one, which nothing restricts. */
    plan: text("plan"),
    /** What the site may use besides its plan. */
    planExtras: jsonb("plan_extras").$type<PlanExtras>().notNull().default({}),
    /** One of the site's own snapshots. */
    publishedSnapshotId: uuid("published_snapshot_id"),
    /** Incremented on every draft change; writers send the revision they read (optimistic locking). */
    draftRevision: integer("draft_revision").notNull().default(0),
    /** When the screenshot of the home page in storage, `sites/<id>/thumbnail.webp`, was taken. */
    thumbnailAt: timestamp("thumbnail_at", { withTimezone: true }),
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
    /** The size of the files of earlier rebuilds, kept because a snapshot shows them. */
    retainedBytes: bigint("retained_bytes", { mode: "number" }).notNull().default(0),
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

/** A translation of an original text, with the places (`TextUse.slot`) the text had when it was translated. */
export type StoredTranslation = {
  source: TranslatableText;
  value: TranslatableText;
  slots: string[];
};

/**
 * A site's translations into one of its languages, by original text, and its page paths in
 * that language by page id. The row stays when the language is removed from the site.
 */
export const siteTranslations = pgTable(
  "site_translations",
  {
    id: id(),
    siteId: siteId(),
    locale: text("locale").notNull(),
    texts: jsonb("texts").$type<StoredTranslation[]>().notNull().default([]),
    paths: jsonb("paths").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("site_translations_site_locale_unique").on(t.siteId, t.locale)],
);

export const domains = pgTable(
  "domains",
  {
    id: id(),
    siteId: siteId(),
    /** Lowercase, without a trailing dot. Several sites may wait for it; one has it active. */
    hostname: text("hostname").notNull(),
    kind: text("kind", { enum: domainKinds }).notNull(),
    status: text("status", { enum: domainStatuses }).notNull().default("pending"),
    verification: jsonb("verification").$type<Record<string, unknown>>(),
    isPrimary: boolean("is_primary").notNull().default(false),
    /** Since when an active domain does not bring visitors to its live site, and why; null while it does. */
    unreachableSince: timestamp("unreachable_since", { withTimezone: true }),
    unreachableReason: text("unreachable_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("domains_one_active_per_hostname")
      .on(t.hostname)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex("domains_site_hostname_key").on(t.siteId, t.hostname),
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

/** How a site takes bookings. A site without a row takes none. */
export const bookingSettings = pgTable("booking_settings", {
  siteId: uuid("site_id")
    .primaryKey()
    .references((): AnyPgColumn => sites.id, { onDelete: "cascade" }),
  /** Visitors can book on the site once it is live and this is on. */
  enabled: boolean("enabled").notNull().default(false),
  /** Minutes between the start times offered. */
  slotIntervalMinutes: integer("slot_interval_minutes").notNull().default(15),
  /** How long before its start a time can still be booked. */
  minNoticeMinutes: integer("min_notice_minutes").notNull().default(120),
  /** How many days ahead times are offered. */
  horizonDays: integer("horizon_days").notNull().default(60),
  /** Until how many hours before its start a customer may cancel with the link in their e-mail. */
  cancelNoticeHours: integer("cancel_notice_hours").notNull().default(24),
  /** Hours before its start a confirmed booking's reminder goes out; 0 sends none. */
  reminderHours: integer("reminder_hours").notNull().default(24),
  /** Since when customers are asked for feedback on bookings that end; null asks nobody. */
  feedbackSince: timestamp("feedback_since", { withTimezone: true }),
  /** Hours after its end a booking's feedback request goes out. */
  feedbackDelayHours: integer("feedback_delay_hours").notNull().default(24),
  /** Comments customers let the website show are published without waiting for staff. */
  feedbackAutoPublish: boolean("feedback_auto_publish").notNull().default(false),
  /** Where new bookings and cancellations are announced; null uses the business e-mail. */
  notifyEmail: text("notify_email"),
  /** When the business takes bookings, in Norwegian time; null uses the published opening hours. */
  hours: jsonb("hours").$type<OpeningHours>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Something a customer can book, such as a haircut of 30 minutes. */
export const bookingServices = pgTable(
  "booking_services",
  {
    id: id(),
    siteId: siteId(),
    name: text("name").notNull(),
    description: text("description"),
    durationMinutes: integer("duration_minutes").notNull(),
    /** Null for an appointment; otherwise the places per employee in one arrival window. */
    arrivalWindowCapacity: integer("arrival_window_capacity"),
    /** Time after the service during which the employee takes no other booking. */
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    /** Free text, as on a price list: `kr 450`, `fra kr 300`. */
    price: text("price"),
    confirmation: text("confirmation", { enum: bookingConfirmations })
      .notNull()
      .default("automatic"),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("booking_services_site_idx").on(t.siteId, t.position),
    check("booking_services_capacity", sql`${t.arrivalWindowCapacity} between 1 and 50`),
    oneOf("booking_services_confirmation_check", t.confirmation, bookingConfirmations),
  ],
);

/** A person customers book: with their own hours, or the business's, and the services they do. */
export const bookingEmployees = pgTable(
  "booking_employees",
  {
    id: id(),
    siteId: siteId(),
    name: text("name").notNull(),
    title: text("title"),
    /** Where the employee's bookings are announced; matched to a member's sign-in address. */
    email: text("email"),
    /** Null uses the site's booking hours. */
    hours: jsonb("hours").$type<OpeningHours>(),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("booking_employees_site_idx").on(t.siteId, t.position)],
);

export const bookingEmployeeServices = pgTable(
  "booking_employee_services",
  {
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => bookingEmployees.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => bookingServices.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.employeeId, t.serviceId] }),
    index("booking_employee_services_service_idx").on(t.serviceId),
  ],
);

/** Time off: of one employee, or of the whole business when `employee_id` is null. */
export const bookingBlocks = pgTable(
  "booking_blocks",
  {
    id: id(),
    siteId: siteId(),
    employeeId: uuid("employee_id").references(() => bookingEmployees.id, {
      onDelete: "cascade",
    }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    note: text("note"),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("booking_blocks_site_starts_idx").on(t.siteId, t.startsAt),
    check("booking_blocks_order", sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

/** A customer of the business: created from their first booking or by staff. */
export const customers = pgTable(
  "customers",
  {
    id: id(),
    siteId: siteId(),
    name: text("name").notNull(),
    /** Lowercase; bookings with the same address belong to the customer. */
    email: text("email"),
    phone: text("phone"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Free key/value details staff keep about the customer, such as `Plan Tier: Pluss`. */
    fields: jsonb("fields").$type<Record<string, string>>().notNull().default({}),
    /** The customer has asked not to be asked for feedback. */
    feedbackOptOut: boolean("feedback_opt_out").notNull().default(false),
    /** The day, in Norwegian time, staff mean to get back to the customer, and about what. */
    followUpOn: date("follow_up_on"),
    followUpNote: text("follow_up_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("customers_site_name_idx").on(t.siteId, t.name),
    uniqueIndex("customers_site_email_unique")
      .on(t.siteId, t.email)
      .where(sql`${t.email} is not null`),
    index("customers_site_follow_up_idx")
      .on(t.siteId, t.followUpOn)
      .where(sql`${t.followUpOn} is not null`),
    check(
      "customers_follow_up_note",
      sql`${t.followUpNote} is null or ${t.followUpOn} is not null`,
    ),
    check("customers_email_lowercase", sql`${t.email} = lower(${t.email})`),
    check("customers_fields_object", sql`jsonb_typeof(${t.fields}) = 'object'`),
  ],
);

/** What staff write down about a customer; only people of the business read it. */
export const customerNotes = pgTable(
  "customer_notes",
  {
    id: id(),
    siteId: siteId(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    /** `user:<id>`, `api_key:<id>` or `system:<name>`. */
    authorId: text("author_id").notNull(),
    authorName: text("author_name").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("customer_notes_customer_idx").on(t.customerId, t.createdAt)],
);

export const bookings = pgTable(
  "bookings",
  {
    id: id(),
    siteId: siteId(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id").references(() => bookingServices.id, { onDelete: "set null" }),
    employeeId: uuid("employee_id").references(() => bookingEmployees.id, {
      onDelete: "set null",
    }),
    /** The service's and employee's names when booked, kept when they change or go. */
    serviceName: text("service_name").notNull(),
    employeeName: text("employee_name").notNull(),
    arrivalWindow: boolean("arrival_window").notNull().default(false),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** The end and the service's buffer: until then the employee takes no other booking. */
    busyUntil: timestamp("busy_until", { withTimezone: true }).notNull(),
    status: text("status", { enum: bookingStatuses }).notNull(),
    source: text("source", { enum: bookingSources }).notNull(),
    /** Visit address for this booking only. */
    address: text("address"),
    /** What the customer wrote when booking. */
    comment: text("comment"),
    /** The name and phone a website visitor gave, where the customer's record has others. */
    givenName: text("given_name"),
    givenPhone: text("given_phone"),
    /** The consent text the visitor accepted when booking on the website. */
    consent: text("consent"),
    /** The page of the booking section a website booking was made on, where its link leads. */
    pagePath: text("page_path"),
    /** One visitor submission, including retries after a lost reply. */
    submissionId: uuid("submission_id"),
    /** HMAC of the visitor's address of a website booking, for the rate limits; cleared after a day. */
    ipHash: text("ip_hash"),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    /** Whether the customer is asked for feedback afterwards, on a site that asks. */
    askFeedback: boolean("ask_feedback").notNull().default(true),
    feedbackSentAt: timestamp("feedback_sent_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("bookings_site_starts_idx").on(t.siteId, t.startsAt),
    uniqueIndex("bookings_site_submission_unique")
      .on(t.siteId, t.submissionId)
      .where(sql`${t.submissionId} is not null`),
    index("bookings_employee_starts_idx").on(t.employeeId, t.startsAt),
    index("bookings_customer_idx").on(t.customerId, t.startsAt),
    /** Rate limits count a visitor's recent website bookings of a site. */
    index("bookings_site_ip_created_idx").on(t.siteId, t.ipHash, t.createdAt),
    /** Reminders look for confirmed bookings starting soon. */
    index("bookings_status_starts_idx").on(t.status, t.startsAt),
    /** Feedback requests look for bookings that ended lately. */
    index("bookings_unasked_ends_idx").on(t.endsAt).where(sql`${t.feedbackSentAt} is null`),
    oneOf("bookings_status_check", t.status, bookingStatuses),
    oneOf("bookings_source_check", t.source, bookingSources),
    check("bookings_order", sql`${t.startsAt} < ${t.endsAt} and ${t.endsAt} <= ${t.busyUntil}`),
  ],
);

/** What a customer thought of a booking, given once with the link in their e-mail. */
export const bookingFeedback = pgTable(
  "booking_feedback",
  {
    id: id(),
    siteId: siteId(),
    bookingId: uuid("booking_id")
      .notNull()
      .unique()
      .references(() => bookings.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    comment: text("comment"),
    /** The name the website shows, as the customer wrote it; null shows none. */
    displayName: text("display_name"),
    status: text("status", { enum: feedbackStatuses }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("booking_feedback_site_status_idx").on(t.siteId, t.status, t.createdAt),
    check("booking_feedback_rating_check", sql`${t.rating} between 1 and 5`),
    oneOf("booking_feedback_status_check", t.status, feedbackStatuses),
    check(
      "booking_feedback_comment_check",
      sql`${t.status} = 'private' or ${t.comment} is not null`,
    ),
  ],
);

/** An e-mail as the mailer sends it. */
type StoredMail = { to: string; replyTo?: string; subject: string; text: string; html: string };

/**
 * E-mail to send and what became of it. The message holds personal data, so it goes once the
 * e-mail is sent or given up; the row stays for a while to tell which.
 */
export const outgoingEmails = pgTable(
  "outgoing_emails",
  {
    id: id(),
    /** Null for e-mail to the operator. */
    siteId: uuid("site_id").references(() => sites.id, { onDelete: "cascade" }),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "cascade" }),
    submissionId: uuid("submission_id").references(() => formSubmissions.id, {
      onDelete: "cascade",
    }),
    audience: text("audience", { enum: mailAudiences }).notNull(),
    status: text("status", { enum: outgoingEmailStatuses }).notNull().default("pending"),
    message: jsonb("message").$type<StoredMail>(),
    attempts: integer("attempts").notNull().default(0),
    /** When it is tried next; while it is being sent, when it counts as lost. */
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    /** After this it is not sent any more. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** The code of the last failure, never an address or content. */
    lastError: text("last_error"),
    /** Keeps an e-mail from being queued twice. */
    dedupeKey: text("dedupe_key").unique(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("outgoing_emails_due_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    index("outgoing_emails_booking_idx").on(t.bookingId),
    index("outgoing_emails_submission_idx").on(t.submissionId),
    index("outgoing_emails_site_idx").on(t.siteId),
    index("outgoing_emails_created_idx").on(t.createdAt),
    oneOf("outgoing_emails_status_check", t.status, outgoingEmailStatuses),
    oneOf("outgoing_emails_audience_check", t.audience, mailAudiences),
    check(
      "outgoing_emails_message_check",
      sql`(${t.status} = 'pending') = (${t.message} is not null)`,
    ),
  ],
);

/**
 * When a job outside the API, such as a backup, last succeeded. The job writes its own row;
 * one that has not for longer than `max_age_minutes` needs attention.
 */
export const heartbeats = pgTable(
  "heartbeats",
  {
    name: text("name").primaryKey(),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull(),
    maxAgeMinutes: integer("max_age_minutes").notNull(),
  },
  (t) => [check("heartbeats_max_age_check", sql`${t.maxAgeMinutes} > 0`)],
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
export type SiteTranslationRow = typeof siteTranslations.$inferSelect;
export type Domain = typeof domains.$inferSelect;
export type FormSubmission = typeof formSubmissions.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type ClaimLink = typeof claimLinks.$inferSelect;
export type SiteInvite = typeof siteInvites.$inferSelect;
export type BookingSettingsRow = typeof bookingSettings.$inferSelect;
export type BookingService = typeof bookingServices.$inferSelect;
export type BookingEmployee = typeof bookingEmployees.$inferSelect;
export type BookingBlock = typeof bookingBlocks.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type CustomerNote = typeof customerNotes.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type BookingFeedback = typeof bookingFeedback.$inferSelect;
export type OutgoingEmail = typeof outgoingEmails.$inferSelect;
