import type { FieldsDescriptor, MediaKind, PlanExtras, SiteSettings } from "@forge/schema";
import { request, upload, withQuery } from "./client";
import type {
  AttentionItem,
  AuthProvider,
  BookingBlock,
  BookingEmployeeView,
  BookingServiceView,
  BookingSettings,
  BookingSetup,
  BookingStatus,
  BookingView,
  Claim,
  ClaimLink,
  ClaimLinkInput,
  CollectionView,
  CustomerDetails,
  CustomerDetailsInput,
  CustomerFieldUse,
  CustomerFilter,
  CustomerNote,
  CustomerOrder,
  CustomerSummary,
  CustomerTag,
  CustomerView,
  DataSourceDetail,
  DataSourceView,
  DaySlots,
  DomainView,
  DraftResult,
  FeedbackStatus,
  FeedbackView,
  Invite,
  InviteDetails,
  ItemView,
  Me,
  MediaView,
  Member,
  NewBooking,
  NewSection,
  PageSummary,
  PageView,
  PreviewLink,
  SiteDetails,
  SiteListItem,
  SitePlan,
  SiteRole,
  SiteView,
  SnapshotSummary,
  Submission,
  SubmissionStatus,
  TranslationChanges,
  TranslationsView,
} from "./types";

const site = (siteId: string) => `/v1/sites/${encodeURIComponent(siteId)}`;
const enc = encodeURIComponent;

type PageResult = { page: PageView; sectionId: string };

export const api = {
  me: (options: { allowUnauthorized?: boolean } = {}) =>
    request<Me>("/v1/me", { allowUnauthorized: options.allowUnauthorized }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  /** What needs attention on any site; platform admins only. */
  attention: () => request<{ items: AttentionItem[] }>("/v1/attention").then((r) => r.items),
  authProviders: () => request<{ providers: AuthProvider[] }>("/auth/providers"),

  getClaim: (token: string) =>
    request<Claim>("/v1/claims/lookup", { method: "POST", body: { token } }),
  redeemClaim: (token: string) =>
    request<{ siteId: string }>("/v1/claims/redeem", { method: "POST", body: { token } }),
  getInvite: (token: string) =>
    request<InviteDetails>("/v1/invites/lookup", { method: "POST", body: { token } }),
  acceptInvite: (token: string) =>
    request<{ siteId: string }>("/v1/invites/accept", { method: "POST", body: { token } }),

  listSites: () => request<{ sites: SiteListItem[] }>("/v1/sites").then((r) => r.sites),
  getSite: (siteId: string) => request<{ site: SiteDetails }>(site(siteId)).then((r) => r.site),
  archiveSite: (siteId: string) =>
    request<{ site: SiteView }>(`${site(siteId)}/archive`, { method: "POST", body: {} }).then(
      (r) => r.site,
    ),
  restoreSite: (siteId: string) =>
    request<{ site: SiteView }>(`${site(siteId)}/restore`, { method: "POST", body: {} }).then(
      (r) => r.site,
    ),
  /** Makes the site live, or private again; platform admins only. */
  setSiteLive: (siteId: string, live: boolean) =>
    request<{ site: SiteView }>(`${site(siteId)}/live`, {
      method: live ? "POST" : "DELETE",
      ...(live && { body: {} }),
    }).then((r) => r.site),
  getSitePlan: (siteId: string) => request<SitePlan>(`${site(siteId)}/plan`),
  /** Gives the site a plan and what it gets besides it; platform admins only. */
  setSitePlan: (siteId: string, plan: string, extras: PlanExtras) =>
    request<SitePlan>(`${site(siteId)}/plan`, { method: "PUT", body: { plan, extras } }),
  deleteSite: (siteId: string) =>
    request<void>(site(siteId), { method: "DELETE", timeoutMs: 120_000 }),
  /** The screenshot of the home page; `thumbnailAt` in the address keeps a cached copy current. */
  siteThumbnailPath: (siteId: string, thumbnailAt: string) =>
    `${site(siteId)}/thumbnail?v=${enc(thumbnailAt)}`,
  updateSettings: (siteId: string, draftRevision: number, settings: Record<string, unknown>) =>
    request<{ site: SiteView }>(`${site(siteId)}/settings`, {
      method: "PATCH",
      body: { draftRevision, settings },
    }).then((r) => r.site),
  getDraft: (siteId: string) => request<DraftResult>(`${site(siteId)}/draft`),
  publish: (siteId: string) =>
    request<{ snapshot: SnapshotSummary }>(`${site(siteId)}/publish`, {
      method: "POST",
      body: {},
      timeoutMs: 120_000,
    }),
  listSnapshots: (siteId: string) =>
    request<{ snapshots: SnapshotSummary[] }>(`${site(siteId)}/snapshots`).then((r) => r.snapshots),
  rollback: (siteId: string, snapshotId: string) =>
    request<{ snapshot: SnapshotSummary }>(`${site(siteId)}/rollback`, {
      method: "POST",
      body: { snapshotId },
    }),
  createPreviewLink: (siteId: string, ttlSeconds = 3600) =>
    request<PreviewLink>(`${site(siteId)}/preview-links`, {
      method: "POST",
      body: { path: "/", ttlSeconds },
    }),

  listPages: (siteId: string) =>
    request<{ pages: PageSummary[] }>(`${site(siteId)}/pages`).then((r) => r.pages),
  getPage: (siteId: string, pageId: string) =>
    request<{ page: PageView }>(`${site(siteId)}/pages/${enc(pageId)}`).then((r) => r.page),
  createPage: (
    siteId: string,
    input: { path: string; title: string; description?: string; noindex?: boolean },
  ) =>
    request<{ page: PageView }>(`${site(siteId)}/pages`, { method: "POST", body: input }).then(
      (r) => r.page,
    ),
  updatePage: (
    siteId: string,
    pageId: string,
    input: {
      revision: number;
      path?: string;
      title?: string;
      description?: string | null;
      noindex?: boolean | null;
    },
  ) =>
    request<{ page: PageView }>(`${site(siteId)}/pages/${enc(pageId)}`, {
      method: "PATCH",
      body: input,
    }).then((r) => r.page),
  deletePage: (siteId: string, pageId: string) =>
    request<void>(`${site(siteId)}/pages/${enc(pageId)}`, { method: "DELETE" }),
  reorderPages: (siteId: string, pageIds: string[]) =>
    request<{ pages: PageSummary[] }>(`${site(siteId)}/pages/reorder`, {
      method: "POST",
      body: { pageIds },
    }).then((r) => r.pages),

  addSection: (
    siteId: string,
    pageId: string,
    input: { revision: number; index?: number; section: NewSection },
  ) =>
    request<PageResult>(`${site(siteId)}/pages/${enc(pageId)}/sections`, {
      method: "POST",
      body: input,
    }),
  updateSection: (
    siteId: string,
    pageId: string,
    sectionId: string,
    input: { revision: number; props?: Record<string, unknown>; variant?: string | null },
  ) =>
    request<PageResult>(`${site(siteId)}/pages/${enc(pageId)}/sections/${enc(sectionId)}`, {
      method: "PATCH",
      body: { mode: "replace", ...input },
    }),
  moveSection: (
    siteId: string,
    pageId: string,
    sectionId: string,
    revision: number,
    toIndex: number,
  ) =>
    request<PageResult>(`${site(siteId)}/pages/${enc(pageId)}/sections/${enc(sectionId)}/move`, {
      method: "POST",
      body: { revision, toIndex },
    }),
  duplicateSection: (siteId: string, pageId: string, sectionId: string, revision: number) =>
    request<PageResult>(
      `${site(siteId)}/pages/${enc(pageId)}/sections/${enc(sectionId)}/duplicate`,
      { method: "POST", body: { revision } },
    ),
  removeSection: (siteId: string, pageId: string, sectionId: string, revision: number) =>
    request<PageResult>(`${site(siteId)}/pages/${enc(pageId)}/sections/${enc(sectionId)}`, {
      method: "DELETE",
      query: { revision },
    }),

  listMedia: (siteId: string, kind?: MediaKind) =>
    request<{ media: MediaView[]; total: number }>(`${site(siteId)}/media`, {
      query: { kind, limit: 200 },
    }),
  uploadMedia: (siteId: string, file: File, alt?: string) => {
    const form = new FormData();
    form.set("file", file, file.name);
    if (alt) form.set("alt", alt);
    return upload<{ media: MediaView; created: boolean }>(`${site(siteId)}/media`, form);
  },
  importMedia: (siteId: string, url: string, alt?: string) =>
    request<{ media: MediaView; created: boolean }>(`${site(siteId)}/media/import`, {
      method: "POST",
      body: { url, ...(alt ? { alt } : {}) },
    }),
  updateMedia: (
    siteId: string,
    mediaId: string,
    input: { alt?: string | null; filename?: string | null },
  ) =>
    request<{ media: MediaView }>(`${site(siteId)}/media/${enc(mediaId)}`, {
      method: "PATCH",
      body: input,
    }).then((r) => r.media),
  deleteMedia: (siteId: string, mediaId: string) =>
    request<void>(`${site(siteId)}/media/${enc(mediaId)}`, { method: "DELETE" }),
  mediaContentPath: (siteId: string, mediaId: string, variant?: string) =>
    `${site(siteId)}/media/${enc(mediaId)}/content${variant ? `?variant=${enc(variant)}` : ""}`,

  listCollections: (siteId: string) =>
    request<{ collections: CollectionView[] }>(`${site(siteId)}/collections`).then(
      (r) => r.collections,
    ),
  createCollection: (
    siteId: string,
    input: { slug: string; name: string; fields: FieldsDescriptor },
  ) =>
    request<{ collection: CollectionView }>(`${site(siteId)}/collections`, {
      method: "POST",
      body: input,
    }).then((r) => r.collection),
  updateCollection: (
    siteId: string,
    collectionId: string,
    input: { slug?: string; name?: string; fields?: FieldsDescriptor },
  ) =>
    request<{ collection: CollectionView }>(`${site(siteId)}/collections/${enc(collectionId)}`, {
      method: "PATCH",
      body: input,
    }).then((r) => r.collection),
  deleteCollection: (siteId: string, collectionId: string) =>
    request<void>(`${site(siteId)}/collections/${enc(collectionId)}`, { method: "DELETE" }),
  listItems: (siteId: string, collectionId: string) =>
    request<{ items: ItemView[] }>(`${site(siteId)}/collections/${enc(collectionId)}/items`).then(
      (r) => r.items,
    ),
  createItem: (siteId: string, collectionId: string, data: Record<string, unknown>) =>
    request<{ item: ItemView }>(`${site(siteId)}/collections/${enc(collectionId)}/items`, {
      method: "POST",
      body: { data },
    }).then((r) => r.item),
  updateItem: (
    siteId: string,
    collectionId: string,
    itemId: string,
    data: Record<string, unknown>,
  ) =>
    request<{ item: ItemView }>(
      `${site(siteId)}/collections/${enc(collectionId)}/items/${enc(itemId)}`,
      { method: "PATCH", body: { data } },
    ).then((r) => r.item),
  deleteItem: (siteId: string, collectionId: string, itemId: string) =>
    request<void>(`${site(siteId)}/collections/${enc(collectionId)}/items/${enc(itemId)}`, {
      method: "DELETE",
    }),
  reorderItems: (siteId: string, collectionId: string, itemIds: string[]) =>
    request<{ items: ItemView[] }>(
      `${site(siteId)}/collections/${enc(collectionId)}/items/reorder`,
      { method: "POST", body: { itemIds } },
    ).then((r) => r.items),

  getTranslations: (siteId: string) => request<TranslationsView>(`${site(siteId)}/translations`),
  updateTranslations: (siteId: string, changes: TranslationChanges) =>
    request<TranslationsView>(`${site(siteId)}/translations`, { method: "PATCH", body: changes }),

  listDataSources: (siteId: string) =>
    request<{ dataSources: DataSourceView[] }>(`${site(siteId)}/data-sources`).then(
      (r) => r.dataSources,
    ),
  getDataSource: (siteId: string, slug: string) =>
    request<{ dataSource: DataSourceDetail }>(`${site(siteId)}/data-sources/${enc(slug)}`).then(
      (r) => r.dataSource,
    ),
  saveDataSource: (
    siteId: string,
    slug: string,
    input: { name: string; url: string; refreshSeconds: number; revision?: number },
  ) =>
    request<{ dataSource: DataSourceDetail }>(`${site(siteId)}/data-sources/${enc(slug)}`, {
      method: "PUT",
      body: input,
    }).then((r) => r.dataSource),
  refreshDataSource: (siteId: string, slug: string) =>
    request<{ dataSource: DataSourceDetail }>(`${site(siteId)}/data-sources/${enc(slug)}/refresh`, {
      method: "POST",
      body: {},
    }).then((r) => r.dataSource),
  deleteDataSource: (siteId: string, slug: string) =>
    request<void>(`${site(siteId)}/data-sources/${enc(slug)}`, { method: "DELETE" }),

  listMembers: (siteId: string) =>
    request<{ members: Member[]; invites: Invite[] }>(`${site(siteId)}/members`),
  invite: (siteId: string, email: string, roles: SiteRole[]) =>
    request<{ url: string; expiresAt: string }>(`${site(siteId)}/invites`, {
      method: "POST",
      body: { email, roles },
    }),
  revokeInvite: (siteId: string, inviteId: string) =>
    request<void>(`${site(siteId)}/invites/${enc(inviteId)}`, { method: "DELETE" }),
  listClaimLinks: (siteId: string) =>
    request<{ claimLinks: ClaimLink[] }>(`${site(siteId)}/claim-links`).then((r) => r.claimLinks),
  createClaimLink: (siteId: string, input: ClaimLinkInput) =>
    request<{ url: string; expiresAt: string; claimLink: ClaimLink }>(
      `${site(siteId)}/claim-links`,
      { method: "POST", body: input },
    ),
  revokeClaimLinks: (siteId: string) =>
    request<{ revoked: number }>(`${site(siteId)}/claim-links`, { method: "DELETE" }),
  changeRoles: (siteId: string, userId: string, roles: SiteRole[]) =>
    request<unknown>(`${site(siteId)}/members/${enc(userId)}`, {
      method: "PATCH",
      body: { roles },
    }),
  removeMember: (siteId: string, userId: string) =>
    request<void>(`${site(siteId)}/members/${enc(userId)}`, { method: "DELETE" }),

  listDomains: (siteId: string) => request<{ domains: DomainView[] }>(`${site(siteId)}/domains`),
  addDomain: (siteId: string, hostname: string) =>
    request<{ domain: DomainView }>(`${site(siteId)}/domains`, {
      method: "POST",
      body: { hostname },
    }).then((r) => r.domain),
  refreshDomain: (siteId: string, domainId: string) =>
    request<{ domain: DomainView }>(`${site(siteId)}/domains/${enc(domainId)}/refresh`, {
      method: "POST",
      body: {},
    }).then((r) => r.domain),
  setPrimaryDomain: (siteId: string, domainId: string, primary: boolean) =>
    request<{ domain: DomainView }>(`${site(siteId)}/domains/${enc(domainId)}/primary`, {
      method: primary ? "POST" : "DELETE",
      ...(primary && { body: {} }),
    }).then((r) => r.domain),
  removeDomain: (siteId: string, domainId: string) =>
    request<void>(`${site(siteId)}/domains/${enc(domainId)}`, { method: "DELETE" }),

  listSubmissions: (
    siteId: string,
    query: { status?: SubmissionStatus; limit?: number; offset?: number } = {},
  ) =>
    request<{ items: Submission[]; total: number }>(`${site(siteId)}/form-submissions`, {
      query,
    }),
  getSubmission: (siteId: string, submissionId: string) =>
    request<{ submission: Submission }>(
      `${site(siteId)}/form-submissions/${enc(submissionId)}`,
    ).then((r) => r.submission),
  updateSubmission: (siteId: string, submissionId: string, status: SubmissionStatus) =>
    request<{ submission: Submission }>(`${site(siteId)}/form-submissions/${enc(submissionId)}`, {
      method: "PATCH",
      body: { status },
    }).then((r) => r.submission),
  deleteSubmission: (siteId: string, submissionId: string) =>
    request<void>(`${site(siteId)}/form-submissions/${enc(submissionId)}`, { method: "DELETE" }),

  getBookingSetup: (siteId: string) => request<BookingSetup>(`${site(siteId)}/booking-setup`),
  updateBookingSettings: (siteId: string, settings: Partial<BookingSettings>) =>
    request<{ settings: BookingSettings }>(`${site(siteId)}/booking-setup`, {
      method: "PATCH",
      body: settings,
    }).then((r) => r.settings),
  createService: (siteId: string, service: Partial<BookingServiceView>) =>
    request<{ service: BookingServiceView }>(`${site(siteId)}/booking-services`, {
      method: "POST",
      body: service,
    }).then((r) => r.service),
  updateService: (siteId: string, serviceId: string, service: Partial<BookingServiceView>) =>
    request<{ service: BookingServiceView }>(`${site(siteId)}/booking-services/${enc(serviceId)}`, {
      method: "PATCH",
      body: service,
    }).then((r) => r.service),
  deleteService: (siteId: string, serviceId: string) =>
    request<void>(`${site(siteId)}/booking-services/${enc(serviceId)}`, { method: "DELETE" }),
  createEmployee: (siteId: string, employee: Partial<BookingEmployeeView>) =>
    request<{ employee: BookingEmployeeView }>(`${site(siteId)}/booking-employees`, {
      method: "POST",
      body: employee,
    }).then((r) => r.employee),
  updateEmployee: (siteId: string, employeeId: string, employee: Partial<BookingEmployeeView>) =>
    request<{ employee: BookingEmployeeView }>(
      `${site(siteId)}/booking-employees/${enc(employeeId)}`,
      { method: "PATCH", body: employee },
    ).then((r) => r.employee),
  deleteEmployee: (siteId: string, employeeId: string) =>
    request<void>(`${site(siteId)}/booking-employees/${enc(employeeId)}`, { method: "DELETE" }),

  listBookings: (
    siteId: string,
    query: {
      from?: string;
      to?: string;
      status?: string;
      employeeId?: string;
      customerId?: string;
      limit?: number;
      offset?: number;
    },
  ) => request<{ items: BookingView[]; total: number }>(`${site(siteId)}/bookings`, { query }),
  createBooking: (siteId: string, booking: NewBooking) =>
    request<{ booking: BookingView }>(`${site(siteId)}/bookings`, {
      method: "POST",
      body: booking,
    }).then((r) => r.booking),
  updateBooking: (
    siteId: string,
    bookingId: string,
    change: {
      status?: BookingStatus;
      startsAt?: string;
      employeeId?: string;
      askFeedback?: boolean;
      notify?: boolean;
    },
  ) =>
    request<{ booking: BookingView }>(`${site(siteId)}/bookings/${enc(bookingId)}`, {
      method: "PATCH",
      body: change,
    }).then((r) => r.booking),
  bookingSlots: (
    siteId: string,
    query: { serviceId: string; employeeId?: string; from: string; to: string; except?: string },
  ) => request<{ days: DaySlots[] }>(`${site(siteId)}/booking-slots`, { query }),
  askForFeedback: (siteId: string, bookingId: string) =>
    request<{ booking: BookingView }>(
      `${site(siteId)}/bookings/${enc(bookingId)}/feedback-request`,
      { method: "POST", body: {} },
    ).then((r) => r.booking),
  listFeedback: (
    siteId: string,
    query: { status?: FeedbackStatus; limit?: number; offset?: number },
  ) => request<{ items: FeedbackView[]; total: number }>(`${site(siteId)}/feedback`, { query }),
  updateFeedback: (siteId: string, feedbackId: string, status: "published" | "hidden") =>
    request<{ feedback: FeedbackView }>(`${site(siteId)}/feedback/${enc(feedbackId)}`, {
      method: "PATCH",
      body: { status },
    }).then((r) => r.feedback),
  deleteFeedback: (siteId: string, feedbackId: string) =>
    request<void>(`${site(siteId)}/feedback/${enc(feedbackId)}`, { method: "DELETE" }),
  listBlocks: (siteId: string, query: { from: string; to: string }) =>
    request<{ blocks: BookingBlock[] }>(`${site(siteId)}/booking-blocks`, { query }).then(
      (r) => r.blocks,
    ),
  createBlock: (
    siteId: string,
    block: { employeeId: string | null; startsAt: string; endsAt: string; note?: string },
  ) =>
    request<{ block: BookingBlock }>(`${site(siteId)}/booking-blocks`, {
      method: "POST",
      body: block,
    }).then((r) => r.block),
  deleteBlock: (siteId: string, blockId: string) =>
    request<void>(`${site(siteId)}/booking-blocks/${enc(blockId)}`, { method: "DELETE" }),

  listCustomers: (
    siteId: string,
    query: CustomerFilter & { order?: CustomerOrder; limit?: number; offset?: number } = {},
  ) => request<{ items: CustomerSummary[]; total: number }>(`${site(siteId)}/customers`, { query }),
  customersExportUrl: (siteId: string, filter: CustomerFilter) =>
    withQuery(`${site(siteId)}/customers/export`, filter),
  listCustomerTags: (siteId: string) =>
    request<{ tags: CustomerTag[] }>(`${site(siteId)}/customers/tags`).then((r) => r.tags),
  listCustomerFields: (siteId: string) =>
    request<{ fields: CustomerFieldUse[] }>(`${site(siteId)}/customers/fields`).then(
      (r) => r.fields,
    ),
  getCustomer: (siteId: string, customerId: string) =>
    request<CustomerDetails>(`${site(siteId)}/customers/${enc(customerId)}`),
  createCustomer: (siteId: string, customer: CustomerDetailsInput & { name: string }) =>
    request<{ customer: CustomerView }>(`${site(siteId)}/customers`, {
      method: "POST",
      body: customer,
    }).then((r) => r.customer),
  updateCustomer: (siteId: string, customerId: string, customer: CustomerDetailsInput) =>
    request<{ customer: CustomerView }>(`${site(siteId)}/customers/${enc(customerId)}`, {
      method: "PATCH",
      body: customer,
    }).then((r) => r.customer),
  deleteCustomer: (siteId: string, customerId: string) =>
    request<void>(`${site(siteId)}/customers/${enc(customerId)}`, { method: "DELETE" }),
  addNote: (siteId: string, customerId: string, body: string) =>
    request<{ note: CustomerNote }>(`${site(siteId)}/customers/${enc(customerId)}/notes`, {
      method: "POST",
      body: { body },
    }).then((r) => r.note),
  updateNote: (siteId: string, customerId: string, noteId: string, body: string) =>
    request<{ note: CustomerNote }>(
      `${site(siteId)}/customers/${enc(customerId)}/notes/${enc(noteId)}`,
      { method: "PATCH", body: { body } },
    ).then((r) => r.note),
  deleteNote: (siteId: string, customerId: string, noteId: string) =>
    request<void>(`${site(siteId)}/customers/${enc(customerId)}/notes/${enc(noteId)}`, {
      method: "DELETE",
    }),
};

export type Api = typeof api;

export type SettingsPatch = { [K in keyof SiteSettings]?: SiteSettings[K] | null };
