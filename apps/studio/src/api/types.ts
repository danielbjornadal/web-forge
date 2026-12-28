import type {
  DataPath,
  FieldsDescriptor,
  Issue,
  MediaKind,
  MediaVariant,
  OpeningHours,
  PlanExtras,
  PlanLimit,
  PlanLimits,
  PlanModule,
  Section,
  SiteDocument,
  SiteLanguage,
  SiteLocale,
  SiteSettings,
  TextEntry,
  TranslatableText,
} from "@forge/schema";

type ByLocale<T> = Partial<Record<SiteLocale, T>>;

/** A text of the draft with its translation into each further language. */
export type TranslationText = TextEntry & {
  translations: ByLocale<TranslatableText>;
  /** The translation of the text that was in its place before it was edited, for a text without one. */
  suggestions: ByLocale<TranslatableText>;
};

/** What `GET /translations` answers. */
export type TranslationsView = {
  siteId: string;
  draftRevision: number;
  locale: SiteLocale;
  languages: (SiteLanguage & { translated: number; total: number })[];
  texts: TranslationText[];
  pages: { id: string; path: string; title: string; paths: ByLocale<string> }[];
};

/** What `PATCH /translations` takes: translations by text key and page addresses; `null` removes one. */
export type TranslationChanges = {
  texts: { key: string; locale: SiteLocale; value: TranslatableText | null }[];
  paths: { pageId: string; locale: SiteLocale; path: string | null }[];
};

export type SiteRole = "owner" | "editor" | "staff";
/** Something wrong with a site that whoever runs the sites should look at. */
export type AttentionItem =
  | { kind: "hidden"; site: { id: string; name: string }; hostname: string }
  | {
      kind: "unreachable";
      site: { id: string; name: string };
      hostname: string;
      /** `no_answer`, `other_site` or `http_<status>`. */
      reason: string;
      since: string;
    }
  | {
      kind: "mail";
      /** Null for e-mail to the platform admins. */
      site: { id: string; name: string } | null;
      failed: number;
      retrying: number;
      since: string;
    }
  | { kind: "requests"; site: { id: string; name: string }; waiting: number; since: string }
  /** A job outside the API, such as a backup, that has not succeeded for too long. */
  | { kind: "job"; site: null; name: string; since: string };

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

/** A way to sign in, from `GET /auth/providers`. */
export type AuthProvider = { id: string; name: string };

export type Me = {
  user: { id: string; email: string; name: string; avatarUrl: string | null };
  isPlatformAdmin: boolean;
  /** A site's address on the sites domain, with `{hostLabel}` to fill in. */
  siteUrlTemplate: string;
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
  /** The first label of the site's hostname under the sites domain: the slug of a live site, `<slug>-<preview token>` of any other. */
  hostLabel: string;
  claimedAt: string | null;
  /** Since when the site is live; null while it is private or archived. */
  liveAt: string | null;
  /** When the screenshot of the home page was taken; null when there is none. */
  thumbnailAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** `read_only`: outside the site's plan, but the site still holds something of it. */
export type ModuleAccess = "on" | "read_only" | "off";

/** A site as `GET /v1/sites/:siteId` answers it: with what the signed-in person may do and its plan holds. */
export type SiteDetails = SiteView & {
  actions: SiteAction[];
  modules: Record<PlanModule, ModuleAccess>;
};

/** A site's plan as `GET /plan` answers it. */
export type SitePlan = {
  /** Null while nothing restricts the site. */
  plan: { id: string; name: string } | null;
  extras: PlanExtras;
  modules: PlanModule[];
  /** A limit left out is not limited. */
  limits: PlanLimits;
  usage: Record<PlanLimit, number>;
  /** Where the business reads about the plans. */
  upgradeUrl: string | null;
  /** The plans to choose from; only for platform admins. */
  plans?: { id: string; name: string; modules: PlanModule[]; limits: PlanLimits }[];
};

/** Something the site uses that the plan it was to have does not hold. */
export type PlanExcess =
  | { module: PlanModule; where: "draft" | "published"; pages: string[] }
  | { module: PlanModule; where: "settings" }
  | { limit: PlanLimit; used: number; max: number };

/** A site as `GET /v1/sites` answers it: with what tells it apart at a glance. */
export type SiteListItem = SiteView & {
  publishedAt: string | null;
  /** The hostname of the site's active primary domain. */
  primaryDomain: string | null;
  /** The favicon's media item and its smallest WebP copy; `variant` is null for a file without copies. */
  favicon: { mediaId: string; variant: string | null } | null;
};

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

export type ClaimLink = {
  id: string;
  email: string | null;
  status: "active" | "used" | "revoked" | "expired";
  expiresAt: string;
  usedAt: string | null;
  createdBy: string;
  createdAt: string;
};
export type ClaimLinkInput = { email?: string; ttlDays: number };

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
  purpose: "routing" | "ownership";
};

/** One of a site's own hostnames. */
export type DomainView = {
  id: string;
  hostname: string;
  kind: "preview" | "custom" | "external";
  status: DomainStatus;
  isPrimary: boolean;
  records: DomainRecord[];
  ownershipVerified: boolean;
  createdAt: string;
  checkedAt?: string;
  failureReason?: string;
  /** Whether the site is live; search engines are kept out of one that is not. */
  siteLive: boolean;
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

/** `new` until somebody opens the message, then `read` until it is answered. */
export type SubmissionStatus = "new" | "read" | "answered" | "spam";

/** A message sent with a site's contact form. */
export type Submission = {
  id: string;
  createdAt: string;
  pagePath: string;
  sectionId: string;
  status: SubmissionStatus;
  data: Partial<Record<"name" | "email" | "phone" | "message" | "consent", string>>;
  /** Whether the e-mail about it went out to the site's address. */
  mailStatus: "pending" | "sent" | "failed" | "skipped";
  /** Set while the e-mail has failed and is tried again. */
  mailRetrying?: true;
  /** Why a `skipped` message was not e-mailed. */
  mailSkippedReason?: "site_not_live" | "no_recipient";
  /** The customer with the sender's address, null without one; left out for who may not see customers. */
  customer?: { id: string; name: string } | null;
};

export type BookingStatus =
  | "requested"
  | "confirmed"
  | "declined"
  | "cancelled"
  | "completed"
  | "no_show";

/** How a site takes bookings. */
export type BookingSettings = {
  enabled: boolean;
  slotIntervalMinutes: number;
  minNoticeMinutes: number;
  horizonDays: number;
  cancelNoticeHours: number;
  reminderHours: number;
  /** Customers are asked for feedback after the bookings that end while this is on. */
  feedbackEnabled: boolean;
  feedbackDelayHours: number;
  feedbackAutoPublish: boolean;
  notifyEmail: string | null;
  /** Null: the published opening hours. */
  hours: OpeningHours | null;
};

export type BookingServiceView = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  arrivalWindowCapacity: number | null;
  bufferMinutes: number;
  price: string | null;
  confirmation: "automatic" | "manual";
  active: boolean;
  position: number;
};

export type BookingEmployeeView = {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  /** Null: the site's booking hours. */
  hours: OpeningHours | null;
  active: boolean;
  position: number;
  serviceIds: string[];
};

export type BookingSetup = {
  settings: BookingSettings;
  services: BookingServiceView[];
  employees: BookingEmployeeView[];
  /** Whether the published site has a page with a booking section, where links to a booking lead. */
  hasBookingPage: boolean;
  /** Since when customers are asked for feedback by themselves; null while they are not. */
  feedbackSince: string | null;
};

export type BookingContact = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
};

/** An e-mail that has not gone out: still tried again, or given up. */
export type MailProblem = {
  to: "customer" | "employee" | "business" | "operator";
  status: "retrying" | "failed";
};

export type BookingView = {
  id: string;
  status: BookingStatus;
  source: "website" | "studio";
  startsAt: string;
  endsAt: string;
  busyUntil: string;
  arrivalWindow: boolean;
  service: { id: string | null; name: string };
  employee: { id: string | null; name: string };
  /** `feedbackOptOut`: the customer has asked not to be asked for feedback. */
  customer: BookingContact & { feedbackOptOut: boolean };
  address: string | null;
  comment: string | null;
  /** The name and phone the visitor gave, where the customer's record has others. */
  given: { name: string | null; phone: string | null };
  /** The consent text the visitor accepted. */
  consent: string | null;
  reminderSentAt: string | null;
  /** Whether the customer is asked for feedback afterwards, on a site that asks. */
  askFeedback: boolean;
  feedbackSentAt: string | null;
  feedback: Pick<FeedbackView, "id" | "rating" | "comment" | "status"> | null;
  /** The e-mails about the booking that have failed and not gone out. */
  mailProblems: MailProblem[];
  createdAt: string;
  updatedAt: string;
};

/**
 * `private` has no comment or the customer keeps it off the website, `pending` waits for staff,
 * `published` is on the website and `hidden` was taken off it.
 */
export type FeedbackStatus = "private" | "pending" | "published" | "hidden";

/** What a customer thought of a booking. */
export type FeedbackView = {
  id: string;
  status: FeedbackStatus;
  /** 1 to 5. */
  rating: number;
  comment: string | null;
  /** The name the website shows with the comment. */
  displayName: string | null;
  booking: { id: string; startsAt: string; service: string; employee: string };
  customer: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
};

/** Time off of one employee, or of the whole business when `employeeId` is null. */
export type BookingBlock = {
  id: string;
  employeeId: string | null;
  startsAt: string;
  endsAt: string;
  note: string | null;
  createdAt: string;
};

export type DaySlots = {
  date: string;
  slots: { startsAt: string; employeeIds: string[] }[];
  /** Starts of the arrival windows without a place left. */
  full: string[];
};

/** The day (ISO, in Norwegian time) staff mean to get back to a customer, and about what. */
export type FollowUp = { date: string; note: string | null };

export type CustomerView = BookingContact & {
  tags: string[];
  /** Free key/value details, by key. */
  fields: Record<string, string>;
  followUp: FollowUp | null;
  createdAt: string;
  updatedAt: string;
};

/** What the list of customers shows of a booking. */
export type CustomerBooking = Pick<
  BookingView,
  "id" | "status" | "startsAt" | "endsAt" | "arrivalWindow"
> & { serviceName: string };

export type CustomerSummary = CustomerView & {
  bookings: number;
  lastBookingAt: string | null;
  /** The earliest booking requested or confirmed that has not ended. */
  nextBooking: CustomerBooking | null;
  /** The latest booking that has started, whatever became of it. */
  lastBooking: CustomerBooking | null;
};

/** Which customers a list or an export holds. */
export type CustomerFilter = {
  q?: string;
  tag?: string;
  field?: string;
  fieldValue?: string;
  /** Customers to follow up: today or earlier, or on any day. */
  followUp?: "due" | "any";
  /** Customers who have booked, but nothing from this ISO date on. */
  noBookingSince?: string;
};

/** By name, or the soonest next booking first and then the latest last one. */
export type CustomerOrder = "name" | "booking";

/** A tag of the site's customers, with how many customers hold it. */
export type CustomerTag = { tag: string; customers: number };

/** A field key of the site's customers with its most used values, each with how many hold it. */
export type CustomerFieldUse = {
  key: string;
  customers: number;
  values: { value: string; customers: number }[];
};

export type CustomerDetailsInput = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  tags?: string[];
  fields?: Record<string, string>;
  /** Null marks the follow-up done. */
  followUp?: FollowUp | null;
};

export type CustomerNote = {
  id: string;
  body: string;
  author: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
};

export type TimelineEntry =
  | { kind: "booking"; at: string; booking: BookingView }
  | { kind: "note"; at: string; note: CustomerNote }
  | {
      kind: "message";
      at: string;
      message: { id: string; pagePath: string; status: string; excerpt: string };
    };

export type CustomerDetails = {
  customer: CustomerView;
  notes: CustomerNote[];
  timeline: TimelineEntry[];
};

export type NewBooking = {
  serviceId: string;
  employeeId: string;
  startsAt: string;
  address?: string | null;
  comment?: string | null;
  askFeedback?: boolean;
  notify?: boolean;
} & ({ customerId: string } | { customer: { name: string; email?: string; phone?: string } });
