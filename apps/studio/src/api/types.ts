import type {
  DataPath,
  FieldsDescriptor,
  Issue,
  MediaKind,
  MediaVariant,
  Section,
  SiteDocument,
  SiteSettings,
} from "@forge/schema";

export type SiteRole = "owner" | "editor" | "staff";
export type SiteStatus = "draft" | "claimed" | "archived";

/** What a principal may do with a site; `GET /v1/sites/:siteId` answers the ones allowed. */
export type SiteAction =
  | "read"
  | "write"
  | "media"
  | "publish"
  | "manage_members"
  | "inbox"
  | "bookings"
  | "bookings_setup";

export type Me = {
  user: { id: string; email: string; name: string; avatarUrl: string | null };
  isPlatformAdmin: boolean;
  sites: { id: string; name: string; slug: string; roles: SiteRole[]; status: SiteStatus }[];
};

export type SiteView = {
  id: string;
  workspaceId: string;
  slug: string;
  name: string;
  status: SiteStatus;
  templateId: string;
  settings: SiteSettings;
  draftRevision: number;
  publishedSnapshotId: string | null;
  /** The first label of the site's hostname under the sites domain: the slug once claimed, `<slug>-<preview token>` before. */
  hostLabel: string;
  claimedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A site as `GET /v1/sites/:siteId` answers it: with what the signed-in person may do. */
export type SiteDetails = SiteView & { actions: SiteAction[] };

export type PageView = {
  id: string;
  path: string;
  title: string;
  description?: string;
  noindex?: boolean;
  position: number;
  revision: number;
  sections: Section[];
  updatedAt: string;
};

export type PageSummary = Omit<PageView, "sections"> & {
  sections: { id: string; type: string; variant?: string }[];
};

export type DraftResult = {
  siteId: string;
  draftRevision: number;
  document: SiteDocument;
  issues: Issue[];
  valid: boolean;
};

export type MediaView = {
  id: string;
  kind: MediaKind;
  mime: string;
  width: number | null;
  height: number | null;
  alt: string | null;
  filename: string | null;
  byteSize: number;
  sha256: string;
  sourceUrl: string | null;
  storageKey: string;
  variants: MediaVariant[];
  createdAt: string;
  updatedAt: string;
};

export type MediaUsage =
  | { in: "settings"; path: (string | number)[] }
  | { in: "page"; pageId: string; pagePath: string; path: (string | number)[] }
  | { in: "item"; collectionId: string; itemId: string; path: (string | number)[] }
  | { in: "published_snapshot"; snapshotId: string; path: (string | number)[] };

export type CollectionView = {
  id: string;
  slug: string;
  name: string;
  fields: FieldsDescriptor;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ItemView = {
  id: string;
  collectionId: string;
  data: Record<string, unknown>;
  position: number;
  updatedAt: string;
};

export type SnapshotSummary = {
  id: string;
  number: number;
  createdBy: string;
  createdAt: string;
  isPublished: boolean;
};

export type PreviewLink = { token: string; url: string; expiresAt: string };

export type Member = {
  userId: string;
  email: string;
  name: string;
  roles: SiteRole[];
  isYou: boolean;
};
export type Invite = { id: string; email: string; roles: SiteRole[]; expiresAt: string };

export type Claim = {
  site: { id: string; name: string };
  expiresAt: string;
  emailRequired: boolean;
  emailMatches: boolean;
};

export type InviteDetails = {
  site: { id: string; name: string };
  roles: SiteRole[];
  expiresAt: string;
  emailMatches: boolean;
};

export type NewSection = { type: string; variant?: string; props: Record<string, unknown> };

export type DomainStatus = "pending" | "active" | "failed";

/** A DNS record the customer creates at their DNS provider for a domain. */
export type DomainRecord = {
  type: "CNAME" | "TXT";
  name: string;
  value: string;
  purpose: "routing" | "ownership" | "certificate";
};

/** One of a site's own hostnames. */
export type DomainView = {
  id: string;
  hostname: string;
  kind: "preview" | "custom";
  status: DomainStatus;
  isPrimary: boolean;
  records: DomainRecord[];
  ownershipVerified: boolean;
  createdAt: string;
  checkedAt?: string;
  failureReason?: string;
  errors?: string[];
};

/** Why a data source could not be read; `reason` is machine-readable (`not_json`, `timeout` …). */
export type DataSourceError = { code: string; reason: string; message: string };

/** A public JSON address whose values the site shows. */
export type DataSourceView = {
  id: string;
  slug: string;
  name: string;
  url: string;
  refreshSeconds: number;
  revision: number;
  /** When the value in force was fetched; null while it has none. */
  fetchedAt: string | null;
  /** Why the last fetch failed; null after a good one. */
  error: DataSourceError | null;
  createdAt: string;
  updatedAt: string;
};

export type DataSourceDetail = DataSourceView & {
  value: unknown;
  /** The values a dataRef field can point to. */
  fields: DataPath[];
  usages: {
    sections: { pageId: string; pagePath: string; sectionId: string }[];
    customSections: string[];
  };
};

export type SubmissionStatus = "new" | "read" | "spam";

/** A message sent with a site's contact form. */
export type Submission = {
  id: string;
  createdAt: string;
  pagePath: string;
  sectionId: string;
  status: SubmissionStatus;
  data: Partial<Record<"name" | "email" | "phone" | "message" | "consent", string>>;
  /** Whether the e-mail about it reached the site's address. */
  mailStatus: "pending" | "sent" | "failed" | "skipped";
  /** Why a `skipped` message was not e-mailed. */
  mailSkippedReason?: "site_unclaimed" | "no_recipient";
};
