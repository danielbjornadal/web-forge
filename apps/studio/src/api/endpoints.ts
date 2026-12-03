import type { FieldsDescriptor, MediaKind, SiteSettings } from "@forge/schema";
import { request, upload } from "./client";
import type {
  Claim,
  CollectionView,
  DataSourceDetail,
  DataSourceView,
  DomainView,
  DraftResult,
  Invite,
  InviteDetails,
  ItemView,
  Me,
  MediaView,
  Member,
  NewSection,
  PageSummary,
  PageView,
  PreviewLink,
  SiteDetails,
  SiteRole,
  SiteView,
  SnapshotSummary,
  Submission,
  SubmissionStatus,
} from "./types";

const site = (siteId: string) => `/v1/sites/${encodeURIComponent(siteId)}`;
const enc = encodeURIComponent;

type PageResult = { page: PageView; sectionId: string };

export const api = {
  me: (options: { allowUnauthorized?: boolean } = {}) =>
    request<Me>("/v1/me", { allowUnauthorized: options.allowUnauthorized }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),

  getClaim: (token: string) => request<Claim>(`/v1/claims/${enc(token)}`),
  redeemClaim: (token: string) =>
    request<{ siteId: string }>(`/v1/claims/${enc(token)}/redeem`, { method: "POST", body: {} }),
  getInvite: (token: string) => request<InviteDetails>(`/v1/invites/${enc(token)}`),
  acceptInvite: (token: string) =>
    request<{ siteId: string }>(`/v1/invites/${enc(token)}/accept`, { method: "POST", body: {} }),

  listSites: () => request<{ sites: SiteView[] }>("/v1/sites").then((r) => r.sites),
  getSite: (siteId: string) => request<{ site: SiteDetails }>(site(siteId)).then((r) => r.site),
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
  changeRoles: (siteId: string, userId: string, roles: SiteRole[]) =>
    request<unknown>(`${site(siteId)}/members/${enc(userId)}`, {
      method: "PATCH",
      body: { roles },
    }),
  removeMember: (siteId: string, userId: string) =>
    request<void>(`${site(siteId)}/members/${enc(userId)}`, { method: "DELETE" }),

  listDomains: (siteId: string) =>
    request<{ domains: DomainView[]; configured: boolean }>(`${site(siteId)}/domains`),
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
  updateSubmission: (siteId: string, submissionId: string, status: SubmissionStatus) =>
    request<{ submission: Submission }>(`${site(siteId)}/form-submissions/${enc(submissionId)}`, {
      method: "PATCH",
      body: { status },
    }).then((r) => r.submission),
  deleteSubmission: (siteId: string, submissionId: string) =>
    request<void>(`${site(siteId)}/form-submissions/${enc(submissionId)}`, { method: "DELETE" }),
};

export type Api = typeof api;

export type SettingsPatch = { [K in keyof SiteSettings]?: SiteSettings[K] | null };
